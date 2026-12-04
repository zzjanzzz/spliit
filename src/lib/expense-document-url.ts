export const MAX_DOCUMENT_BYTES = 5 * 1024 ** 2
export const MAX_DOCUMENT_SIDE = 2560

export const isDocumentGroupId = (id: string) =>
  id.length >= 1 && id.length <= 64 && !/[^\w-]/.test(id)
export const isDocumentFileId = (id: string) =>
  id.length === 36 && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)

export function documentUploadPath(groupId: string) {
  return `/api/expense-documents/${groupId}`
}

export function parseDocumentUrl(url: string) {
  const match = /^\/api\/expense-documents\/([^/]+)\/([^/]+)$/.exec(url)
  if (!match) return null
  const [, groupId, id] = match
  return isDocumentGroupId(groupId) && isDocumentFileId(id)
    ? { groupId, id }
    : null
}

export function legacyDocumentUrl(value: string) {
  const url = URL.parse(value)
  return url &&
    ['https:', 'http:'].includes(url.protocol) &&
    !url.username &&
    !url.password
    ? url.href
    : null
}
