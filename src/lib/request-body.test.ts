/** @jest-environment node */
import { readLimitedBody, readLimitedHttpRequest } from './request-body'

it('cancels the request body and reports a timeout once the HTTP deadline expires', async () => {
  const deadline = new AbortController()
  const timeout = jest
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(deadline.signal)
  const cancel = jest.fn()
  const init: RequestInit & { duplex: 'half' } = {
    method: 'POST',
    body: new ReadableStream<Uint8Array<ArrayBuffer>>({ cancel }),
    duplex: 'half',
  }
  const request = new Request('http://localhost/upload', init)

  try {
    const result = readLimitedHttpRequest(request, 128)
    deadline.abort(new DOMException('Deadline expired', 'TimeoutError'))
    await expect(result).resolves.toMatchObject({ status: 408 })
    expect(cancel).toHaveBeenCalledTimes(1)
  } finally {
    timeout.mockRestore()
  }
})

it('enforces the byte cap when Content-Length is absent', async () => {
  const cancel = jest.fn()
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(new Uint8Array(4))
      controller.enqueue(new Uint8Array(5))
    },
    cancel,
  })
  await expect(
    readLimitedBody({ headers: new Headers(), body }, 8),
  ).resolves.toBeNull()
  expect(cancel).toHaveBeenCalledTimes(1)
})
