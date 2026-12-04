import {
  documentUploadPath,
  parseDocumentUrl,
} from '@/lib/expense-document-url'
import { z } from 'zod'

const uploadedDocumentSchema = z.object({
  url: z.string().refine((url) => parseDocumentUrl(url) !== null),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
})

export async function uploadExpenseDocument(
  groupId: string,
  file: File,
): Promise<{ url: string; width: number; height: number }> {
  const response = await fetch(documentUploadPath(groupId), {
    method: 'POST',
    headers: { 'Content-Type': file.type },
    body: file,
  })
  if (!response.ok)
    throw new Error(`Document upload failed (${response.status})`)
  return uploadedDocumentSchema.parse(await response.json())
}
