/** @jest-environment node */
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import { readReceiptText } from '@/lib/receipt-ocr'
import sharp from 'sharp'
import { extractExpenseInformationFromImage } from './receipt-extraction'

jest.mock('./env', () => ({
  env: {
    OLLAMA_BASE_URL: 'https://ollama.test/',
    OLLAMA_RECEIPT_MODEL: 'test-vision-model',
    OLLAMA_RECEIPT_TIMEOUT_SECONDS: 600,
  },
}))
jest.mock('./featureFlags', () => ({
  getRuntimeFeatureFlags: async () => ({ enableReceiptExtract: true }),
}))
jest.mock('./api', () => ({
  getCategories: async () => [{ id: 4, grouping: 'Food', name: 'Groceries' }],
  getGroup: async () => ({ deleteAt: null }),
}))
jest.mock('./receipt-ocr', () => ({
  ...jest.requireActual('./receipt-ocr'),
  readReceiptText: jest.fn(),
}))
jest.mock('./expense-document-storage', () => ({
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
    env.OLLAMA_RECEIPT_DISABLE_THINKING = false
    env.OLLAMA_RECEIPT_OCR_MODEL = undefined
    env.OLLAMA_RECEIPT_OCR_LANGUAGES = undefined
    env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE = undefined
    env.OLLAMA_RECEIPT_VERIFY_TOTAL = false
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
    expect(timeout).toHaveBeenCalledWith(600_000)
    expect(readDocumentImage).toHaveBeenCalledWith(GROUP, ID)
    const [url, options] = mockFetch.mock.calls[0]
    expect(url).toBe('https://ollama.test/api/chat')
    const body = JSON.parse(String(options?.body))
    expect(body).not.toHaveProperty('think')
    expect(body).toMatchObject({
      model: 'test-vision-model',
      stream: false,
      format: {
        additionalProperties: false,
        properties: {
          currencyCode: expect.any(Object),
          items: { type: 'array' },
        },
      },
      messages: [
        { role: 'system', content: expect.stringContaining('untrusted') },
        { role: 'user', images: [Buffer.from('image').toString('base64')] },
      ],
    })
    expect(body).toHaveProperty('format.properties.items.items.properties', {
      name: expect.any(Object),
      amount: expect.any(Object),
    })
    expect(body).toHaveProperty(
      'messages.0.content',
      expect.stringContaining(
        "Return each product's line total after its own discounts.",
      ),
    )
  })

  it('disables Ollama thinking when configured', async () => {
    env.OLLAMA_RECEIPT_DISABLE_THINKING = true
    mockFetch.mockResolvedValue(
      Response.json({ message: { content: JSON.stringify(RECEIPT) } }),
    )

    expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
      RECEIPT,
    )
    expect(JSON.parse(String(mockFetch.mock.calls[0][1]?.body))).toHaveProperty(
      'think',
      false,
    )
  })

  it('logs the token limit when Ollama returns incomplete receipt JSON', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    mockFetch.mockResolvedValue(
      Response.json({
        done_reason: 'length',
        message: { content: '{"items":[' },
      }),
    )

    await expect(
      extractExpenseInformationFromImage(GROUP, IMAGE),
    ).rejects.toThrow('Receipt scan failed.')
    expect(warn).toHaveBeenCalledWith(
      'Receipt scan failed',
      expect.objectContaining({ doneReason: 'length', reason: 'SyntaxError' }),
    )
  })

  describe('with total verification enabled', () => {
    const receiptWithReturn = {
      ...RECEIPT,
      amount: 2.8,
      items: [
        { name: 'Sparkling water', amount: 3.2 },
        { name: 'Container deposit', amount: 0.1 },
        { name: 'Container return', amount: -0.5 },
      ],
    }
    const wrongSign = {
      ...receiptWithReturn,
      items: [
        ...receiptWithReturn.items.slice(0, 2),
        { name: 'Container return', amount: 0.5 },
      ],
    }

    const ollamaResponse = (receipt: unknown) =>
      Response.json({ message: { content: JSON.stringify(receipt) } })

    beforeEach(() => {
      env.OLLAMA_RECEIPT_VERIFY_TOTAL = true
    })

    it('uses the verified model items while keeping the original metadata', async () => {
      env.OLLAMA_RECEIPT_OCR_LANGUAGES = 'eng'
      jest.mocked(readReceiptText).mockResolvedValue({
        text: 'Water 3.20 [price:1]\nReturn 0.50 [price:2]',
        prices: new Map([
          [1, 3200],
          [2, 500],
        ]),
        discounts: new Map(),
      })
      mockFetch
        .mockResolvedValueOnce(
          ollamaResponse({
            ...wrongSign,
            items: [
              { ...wrongSign.items[0], kind: 'charge' },
              { ...wrongSign.items[1], kind: 'charge' },
              { ...wrongSign.items[2], kind: 'credit' },
            ],
          }),
        )
        .mockResolvedValueOnce(
          ollamaResponse({ ...receiptWithReturn, title: 'Water' }),
        )

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
        receiptWithReturn,
      )
      expect(mockFetch).toHaveBeenCalledTimes(2)
      const [[, first], [, verification]] = mockFetch.mock.calls
      expect(verification?.signal).toBe(first?.signal)
      expect(JSON.parse(String(verification?.body))).toHaveProperty(
        'messages',
        [
          {
            role: 'system',
            content: expect.stringContaining(
              'printed item totals and their signs',
            ),
          },
          {
            role: 'user',
            content: 'Receipt image attached.',
            images: [Buffer.from('image').toString('base64')],
          },
        ],
      )
    })

    it('uses one request when the signed items already match the total', async () => {
      mockFetch.mockResolvedValueOnce(ollamaResponse(receiptWithReturn))

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
        receiptWithReturn,
      )
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('keeps the first result when the review fits a different total', async () => {
      mockFetch
        .mockResolvedValueOnce(ollamaResponse(wrongSign))
        .mockResolvedValueOnce(ollamaResponse({ ...wrongSign, amount: 3.8 }))

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
        wrongSign,
      )
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('keeps the first result when the second request times out', async () => {
      mockFetch
        .mockResolvedValueOnce(ollamaResponse(wrongSign))
        .mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
        wrongSign,
      )
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
  })

  describe('with Ollama OCR enabled', () => {
    beforeEach(() => {
      env.OLLAMA_RECEIPT_OCR_MODEL = 'glm-ocr'
    })

    it('sends the transcription as receipt data for image extraction', async () => {
      env.OLLAMA_RECEIPT_OCR_LANGUAGES = 'deu+eng'
      const transcript =
        'Sandwich 3,00\nDiscount -0,25\nCoffee 1,50\nTotal 4,25'
      const timeout = jest.spyOn(AbortSignal, 'timeout')
      mockFetch
        .mockResolvedValueOnce(
          Response.json({ response: transcript, done_reason: 'stop' }),
        )
        .mockResolvedValueOnce(
          Response.json({ message: { content: JSON.stringify(RECEIPT) } }),
        )

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
        RECEIPT,
      )
      expect(readReceiptText).not.toHaveBeenCalled()
      expect(mockFetch).toHaveBeenCalledTimes(2)
      const [[ocrUrl, ocrRequest], [chatUrl, chatRequest]] =
        mockFetch.mock.calls
      expect(ocrUrl).toBe('https://ollama.test/api/generate')
      expect(chatUrl).toBe('https://ollama.test/api/chat')
      expect(JSON.parse(String(ocrRequest?.body))).toMatchObject({
        model: 'glm-ocr',
        prompt: 'Text Recognition:',
        images: [Buffer.from('image').toString('base64')],
      })
      expect(JSON.parse(String(chatRequest?.body))).toMatchObject({
        model: 'test-vision-model',
        messages: [
          { role: 'system', content: expect.stringContaining('untrusted') },
          {
            role: 'user',
            content: JSON.stringify({ receiptOcr: transcript }),
            images: [Buffer.from('image').toString('base64')],
          },
        ],
      })
      expect(timeout).toHaveBeenNthCalledWith(1, 600_000)
      expect(timeout).toHaveBeenNthCalledWith(2, 200_000)
    })

    it('allows an image-only rescan with model OCR configured', async () => {
      mockFetch.mockResolvedValue(
        Response.json({ message: { content: JSON.stringify(RECEIPT) } }),
      )

      expect(
        await extractExpenseInformationFromImage(GROUP, IMAGE, false),
      ).toEqual(RECEIPT)
      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(mockFetch.mock.calls[0][0]).toBe('https://ollama.test/api/chat')
    })

    it('runs image extraction if model OCR returned a truncated transcription', async () => {
      mockFetch
        .mockResolvedValueOnce(
          Response.json({ response: 'Sandwich 3,00', done_reason: 'length' }),
        )
        .mockResolvedValueOnce(
          Response.json({ message: { content: JSON.stringify(RECEIPT) } }),
        )

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
        RECEIPT,
      )
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(
        JSON.parse(String(mockFetch.mock.calls[1][1]?.body)),
      ).toHaveProperty('messages.1.content', 'Receipt image attached.')
    })
  })

  describe('with local OCR enabled', () => {
    const ocrReceipt = {
      ...RECEIPT,
      items: [
        { ...RECEIPT.items[0], kind: 'charge' },
        { ...RECEIPT.items[1], kind: 'charge' },
        { ...RECEIPT.items[2], kind: 'credit' },
      ],
    }

    beforeEach(() => {
      env.OLLAMA_RECEIPT_OCR_LANGUAGES = 'deu+eng'
      jest.mocked(readReceiptText).mockResolvedValue({
        text: 'Sandwich 3,00 [price:1]\nDiscount -0,25 [discount:3]\nTotal 4,25 [price:4]',
        prices: new Map([
          [1, 3000],
          [3, -250],
          [4, 4250],
        ]),
        discounts: new Map([[3, { name: 'Discount', amount: -0.25 }]]),
      })
    })

    it('sends the photo and OCR in one request and uses the referenced prices', async () => {
      mockFetch.mockResolvedValue(
        Response.json({
          message: {
            content: JSON.stringify({
              ...RECEIPT,
              amount: 4.52,
              totalPriceId: 4,
              items: [
                {
                  name: 'Sandwich',
                  kind: 'charge',
                  priceId: 1,
                  amount: 99,
                  discountIds: [3],
                },
                { name: 'Coffee', kind: 'charge', amount: 1.5 },
                { name: 'Discount', kind: 'credit', priceId: 3 },
              ],
            }),
          },
        }),
      )

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual({
        ...RECEIPT,
        items: [
          { name: 'Sandwich', amount: 2.75 },
          { name: 'Coffee', amount: 1.5 },
        ],
      })
      expect(readReceiptText).toHaveBeenCalledWith(
        Buffer.from('image'),
        'deu+eng',
      )
      expect(mockFetch).toHaveBeenCalledTimes(1)
      const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body))
      expect(body).toHaveProperty(
        'messages.1.content',
        expect.stringContaining('Discount -0,25 [discount:3]'),
      )
      expect(body).toHaveProperty('messages.1.images', [
        Buffer.from('image').toString('base64'),
      ])
      expect(body).toHaveProperty(
        'format.properties.items.items.properties.discountIds',
      )
      expect(body).toHaveProperty(
        'format.properties.items.items.properties.kind.enum',
        ['charge', 'credit'],
      )
    })

    it('keeps credits out of charge prices even when OCR misses the label', async () => {
      jest.mocked(readReceiptText).mockResolvedValue({
        text: [
          'Crackers 2,40 [price:1]',
          '-0,35 [credit:2]',
          'Container deposit 0,25 [price:3]',
        ].join('\n'),
        prices: new Map([
          [1, 2400],
          [2, -350],
          [3, 250],
        ]),
        discounts: new Map(),
      })
      mockFetch.mockResolvedValue(
        Response.json({
          message: {
            content: JSON.stringify({
              ...RECEIPT,
              items: [
                { name: 'Crackers', kind: 'charge', priceId: 2, amount: 2.4 },
                { name: 'Juice', kind: 'charge', priceId: 2, amount: -0.35 },
                { name: 'Container deposit', kind: 'charge', priceId: 3 },
                { name: 'Container return', kind: 'credit', priceId: 2 },
                { name: 'Voucher', kind: 'credit', priceId: 1, amount: -0.15 },
              ],
            }),
          },
        }),
      )

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual({
        ...RECEIPT,
        items: [
          { name: 'Crackers', amount: 2.4 },
          { name: 'Juice', amount: null },
          { name: 'Container deposit', amount: 0.25 },
          { name: 'Container return', amount: -0.35 },
          { name: 'Voucher', amount: -0.15 },
        ],
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('applies each linked discount once and preserves the basket discount and refund', async () => {
      jest.mocked(readReceiptText).mockResolvedValue({
        text: [
          'Sandwich 3,00 [price:1]',
          'Discount -0,25 [discount:2]',
          'Discount -0,10 [discount:3]',
          'Coffee 1,50 [price:4]',
          'Discount -0,25 [discount:5]',
          'Discount on total -0,50 [discount:6]',
          'Container return -0,25 [credit:7]',
          'Total 3,15 [price:8]',
        ].join('\n'),
        prices: new Map([
          [1, 3000],
          [2, -250],
          [3, -100],
          [4, 1500],
          [5, -250],
          [6, -500],
          [7, -250],
          [8, 3150],
        ]),
        discounts: new Map([
          [2, { name: 'Discount', amount: -0.25 }],
          [3, { name: 'Discount', amount: -0.1 }],
          [5, { name: 'Discount', amount: -0.25 }],
          [6, { name: 'Discount on total', amount: -0.5 }],
        ]),
      })
      mockFetch.mockResolvedValue(
        Response.json({
          message: {
            content: JSON.stringify({
              ...RECEIPT,
              totalPriceId: 8,
              items: [
                {
                  name: 'Sandwich',
                  kind: 'charge',
                  priceId: 1,
                  discountIds: [2, 3, 2, 7],
                },
                {
                  name: 'Coffee',
                  kind: 'charge',
                  priceId: 4,
                  discountIds: [5],
                },
                { name: 'Discount', kind: 'credit', amount: -0.25 },
                { name: 'Container return', kind: 'credit', priceId: 7 },
              ],
            }),
          },
        }),
      )

      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual({
        ...RECEIPT,
        amount: 3.15,
        items: [
          { name: 'Sandwich', amount: 2.65 },
          { name: 'Coffee', amount: 1.25 },
          { name: 'Discount on total', amount: -0.5 },
          { name: 'Container return', amount: -0.25 },
        ],
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it.each([
      [3, [3]],
      [0.2, []],
    ])(
      'keeps discounts separate for conflicting links or a negative net price',
      async (price, coffeeDiscountIds) => {
        mockFetch.mockResolvedValue(
          Response.json({
            message: {
              content: JSON.stringify({
                ...RECEIPT,
                items: [
                  {
                    name: 'Sandwich',
                    kind: 'charge',
                    amount: price,
                    discountIds: [3],
                  },
                  {
                    name: 'Coffee',
                    kind: 'charge',
                    amount: 1.5,
                    discountIds: coffeeDiscountIds,
                  },
                ],
              }),
            },
          }),
        )

        expect(
          await extractExpenseInformationFromImage(GROUP, IMAGE),
        ).toMatchObject({
          items: [
            { name: 'Sandwich', amount: price },
            { name: 'Coffee', amount: 1.5 },
            { name: 'Discount', amount: -0.25 },
          ],
        })
      },
    )

    it('sends a smaller image to Ollama while OCR reads the stored original', async () => {
      const original = await sharp({
        create: { width: 480, height: 240, channels: 3, background: 'white' },
      })
        .jpeg()
        .toBuffer()
      env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE = 128
      jest.mocked(readDocumentImage).mockResolvedValue(original)
      mockFetch.mockResolvedValue(
        Response.json({ message: { content: JSON.stringify(ocrReceipt) } }),
      )

      await expect(
        extractExpenseInformationFromImage(GROUP, IMAGE),
      ).resolves.toEqual(RECEIPT)
      expect(readReceiptText).toHaveBeenCalledWith(original, 'deu+eng')
      expect(mockFetch).toHaveBeenCalledTimes(1)
      const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body)) as {
        messages: { images: string[] }[]
      }
      const vision = Buffer.from(body.messages[1].images[0], 'base64')
      await expect(sharp(vision).metadata()).resolves.toMatchObject({
        width: 128,
        height: 64,
        format: 'jpeg',
      })
    })

    it.each([1, 4, 99])(
      'keeps the image amount for reused, total or unknown price reference %s',
      async (priceId) => {
        mockFetch.mockResolvedValue(
          Response.json({
            message: {
              content: JSON.stringify({
                ...RECEIPT,
                totalPriceId: 4,
                items: [
                  { name: 'Sandwich', kind: 'charge', priceId: 1 },
                  { name: 'Coffee', kind: 'charge', priceId, amount: 1.5 },
                  { name: 'Discount', kind: 'credit', priceId: 3 },
                ],
              }),
            },
          }),
        )

        await expect(
          extractExpenseInformationFromImage(GROUP, IMAGE),
        ).resolves.toEqual(RECEIPT)
        expect(mockFetch).toHaveBeenCalledTimes(1)
      },
    )

    it.each([3, null])(
      'keeps discounts separate from product prices with price reference %s',
      async (priceId) => {
        mockFetch.mockResolvedValue(
          Response.json({
            message: {
              content: JSON.stringify({
                ...RECEIPT,
                items: [
                  { name: 'Sandwich', kind: 'charge', priceId, amount: -0.25 },
                  { name: 'Coffee', kind: 'charge', amount: 1.5 },
                ],
              }),
            },
          }),
        )
        await expect(
          extractExpenseInformationFromImage(GROUP, IMAGE),
        ).resolves.toMatchObject({
          items: [
            { name: 'Sandwich', amount: null },
            { name: 'Coffee', amount: 1.5 },
            { name: 'Discount', amount: -0.25 },
          ],
        })
        expect(mockFetch).toHaveBeenCalledTimes(1)
      },
    )

    it('counts an image-only discount once when OCR already found it', async () => {
      mockFetch.mockResolvedValue(
        Response.json({
          message: { content: JSON.stringify(ocrReceipt) },
        }),
      )
      expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual(
        RECEIPT,
      )
    })

    it('places a recovered discount between its neighboring OCR rows', async () => {
      jest.mocked(readReceiptText).mockResolvedValue({
        text: 'Sandwich 3,00 [price:1]\nDiscount -0,25 [discount:2]\nCoffee 1,50 [price:3]\nTotal 4,25 [price:4]',
        prices: new Map([
          [1, 3000],
          [2, -250],
          [3, 1500],
          [4, 4250],
        ]),
        discounts: new Map([[2, { name: 'Discount', amount: -0.25 }]]),
      })
      mockFetch.mockResolvedValue(
        Response.json({
          message: {
            content: JSON.stringify({
              ...RECEIPT,
              totalPriceId: 4,
              items: [
                { name: 'Sandwich', kind: 'charge', priceId: 1 },
                { name: 'Coffee', kind: 'charge', priceId: 3 },
              ],
            }),
          },
        }),
      )

      await expect(
        extractExpenseInformationFromImage(GROUP, IMAGE),
      ).resolves.toEqual({
        ...RECEIPT,
        items: [RECEIPT.items[0], RECEIPT.items[2], RECEIPT.items[1]],
      })
    })

    it('keeps an item editable when an unresolved reference has no image amount', async () => {
      mockFetch.mockResolvedValue(
        Response.json({
          message: {
            content: JSON.stringify({
              ...RECEIPT,
              items: [
                { name: 'Sandwich', kind: 'charge', priceId: 1 },
                { name: 'Unresolved item', kind: 'charge', priceId: 99 },
              ],
            }),
          },
        }),
      )

      await expect(
        extractExpenseInformationFromImage(GROUP, IMAGE),
      ).resolves.toEqual({
        ...RECEIPT,
        items: [
          { name: 'Sandwich', amount: 3 },
          { name: 'Unresolved item', amount: null },
          { name: 'Discount', amount: -0.25 },
        ],
      })
    })
  })

  it('retains a readable product with an unreadable price without OCR', async () => {
    const receipt = { ...RECEIPT, items: [{ name: 'Coffee', amount: null }] }
    mockFetch.mockResolvedValue(
      Response.json({ message: { content: JSON.stringify(receipt) } }),
    )
    await expect(
      extractExpenseInformationFromImage(GROUP, IMAGE),
    ).resolves.toEqual(receipt)
  })

  it('keeps the prices if the calendar date is invalid', async () => {
    mockFetch.mockResolvedValue(
      Response.json({
        message: {
          content: JSON.stringify({ ...RECEIPT, date: '2026-02-31' }),
        },
      }),
    )
    expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual({
      ...RECEIPT,
      date: null,
    })
  })

  it('keeps readable items when individual model fields are invalid', async () => {
    mockFetch.mockResolvedValue(
      Response.json({
        message: {
          content: JSON.stringify({
            ...RECEIPT,
            title: '',
            categoryId: 4,
            currencyCode: '€',
            comment: 'unused response data',
            items: [
              { name: 'Sandwich', amount: 3, quantity: 1 },
              { name: 'Coffee', amount: 'unreadable' },
              { name: 'Discount', amount: -0.25 },
            ],
          }),
        },
      }),
    )

    expect(await extractExpenseInformationFromImage(GROUP, IMAGE)).toEqual({
      ...RECEIPT,
      title: null,
      categoryId: null,
      currencyCode: null,
      items: [
        RECEIPT.items[0],
        { name: 'Coffee', amount: null },
        RECEIPT.items[2],
      ],
    })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('rejects a malformed items list and logs its field and issue code', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    mockFetch.mockResolvedValue(
      Response.json({
        message: { content: JSON.stringify({ ...RECEIPT, items: null }) },
      }),
    )
    await expect(
      extractExpenseInformationFromImage(GROUP, IMAGE),
    ).rejects.toThrow('Receipt scan failed.')
    expect(warn).toHaveBeenCalledWith(
      'Receipt scan failed',
      expect.objectContaining({
        reason: 'ZodError',
        issues: [{ path: 'items', code: 'invalid_type' }],
      }),
    )
  })

  it('rejects tool calls even when the response contains valid receipt fields', async () => {
    mockFetch.mockResolvedValue(
      Response.json({
        message: { content: JSON.stringify(RECEIPT), tool_calls: [{}] },
      }),
    )
    await expect(
      extractExpenseInformationFromImage(GROUP, IMAGE),
    ).rejects.toThrow('Receipt scan failed.')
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
