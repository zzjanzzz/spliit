/** @jest-environment node */
import { env } from '@/lib/env'
import { requestOllama } from '@/lib/ollama'
import { translateReceiptNames } from './receipt-translation'

jest.mock('./env', () => ({
  env: {
    OLLAMA_BASE_URL: 'https://ollama.test/',
    OLLAMA_RECEIPT_MODEL: 'formatter',
    OLLAMA_RECEIPT_TRANSLATION_MODEL: undefined,
    OLLAMA_RECEIPT_TIMEOUT_SECONDS: 120,
  },
}))
jest.mock('./ollama', () => ({
  ...jest.requireActual('./ollama'),
  requestOllama: jest.fn(),
}))

afterEach(() => jest.restoreAllMocks())

it.each([
  {
    translationModel: undefined,
    model: 'formatter',
    think: undefined,
  },
  {
    translationModel: 'qwen3:4b',
    model: 'qwen3:4b',
    think: false,
  },
])(
  'translates by index using $model and marks missing entries uncertain',
  async ({ translationModel, model, think }) => {
    jest.replaceProperty(
      env,
      'OLLAMA_RECEIPT_TRANSLATION_MODEL',
      translationModel,
    )
    const request = jest.mocked(requestOllama)
    request.mockReset()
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
        model,
        think,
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
  },
)
