/** @jest-environment node */
import { env } from '@/lib/env'
import { requestOllama } from '@/lib/ollama'
import { translateReceiptNames } from './receipt-translation'

jest.mock('./env', () => ({
  env: {
    OLLAMA_BASE_URL: 'https://ollama.test/',
    OLLAMA_RECEIPT_MODEL: 'formatter',
    OLLAMA_RECEIPT_DISABLE_THINKING: false,
    OLLAMA_RECEIPT_KEEP_MODELS_LOADED: false,
    OLLAMA_RECEIPT_TIMEOUT_SECONDS: 120,
  },
}))
jest.mock('./ollama', () => ({
  ...jest.requireActual('./ollama'),
  requestOllama: jest.fn(),
}))

afterEach(() => jest.restoreAllMocks())

it.each([false, true])(
  'uses the receipt model with thinking disabled=%s and marks missing entries uncertain',
  async (disableThinking) => {
    const log = jest.spyOn(console, 'info').mockImplementation(() => {})
    jest.replaceProperty(
      env,
      'OLLAMA_RECEIPT_DISABLE_THINKING',
      disableThinking,
    )
    jest.replaceProperty(
      env,
      'OLLAMA_RECEIPT_KEEP_MODELS_LOADED',
      disableThinking,
    )
    const request = jest.mocked(requestOllama)
    request.mockReset()
    request.mockResolvedValue({
      done_reason: 'stop',
      message: {
        content: JSON.stringify({
          items: [
            { sourceName: 'Brot', description: 'Brot', uncertain: false },
            { sourceName: 'XX', description: null, uncertain: false },
            {
              sourceName: 'MLIJEKO 1L',
              description: 'Milch, 1 l',
              uncertain: false,
            },
            { sourceName: 'SIR', description: 'Käse', uncertain: false },
          ],
        }),
      },
    })
    const names = ['MLIJEKO 1L', 'KRUH', 'XX', 'Brot']
    const printedMilk = 'MLIJEKO 1L PUNOMASNO 1,29'
    const ocr = [
      'MALOPRODAJA',
      'KRUH 2,00',
      'KRUH 2,00',
      printedMilk,
      'SIR 2,50',
    ].join('\n')
    await expect(translateReceiptNames(names, 'de-DE', ocr)).resolves.toEqual([
      { text: 'Milch, 1 l', uncertain: false },
      { text: null, uncertain: true },
      { text: null, uncertain: true },
      { text: 'Brot', uncertain: false },
    ])
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: 'https://ollama.test/api/chat' }),
      expect.objectContaining({
        model: 'formatter',
        think: disableThinking ? false : undefined,
        keep_alive: disableThinking ? -1 : undefined,
        messages: [
          {
            role: 'system',
            content: expect.stringContaining(
              'short product description in German',
            ),
          },
          {
            role: 'user',
            content: JSON.stringify({
              items: [
                { name: 'MLIJEKO 1L', ocrLine: printedMilk },
                { name: 'KRUH' },
                { name: 'XX' },
                { name: 'Brot' },
              ],
            }),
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
