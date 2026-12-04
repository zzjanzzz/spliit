export async function readLimitedBody(
  { headers, body }: Pick<Request, 'headers' | 'body'>,
  maxBytes: number,
) {
  if (!body) return Buffer.alloc(0)
  if (Number(headers.get('content-length')) > maxBytes) {
    void body.cancel().catch(() => undefined)
    return null
  }

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, bytes)
      bytes += value.byteLength
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
}
