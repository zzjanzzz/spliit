/** @jest-environment node */
import { env } from '@/lib/env'
import { readDocumentImage } from '@/lib/expense-document-storage'
import sharp from 'sharp'
import { fetch, Response } from 'undici'
import { extractExpenseInformationFromImage } from './receipt-extraction'

jest.mock('./env', () => ({
  env: {
    OLLAMA_BASE_URL: 'https://ollama.test/',
    OLLAMA_RECEIPT_MODEL: 'test-formatter',
    OLLAMA_RECEIPT_OCR_MODEL: 'glm-ocr',
    OLLAMA_RECEIPT_TIMEOUT_SECONDS: 600,
  },
}))
jest.mock('./featureFlags', () => ({
  getRuntimeFeatureFlags: async () => ({ enableReceiptExtract: true }),
}))
jest.mock('./api', () => ({
  getCategories: async () => [{ id: 4, name: 'Groceries' }],
  getGroup: async () => ({ deleteAt: null }),
}))
jest.mock('./expense-document-storage', () => ({
  readDocumentImage: jest.fn(),
}))
jest.mock('undici', () => ({
  ...jest.requireActual('undici'),
  fetch: jest.fn(),
}))

const ID = 'd842fec0-6c8c-498d-a094-b7d726c62ea5'
const GROUP = 'test-group'
const IMAGE = `/api/expense-documents/${GROUP}/${ID}`
const transcript = [
  '731140 1 3,00 A',
  'Sandwich',
  'Discount -0,25',
  '731149 1 1,50 B',
  'Coffee',
  'Total 4,25',
].join('\n')
const receipt = {
  amount: 4.25,
  categoryId: '4',
  currencyCode: 'EUR',
  date: '2026-03-01',
  title: 'Lunch',
  items: [
    { name: 'Sandwich', amount: 2.75 },
    { name: 'Coffee', amount: 1.5 },
  ],
}

const formatted = {
  totalPriceId: 4,
  categoryId: receipt.categoryId,
  currencyCode: receipt.currencyCode,
  date: receipt.date,
  title: receipt.title,
  items: [
    {
      kind: 'charge',
      name: 'Sandwich',
      priceId: 1,
      discountIds: [2],
    },
    {
      kind: 'charge',
      name: 'Coffee',
      priceId: 3,
    },
  ],
}

