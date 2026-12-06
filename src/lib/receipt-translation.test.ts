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
    useReceiptModel: false,
    translationModel: undefined,
    model: 'formatter',
    think: undefined,
  },
  {
    useReceiptModel: false,
    translationModel: 'qwen3:4b',
    model: 'qwen3:4b',
    think: false,
  },
  {
    useReceiptModel: true,
    translationModel: 'qwen3:4b',
    model: 'formatter',
    think: undefined,
  },
])(
  'translates by index using $model and marks missing entries uncertain',
  async ({ useReceiptModel, translationModel, model, think }) => {
    const log = jest.spyOn(console, 'info').mockImplementation(() => {})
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
            { index: 3, description: 'Brot', uncertain: false },
            { index: 2, description: null, uncertain: false },
            { index: 0, description: 'Milch, 1 l', uncertain: false },
          ],
        }),
      },
    })
    const names = ['MLIJEKO 1L', 'KRUH', 'XX', 'Brot']
    const ocr = 'MALOPRODAJA\nMLIJEKO 1L 1,29'
    await expect(
      translateReceiptNames(names, 'de-DE', ocr, { useReceiptModel }),
    ).resolves.toEqual([
      { text: 'Milch, 1 l', uncertain: false },
      { text: null, uncertain: true },
      { text: null, uncertain: true },
      { text: 'Brot', uncertain: false },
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
            content: expect.stringContaining(
              'short product description in German',
            ),
          },
          {
            role: 'user',
            content: JSON.stringify({ names, ocrContext: ocr }),
          },
        ],
      }),
    )
    expect(log).toHaveBeenCalledWith(
      'Receipt translation completed',
      expect.objectContaining({
        translatedCount: 1,
        missingCount: 2,
        unchangedCount: 1,
      }),
    )
  },
)
