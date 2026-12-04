/** @jest-environment node */
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { readReceiptText } from '@/lib/receipt-ocr'
import { extractExpenseInformationFromImage } from './create-from-receipt-button-actions'

jest.mock('../../../../lib/env', () => ({
  env: {
    OLLAMA_BASE_URL: 'https://ollama.test/',
    OLLAMA_RECEIPT_MODEL: 'test-vision-model',
    OLLAMA_RECEIPT_TIMEOUT_SECONDS: 300,
  },
}))
jest.mock('../../../../lib/featureFlags', () => ({
  getRuntimeFeatureFlags: async () => ({ enableReceiptExtract: true }),
}))
jest.mock('../../../../lib/api', () => ({
  getCategories: async () => [{ id: 4, grouping: 'Food', name: 'Groceries' }],
}))
jest.mock('../../../../lib/receipt-ocr', () => ({
  readReceiptText: jest.fn(),
}))
jest.mock('../../../../lib/expense-document-storage', () => ({
  readDocumentImage: jest.fn(),
}))

const ID = 'd842fec0-6c8c-498d-a094-b7d726c62ea5'
const GROUP = 'test-group'
const IMAGE = `/api/expense-documents/${GROUP}/${ID}`
const RECEIPT = {
  amount: 4.25,
  categoryId: '4',
  currencyCode: 'EUR',
  date: '2026-03-01',
  title: 'Lunch, drinks and tip',
  items: [
    { name: 'Sandwich', amount: 3 },
    { name: 'Coffee', amount: 1.5 },
    { name: 'Discount', amount: -0.25 },
  ],
}

