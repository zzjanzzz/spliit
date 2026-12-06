import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { env } from '@/lib/env'
import {
  documentUploadPath,
  isDocumentFileId,
  isDocumentGroupId,
  MAX_DOCUMENT_SIDE,
} from '@/lib/expense-document-url'
import sharp from 'sharp'

const jpegSignature = Buffer.from([0xff, 0xd8, 0xff])
const pngSignature = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
])

function groupDirectory(groupId: string) {
  if (!isDocumentGroupId(groupId)) throw new Error('Invalid document group ID')
  return path.join(env.EXPENSE_DOCUMENTS_DIR, groupId)
}

export async function prepareDocumentImage(input: Buffer) {
  // Keep other libvips decoders out of the upload path.
  const expectedFormat = input
    .subarray(0, jpegSignature.length)
    .equals(jpegSignature)
    ? 'jpeg'
    : input.subarray(0, pngSignature.length).equals(pngSignature)
      ? 'png'
      : null
  if (!expectedFormat) return null

  try {
    const image = sharp(input, { limitInputPixels: 25_000_000 })
    const { format } = await image.metadata()
    if (format !== expectedFormat) return null

    // Normalize orientation and strip metadata before storing or sending to AI.
    return await image
      .rotate()
      .resize(MAX_DOCUMENT_SIDE, MAX_DOCUMENT_SIDE, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true })
  } catch {
    return null
  }
}

export async function storeDocumentImage(
  groupId: string,
  image: NonNullable<Awaited<ReturnType<typeof prepareDocumentImage>>>,
  id = randomUUID(),
) {
  if (!isDocumentFileId(id)) throw new Error('Invalid document file ID')
  const directory = groupDirectory(groupId)
  const destination = path.join(directory, `${id}.jpg`)
  const temporary = `${destination}.tmp`
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if (!(await lstat(directory)).isDirectory())
    throw new Error('Invalid document directory')
  try {
    await writeFile(temporary, image.data, { flag: 'wx', mode: 0o600 })
    await rename(temporary, destination)
  } finally {
    await rm(temporary, { force: true })
  }
  return {
    url: `${documentUploadPath(groupId)}/${id}`,
    width: image.info.width,
    height: image.info.height,
  }
}

function documentImagePath(groupId: string, id: string) {
  if (!isDocumentFileId(id)) throw new Error('Invalid document file ID')
  return path.join(groupDirectory(groupId), `${id}.jpg`)
}

export async function readDocumentImage(groupId: string, id: string) {
  const directory = await lstat(groupDirectory(groupId))
  if (!directory.isDirectory())
    throw Object.assign(new Error('Invalid document directory'), {
      code: 'ENOENT',
    })
  const file = await open(
    documentImagePath(groupId, id),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const details = await file.stat()
    if (!details.isFile() || details.size > 10 * 1024 ** 2)
      throw Object.assign(new Error('Invalid document file'), {
        code: 'ENOENT',
      })
    return await file.readFile()
  } finally {
    await file.close()
  }
}

export async function documentImageExists(groupId: string, id: string) {
  try {
    return (await lstat(documentImagePath(groupId, id))).isFile()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export async function deleteGroupDocumentImages(groupId: string) {
  // IDs from older installations may fall outside the local storage format.
  if (!isDocumentGroupId(groupId)) return
  await rm(groupDirectory(groupId), { recursive: true, force: true })
}

export async function deleteDocumentImage(groupId: string, id: string) {
  const directory = await lstat(groupDirectory(groupId)).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return null
    },
  )
  if (!directory?.isDirectory()) return
  await rm(documentImagePath(groupId, id), { force: true })
  await rm(`${documentImagePath(groupId, id)}.tmp`, { force: true })
}
