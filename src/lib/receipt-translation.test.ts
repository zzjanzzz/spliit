/** @jest-environment node */
import { requestOllama } from '@/lib/ollama'
import { translateReceiptNames } from './receipt-translation'

jest.mock('./env', () => ({
  env: {
    OLLAMA_BASE_URL: 'https://ollama.test/',
    OLLAMA_RECEIPT_MODEL: 'formatter',
    OLLAMA_RECEIPT_TIMEOUT_SECONDS: 120,
  },
}))
jest.mock('./ollama', () => ({
  ...jest.requireActual('./ollama'),
  requestOllama: jest.fn(),
}))

it('translates by index and marks missing or unreadable entries uncertain', async () => {
  const request = jest.mocked(requestOllama)
  request.mockResolvedValue({
    done_reason: 'stop',
    message: {
      content: JSON.stringify({
        items: [
          { index: 2, text: null, uncertain: false },
          { index: 0, text: 'Milch, 1 l', uncertain: false },
        ],
      }),
    },
  })
  const names = ['MLIJEKO 1L', 'KRUH', 'XX']
  const ocr = 'MALOPRODAJA\nMLIJEKO 1L 1,29'
  await expect(translateReceiptNames(names, 'de-DE', ocr)).resolves.toEqual([
    { text: 'Milch, 1 l', uncertain: false },
    { text: null, uncertain: true },
    { text: null, uncertain: true },
  ])
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({ endpoint: 'https://ollama.test/api/chat' }),
    expect.objectContaining({
      model: 'formatter',
      messages: [
        {
          role: 'system',
          content: expect.stringContaining('Identify the source language'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            items: names.map((name, index) => ({ index, name })),
            ocrContext: ocr,
          }),
        },
      ],
    }),
  )
})