describe('extractExpenseInformationFromImage', () => {
  const mockFetch = jest.fn<
    ReturnType<typeof fetch>,
    Parameters<typeof fetch>
  >()

  beforeEach(() => {
    mockFetch.mockReset()
    jest.mocked(readReceiptText).mockReset()
    env.OLLAMA_RECEIPT_OCR_LANGUAGES = undefined
    jest.spyOn(globalThis, 'fetch').mockImplementation(mockFetch)
    jest.mocked(readDocumentImage).mockResolvedValue(Buffer.from('image'))
  })

  afterEach(() => jest.restoreAllMocks())

  it('sends locally stored bytes and a structured-output schema to Ollama', async () => {
    mockFetch.mockResolvedValue(
      Response.json({ message: { content: JSON.stringify(RECEIPT) } }),
    )

    const timeout = jest.spyOn(AbortSignal, 'timeout')
    expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
      RECEIPT,
    )
    expect(timeout).toHaveBeenCalledWith(300_000)
    expect(readDocumentImage).toHaveBeenCalledWith(GROUP, ID)
    const [url, options] = mockFetch.mock.calls[0]
    expect(url).toBe('https://ollama.test/api/chat')
    const body = JSON.parse(String(options?.body))
    expect(body).toMatchObject({
      model: 'test-vision-model',
      stream: false,
      format: {
        properties: {
          currencyCode: expect.any(Object),
          items: { type: 'array' },
        },
      },
      messages: [{ images: [Buffer.from('image').toString('base64')] }],
    })
  })

  describe('with local OCR enabled', () => {
    const { items, amount, ...metadata } = RECEIPT
    const textReceipt = {
      ...metadata,
      totalPriceId: 4,
      items: items.map(({ name }, index) => ({ name, priceId: index + 1 })),
    }

    beforeEach(() => {
      env.OLLAMA_RECEIPT_OCR_LANGUAGES = 'deu+eng'
      jest.mocked(readReceiptText).mockResolvedValue({
        text: 'Sandwich 3,00 [price:1]\nCoffee 1,50 [price:2]\nDiscount -0,25 [price:3]\nTotal 4,25 [price:4]',
        prices: new Map([
          [1, 3000],
          [2, 1500],
          [3, -250],
          [4, amount * 1000],
        ]),
      })
    })

    it('sends OCR text and obtains the prices from the referenced text tokens', async () => {
      mockFetch.mockResolvedValue(
        Response.json({ message: { content: JSON.stringify(textReceipt) } }),
      )
      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
        RECEIPT,
      )
      expect(readReceiptText).toHaveBeenCalledWith(
        Buffer.from('image'),
        'deu+eng',
      )
      const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body))
      expect(body).toHaveProperty(
        'messages.0.content',
        expect.stringContaining('Discount -0,25 [price:3]'),
      )
      expect(body).not.toHaveProperty('messages.0.images')
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it.each([2, 99, 4])(
      'falls back to vision for reused, unknown or total price reference %s',
      async (priceId) => {
        mockFetch
          .mockResolvedValueOnce(
            Response.json({
              message: {
                content: JSON.stringify({
                  ...textReceipt,
                  items: [
                    { name: items[0].name, priceId },
                    ...textReceipt.items.slice(1),
                  ],
                }),
              },
            }),
          )
          .mockResolvedValueOnce(
            Response.json({ message: { content: JSON.stringify(RECEIPT) } }),
          )
        expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
          RECEIPT,
        )
        const [textCall, imageCall] = mockFetch.mock.calls
        const body = JSON.parse(String(imageCall[1]?.body))
        expect(body).toHaveProperty('messages.0.images', [
          Buffer.from('image').toString('base64'),
        ])
        expect(imageCall[1]?.signal).toBe(textCall[1]?.signal)
      },
    )

    function partialOcrResponse() {
      return Response.json({
        message: {
          content: JSON.stringify({
            ...textReceipt,
            items: textReceipt.items.slice(0, 1),
          }),
        },
      })
    }

    it('repairs an incomplete text scan using OCR references and image-only prices', async () => {
      mockFetch
        .mockResolvedValueOnce(partialOcrResponse())
        .mockResolvedValueOnce(
          Response.json({
            message: {
              content: JSON.stringify({
                ...RECEIPT,
                items: [
                  { name: items[0].name, priceId: 1, amount: 99 },
                  { name: items[1].name, priceId: null, amount: 1.5 },
                  { name: items[2].name, priceId: 3, amount: null },
                ],
              }),
            },
          }),
        )

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
        RECEIPT,
      )
      const body = JSON.parse(String(mockFetch.mock.calls[1][1]?.body))
      expect(body).toHaveProperty(
        'messages.0.content',
        expect.stringContaining('Coffee 1,50 [price:2]'),
      )
      expect(body).toHaveProperty('messages.0.images', [
        Buffer.from('image').toString('base64'),
      ])
    })

    it('keeps the grounded rows when image analysis changes the printed total', async () => {
      mockFetch
        .mockResolvedValueOnce(partialOcrResponse())
        .mockResolvedValueOnce(
          Response.json({
            message: {
              content: JSON.stringify({
                ...RECEIPT,
                amount: 1.5,
                items: [{ name: items[1].name, priceId: 2 }],
              }),
            },
          }),
        )

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual({
        ...RECEIPT,
        items: items.slice(0, 1),
      })
    })

    it('keeps the grounded rows when the image scan is interrupted', async () => {
      mockFetch
        .mockResolvedValueOnce(partialOcrResponse())
        .mockRejectedValueOnce(
          new DOMException('The scan timed out.', 'TimeoutError'),
        )

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual({
        ...RECEIPT,
        items: items.slice(0, 1),
      })
    })
  })

  it.each([
    { ...RECEIPT, items: [{ name: 'Coffee', amount: '1.50' }] },
    { ...RECEIPT, date: '2026-02-31' },
    { ...RECEIPT, items: null },
  ])('rejects invalid structured output', async (receipt) => {
    mockFetch.mockResolvedValue(
      Response.json({ message: { content: JSON.stringify(receipt) } }),
    )
    await expect(
      extractExpenseInformationFromImage(GROUP, IMAGE),
    ).rejects.toThrow()
  })

  it.each([
    'https://other.example/receipt.jpg',
    '/api/expense-documents/other-group/' + ID,
    '/api/expense-documents/test-group/../../secrets',
  ])('rejects an image outside the current group at %s', async (url) => {
    await expect(
      extractExpenseInformationFromImage(GROUP, url),
    ).rejects.toThrow('Invalid receipt image.')
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
