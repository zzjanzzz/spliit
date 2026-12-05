const HTTP_REQUEST_BODY_TIMEOUT_MS = 30_000

type ByteBody = {
  headers: Pick<Headers, 'get'>
  body: {
    cancel(): Promise<void>
    getReader(): Pick<
      ReadableStreamDefaultReader<Uint8Array>,
      'read' | 'cancel' | 'releaseLock'
    >
  } | null
}

export async function readLimitedBody(
  { headers, body }: ByteBody,
  maxBytes: number,
  signal?: AbortSignal,
) {
  if (!body) return Buffer.alloc(0)
  if (Number(headers.get('content-length')) > maxBytes) {
    void body.cancel().catch(() => undefined)
    return null
  }

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  const cancel = () => {
    void reader.cancel().catch(() => undefined)
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (signal?.aborted) cancel()
    signal?.throwIfAborted()
    for (;;) {
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) return Buffer.concat(chunks, bytes)
      bytes += value.byteLength
      if (bytes > maxBytes) {
        cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

export async function readLimitedHttpRequest(
  request: Request,
  maxBytes: number,
) {
  const deadline = AbortSignal.timeout(HTTP_REQUEST_BODY_TIMEOUT_MS)
  try {
    return await readLimitedBody(request, maxBytes, deadline)
  } catch (error) {
    if (deadline.aborted && error === deadline.reason) {
      return new Response(null, { status: 408 })
    }
    throw error
  }
}