describe('extractExpenseInformationFromImage', () => {
  const mockFetch = jest.mocked(fetch)
  const extract = () => extractExpenseInformationFromImage(GROUP, IMAGE)
  let testImage: Awaited<ReturnType<typeof readDocumentImage>>

  function mockScan(
    ocrText = transcript,
    output: unknown = formatted,
    responseFields: object = {},
  ) {
    mockFetch
      .mockResolvedValueOnce(
        Response.json({
          response: ocrText,
          done_reason: 'stop',
          eval_duration: 6_000_000,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          message: { content: JSON.stringify(output) },
          ...responseFields,
        }),
      )
  }

  function formatterLines() {
    const body = JSON.parse(String(mockFetch.mock.calls[1][1]?.body)) as {
      messages: { content: string }[]
    }
    return (JSON.parse(body.messages[1].content) as { receiptOcr: string[] })
      .receiptOcr
  }

  beforeAll(async () => {
    testImage = await sharp({
      create: { width: 32, height: 64, channels: 3, background: 'white' },
    })
      .jpeg()
      .toBuffer()
  })

  beforeEach(() => {
    mockFetch.mockReset()
    env.OLLAMA_RECEIPT_OCR_MODEL = 'glm-ocr'
    env.OLLAMA_RECEIPT_DISABLE_THINKING = false
    env.OLLAMA_RECEIPT_KEEP_MODELS_LOADED = false
    env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE = undefined
    jest.spyOn(console, 'info').mockImplementation(() => undefined)
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    jest.mocked(readDocumentImage).mockResolvedValue(testImage)
  })

  afterEach(() => jest.restoreAllMocks())

  it('aborts the active OCR request without starting the formatter', async () => {
    const controller = new AbortController()
    mockFetch.mockImplementationOnce(async (_url, init) => {
      expect(init?.signal?.aborted).toBe(false)
      controller.abort()
      expect(init?.signal?.aborted).toBe(true)
      throw init?.signal?.reason
    })

    await expect(
      extractExpenseInformationFromImage(GROUP, IMAGE, undefined, {
        signal: controller.signal,
      }),
    ).rejects.toThrow('Receipt scan failed.')
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('marks printed prices inline without marking item codes or quantities', async () => {
    const raw = `  ${transcript.replaceAll('\n', '\r\n')}\n`
    mockScan(raw)
    const timeout = jest.spyOn(AbortSignal, 'timeout')
    await expect(extract()).resolves.toEqual(receipt)
    expect(readDocumentImage).toHaveBeenCalledWith(GROUP, ID)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    const [[ocrUrl, ocrRequest], [chatUrl, chatRequest]] = mockFetch.mock.calls
    expect(ocrUrl).toBe('https://ollama.test/api/generate')
    expect(chatUrl).toBe('https://ollama.test/api/chat')
    expect(JSON.parse(String(ocrRequest?.body))).toMatchObject({
      model: 'glm-ocr',
      keep_alive: 0,
      prompt: 'Text Recognition:',
      images: [testImage.toString('base64')],
    })
    const body = JSON.parse(String(chatRequest?.body)) as {
      messages: { content: string }[]
    }
    expect(body).toMatchObject({
      model: 'test-formatter',
      stream: false,
      format: {
        additionalProperties: false,
        properties: {
          totalPriceId: { type: 'integer', exclusiveMinimum: 0 },
          items: {
            type: 'array',
            items: {
              required: expect.arrayContaining(['priceId']),
              properties: { priceId: { type: 'integer', exclusiveMinimum: 0 } },
            },
          },
        },
      },
      messages: [
        { role: 'system', content: expect.stringContaining('untrusted') },
        { role: 'user' },
      ],
    })
    expect(body).not.toHaveProperty('think')
    expect(body).not.toHaveProperty('keep_alive')
    expect(JSON.parse(body.messages[1].content)).toEqual({
      receiptOcr: [
        '  731140 1 3,00 [price:1] A',
        'Sandwich',
        'Discount -0,25 [credit:2]',
        '731149 1 1,50 [price:3] B',
        'Coffee',
        'Total 4,25 [price:4]',
        '',
      ],
    })
    expect(timeout).toHaveBeenNthCalledWith(1, 600_000)
    expect(timeout).toHaveBeenNthCalledWith(2, 200_000)
    expect(console.info).toHaveBeenCalledWith(
      'Receipt scan completed',
      expect.objectContaining({
        mode: 'model-ocr+text',
        ocrAmountReferences: 4,
        formattedItems: 2,
        pricedItems: 2,
        ocrTiming: expect.objectContaining({ generationMs: 6 }),
      }),
    )
  })

  it('can resize OCR, disable formatter thinking, and keep both models loaded', async () => {
    env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE = 128
    env.OLLAMA_RECEIPT_DISABLE_THINKING = true
    env.OLLAMA_RECEIPT_KEEP_MODELS_LOADED = true
    const original = await sharp({
      create: { width: 480, height: 240, channels: 3, background: 'white' },
    })
      .jpeg()
      .toBuffer()
    jest.mocked(readDocumentImage).mockResolvedValue(original)
    mockScan()

    await expect(extract()).resolves.toEqual(receipt)
    const [[, ocr], [, chat]] = mockFetch.mock.calls
    const ocrBody = JSON.parse(String(ocr?.body)) as { images: string[] }
    await expect(
      sharp(Buffer.from(ocrBody.images[0], 'base64')).metadata(),
    ).resolves.toMatchObject({ width: 128, height: 64 })
    expect(ocrBody).toHaveProperty('keep_alive', -1)
    expect(JSON.parse(String(chat?.body))).toMatchObject({
      think: false,
      keep_alive: -1,
    })
  })

  it.each([
    {
      width: 1920,
      height: 1920,
      preserveImageDetail: false,
      expected: [1582, 1582],
    },
    {
      width: 1000,
      height: 2560,
      preserveImageDetail: false,
      expected: [1000, 2560],
    },
    {
      width: 1920,
      height: 1920,
      preserveImageDetail: true,
      expected: [1920, 1920],
    },
  ])(
    'prepares an OCR copy of $width × $height with detail mode $preserveImageDetail',
    async ({ width, height, preserveImageDetail, expected }) => {
      const original = await sharp({
        create: { width, height, channels: 3, background: 'white' },
      })
        .jpeg()
        .toBuffer()
      jest.mocked(readDocumentImage).mockResolvedValue(original)
      mockScan()

      await expect(
        extractExpenseInformationFromImage(GROUP, IMAGE, undefined, {
          preserveImageDetail,
        }),
      ).resolves.toEqual(receipt)
      const { images } = JSON.parse(
        String(mockFetch.mock.calls[0][1]?.body),
      ) as { images: string[] }
      const sentImage = Buffer.from(images[0], 'base64')
      await expect(sharp(sentImage).metadata()).resolves.toMatchObject({
        width: expected[0],
        height: expected[1],
      })
      if (expected[0] === width && expected[1] === height)
        expect(sentImage).toEqual(original)
    },
  )

  it('keeps an unassigned discount in printed order and preserves signed returns', async () => {
    mockScan(
      '731140 1 3,10 A\nBread\nRabatt -0,25\n731149 1 2,69 B\nCake\nRabatt -0,67\n731158 -1 - 0,40 A\nBottle return\nTotal 4,47',
      {
        ...formatted,
        totalPriceId: 6,
        items: [
          { name: 'Bread', kind: 'charge', priceId: 1 },
          { name: 'Rabatt', kind: 'credit', priceId: 2 },
          { name: 'Cake', kind: 'charge', priceId: 3, discountIds: [4] },
          { name: 'Bottle return', kind: 'credit', priceId: 5 },
        ],
      },
    )
    await expect(extract()).resolves.toMatchObject({
      amount: 4.47,
      items: [
        { name: 'Bread', amount: 3.1 },
        { name: 'Rabatt', amount: -0.25 },
        { name: 'Cake', amount: 2.02 },
        { name: 'Bottle return', amount: -0.4 },
      ],
    })
  })

  it('returns the suggested items even when they do not add up to the printed total', async () => {
    mockScan(transcript, { ...formatted, items: [formatted.items[0]] })

    await expect(extract()).resolves.toMatchObject({
      amount: 4.25,
      items: [{ name: 'Sandwich', amount: 2.75 }],
    })
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('leaves conflicting prices editable when a printed amount is assigned twice', async () => {
    mockScan(transcript, {
      ...formatted,
      items: [
        ...formatted.items,
        { name: 'Voucher', kind: 'credit', priceId: 2 },
      ],
    })
    await expect(extract()).resolves.toMatchObject({
      items: [
        { name: 'Sandwich', amount: null },
        { name: 'Coffee', amount: 1.5 },
        { name: 'Voucher', amount: null },
      ],
    })
  })

  it('keeps editable rows with unknown prices and preserves equal prices', async () => {
    mockScan('Milk 3.87\nChocolate 2.19\nCandy 2.19', {
      ...formatted,
      totalPriceId: null,
      items: [
        { name: 'Milk', kind: 'charge', priceId: 1 },
        { name: 'Chocolate', kind: 'charge', priceId: 2 },
        { name: 'Candy', kind: 'charge', priceId: 3 },
        { name: 'Wafer', kind: 'charge', priceId: 999 },
      ],
    })
    await expect(extract()).resolves.toMatchObject({
      amount: null,
      items: [
        { name: 'Milk', amount: 3.87 },
        { name: 'Chocolate', amount: 2.19 },
        { name: 'Candy', amount: 2.19 },
        { name: 'Wafer', amount: null },
      ],
    })
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('keeps the printed line total when the formatter repeats a quantity detail as an item', async () => {
    mockScan(
      '3 x 1.29\nMilk B 3.87\nChocolate B 2.19\nWafer B 0.59\nCandy B 2.19\nSumme EUR 8.84\nGegeben KK MC 8.84',
      {
        ...formatted,
        totalPriceId: 5,
        items: [
          { name: '3 × 1,29', kind: 'charge', priceId: 1 },
          { name: 'Milk', kind: 'charge', priceId: 1 },
          { name: 'Chocolate', kind: 'charge', priceId: 2 },
          { name: 'Wafer', kind: 'charge', priceId: 3 },
          { name: 'Candy', kind: 'charge', priceId: 4 },
        ],
      },
    )

    await expect(extract()).resolves.toMatchObject({
      amount: 8.84,
      items: [
        { name: 'Milk', amount: 3.87 },
        { name: 'Chocolate', amount: 2.19 },
        { name: 'Wafer', amount: 0.59 },
        { name: 'Candy', amount: 2.19 },
      ],
    })
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
      'https://ollama.test/api/generate',
      'https://ollama.test/api/chat',
    ])
    expect(JSON.parse(String(mockFetch.mock.calls[1][1]?.body))).toMatchObject({
      messages: [
        expect.anything(),
        { content: expect.stringContaining('3 x 1.29 [unit price]') },
      ],
    })
  })

  it('only offers the printed line totals when quantity and unit-price columns agree', async () => {
    mockScan(
      '1,00 Tea 20 19,90 19,90\n1,00 Notebook 10 24,90\n24,90\n1,00 Socks 20 24,90 24,90 B\nTotal 69,70',
      {
        ...formatted,
        totalPriceId: 4,
        items: [
          { name: 'Tea', kind: 'charge', priceId: 1 },
          { name: 'Notebook', kind: 'charge', priceId: 2 },
          { name: 'Socks', kind: 'charge', priceId: 3 },
        ],
      },
    )

    await expect(extract()).resolves.toMatchObject({
      amount: 69.7,
      items: [
        { name: 'Tea', amount: 19.9 },
        { name: 'Notebook', amount: 24.9 },
        { name: 'Socks', amount: 24.9 },
      ],
    })
    expect(formatterLines()).toEqual([
      '1,00 [quantity] Tea 20 19,90 [unit price column] 19,90 [price:1]',
      '1,00 [quantity] Notebook 10 24,90 [unit price column]',
      '24,90 [price:2]',
      '1,00 [quantity] Socks 20 24,90 [unit price column] 24,90 [price:3] B',
      'Total 69,70 [price:4]',
    ])
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('uses the printed total for weighted items and keeps ambiguous money columns available', async () => {
    mockScan('0.375 Cheese 5.00 1.88\n2.00 Bread 3.00 4.00', {
      ...formatted,
      totalPriceId: null,
      items: [{ name: 'Cheese', kind: 'charge', priceId: 1 }],
    })
    await expect(extract()).resolves.toMatchObject({
      items: [{ name: 'Cheese', amount: 1.88 }],
    })
    expect(formatterLines()).toEqual([
      '0.375 [quantity] Cheese 5.00 [unit price column] 1.88 [price:1]',
      '2.00 [price:2] Bread 3.00 [price:3] 4.00 [price:4]',
    ])
  })

  it('stops without formatting when OCR truncates the text', async () => {
    mockFetch.mockResolvedValueOnce(
      Response.json({ response: transcript, done_reason: 'length' }),
    )
    await expect(extract()).rejects.toThrow('Receipt scan failed.')
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(console.warn).toHaveBeenCalledWith(
      'Receipt scan failed',
      expect.objectContaining({ failure: 'tokenLimit' }),
    )
  })

  it('passes the complete OCR transcription to the worker if formatting fails', async () => {
    const raw = `  ${transcript}\n   Card paid\n`
    mockScan(raw, { ...formatted, items: null })
    const onOcrText = jest.fn<void, [string]>()

    await expect(
      extractExpenseInformationFromImage(GROUP, IMAGE, onOcrText),
    ).rejects.toThrow('Receipt scan failed.')
    expect(onOcrText.mock.calls).toEqual([[raw]])
  })

  it('rejects truncated output from the formatter', async () => {
    mockScan(transcript, formatted, { done_reason: 'length' })
    await expect(extract()).rejects.toThrow('Receipt scan failed.')
    expect(console.warn).toHaveBeenCalledWith(
      'Receipt scan failed',
      expect.objectContaining({ doneReason: 'length' }),
    )
  })

  it('keeps readable items when optional metadata is invalid', async () => {
    mockScan(transcript, {
      ...formatted,
      title: '',
      categoryId: 4,
      currencyCode: '€',
      date: '2026-02-31',
    })
    await expect(extract()).resolves.toEqual({
      ...receipt,
      title: null,
      categoryId: null,
      currencyCode: null,
      date: null,
    })
  })

  it('logs only the field and code for an invalid model response', async () => {
    mockScan(transcript, { ...formatted, items: null })
    await expect(extract()).rejects.toThrow('Receipt scan failed.')
    expect(console.warn).toHaveBeenCalledWith(
      'Receipt scan failed',
      expect.objectContaining({
        reason: 'ZodError',
        issues: [{ path: 'items', code: 'invalid_type' }],
      }),
    )
  })

  it('rejects tool calls even when the response contains valid receipt fields', async () => {
    mockScan(transcript, formatted, {
      message: { content: JSON.stringify(formatted), tool_calls: [{}] },
    })
    await expect(extract()).rejects.toThrow('Receipt scan failed.')
  })

  it('requires an OCR model before attempting any scan', async () => {
    env.OLLAMA_RECEIPT_OCR_MODEL = undefined
    await expect(extract()).rejects.toThrow(
      'Receipt extraction is not configured.',
    )
    expect(mockFetch).not.toHaveBeenCalled()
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
