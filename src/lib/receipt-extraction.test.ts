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
  amount: receipt.amount,
  categoryId: receipt.categoryId,
  currencyCode: receipt.currencyCode,
  date: receipt.date,
  title: receipt.title,
  itemLayout: 'The price row precedes each product name.',
  entries: [
    {
      kind: 'item',
      source: '731140 1 3,00 A\nSandwich\nDiscount -0,25',
      name: 'Sandwich',
      amount: 2.75,
    },
    {
      kind: 'item',
      source: '731149 1 1,50 B\nCoffee',
      name: 'Coffee',
      amount: 1.5,
    },
  ],
}

describe('extractExpenseInformationFromImage', () => {
  const mockFetch = jest.mocked(fetch)
  const extract = () => extractExpenseInformationFromImage(GROUP, IMAGE)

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

  beforeEach(() => {
    mockFetch.mockReset()
    env.OLLAMA_RECEIPT_OCR_MODEL = 'glm-ocr'
    env.OLLAMA_RECEIPT_DISABLE_THINKING = false
    env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE = undefined
    jest.spyOn(console, 'info').mockImplementation(() => undefined)
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    jest.mocked(readDocumentImage).mockResolvedValue(Buffer.from('image'))
  })

  afterEach(() => jest.restoreAllMocks())

  it('sends the stored image to OCR and its unchanged text to the formatter', async () => {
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
      prompt: 'Text Recognition:',
      images: [Buffer.from('image').toString('base64')],
    })
    const body = JSON.parse(String(chatRequest?.body))
    expect(body).toMatchObject({
      model: 'test-formatter',
      stream: false,
      format: {
        additionalProperties: false,
        properties: {
          itemLayout: { type: 'string' },
          amount: expect.any(Object),
          entries: {
            type: 'array',
            items: { properties: { source: { type: 'string' } } },
          },
        },
      },
      messages: [
        { role: 'system', content: expect.stringContaining('untrusted') },
        { role: 'user' },
      ],
    })
    expect(body).not.toHaveProperty('think')
    expect(body).toHaveProperty('messages.1', {
      role: 'user',
      content: raw,
    })
    expect(timeout).toHaveBeenNthCalledWith(1, 600_000)
    expect(timeout).toHaveBeenNthCalledWith(2, 200_000)
    expect(console.info).toHaveBeenCalledWith(
      'Receipt scan completed',
      expect.objectContaining({
        mode: 'model-ocr+text',
        ocrTiming: expect.objectContaining({ generationMs: 6 }),
      }),
    )
  })

  it('limits only the OCR image size and can disable formatter thinking', async () => {
    env.OLLAMA_RECEIPT_IMAGE_MAX_EDGE = 128
    env.OLLAMA_RECEIPT_DISABLE_THINKING = true
    const original = await sharp({
      create: { width: 480, height: 240, channels: 3, background: 'white' },
    })
      .jpeg()
      .toBuffer()
    jest.mocked(readDocumentImage).mockResolvedValue(original)
    mockScan()

    await expect(extract()).resolves.toEqual(receipt)
    const [[, ocr], [, chat]] = mockFetch.mock.calls
    const { images } = JSON.parse(String(ocr?.body)) as { images: string[] }
    await expect(
      sharp(Buffer.from(images[0], 'base64')).metadata(),
    ).resolves.toMatchObject({ width: 128, height: 64 })
    expect(JSON.parse(String(chat?.body))).toHaveProperty('think', false)
  })

  it('keeps an unassigned discount in printed order and preserves signed returns', async () => {
    mockScan(
      'Bread 3,10\nRabatt -0,25\nBottle return -0,40\nCake 2,00\nTotal 4,45',
      {
        ...formatted,
        amount: 4.45,
        entries: [
          { name: 'Bread', kind: 'item', amount: 3.1 },
          { name: 'Rabatt', kind: 'item', amount: -0.25 },
          { name: 'Bottle return', kind: 'item', amount: -0.4 },
          { name: 'Cake', kind: 'item', amount: 2 },
        ],
      },
    )
    await expect(extract()).resolves.toMatchObject({
      amount: 4.45,
      items: [
        { name: 'Bread', amount: 3.1 },
        { name: 'Rabatt', amount: -0.25 },
        { name: 'Bottle return', amount: -0.4 },
        { name: 'Cake', amount: 2 },
      ],
    })
  })

  it('returns the suggested items even when they do not add up to the printed total', async () => {
    mockScan(transcript, { ...formatted, entries: [formatted.entries[0]] })

    await expect(extract()).resolves.toMatchObject({
      amount: 4.25,
      items: [{ name: 'Sandwich', amount: 2.75 }],
    })
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('keeps editable rows with unknown prices and preserves equal prices', async () => {
    mockScan('Milk 3.87\nChocolate 2.19\nCandy 2.19', {
      ...formatted,
      amount: null,
      entries: [
        { name: 'Milk', kind: 'item', amount: 3.87 },
        { name: 'Chocolate', kind: 'item', amount: 2.19 },
        { name: 'Candy', kind: 'item', amount: 2.19 },
        { name: 'Wafer', kind: 'item', amount: null },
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

  it('shows the formatter’s items and leaves quantity details and payments out of the split', async () => {
    mockScan(
      '3 x 1.29\nMilk B 3.87\nChocolate B 2.19\nWafer B 0.59\nCandy B 2.19\nSumme EUR 8.84\nGegeben KK MC 8.84',
      {
        ...formatted,
        amount: 8.84,
        entries: [
          { name: '3 x 1.29', kind: 'quantity_detail', amount: 3.87 },
          { name: 'Milk', kind: 'item', amount: 3.87 },
          { name: 'Chocolate', kind: 'item', amount: 2.19 },
          { name: 'Wafer', kind: 'item', amount: 0.59 },
          { name: 'Candy', kind: 'item', amount: 2.19 },
          { name: 'Gegeben KK MC', kind: 'payment', amount: 8.84 },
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
  })

  it('stops without formatting when OCR truncates the text', async () => {
    mockFetch.mockResolvedValueOnce(
      Response.json({ response: transcript, done_reason: 'length' }),
    )
    await expect(extract()).rejects.toThrow('Receipt scan failed.')
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('passes the complete OCR transcription to the worker if formatting fails', async () => {
    const raw = `  ${transcript}\n   Card paid\n`
    mockScan(raw, { ...formatted, entries: null })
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
    mockScan(transcript, { ...formatted, entries: null })
    await expect(extract()).rejects.toThrow('Receipt scan failed.')
    expect(console.warn).toHaveBeenCalledWith(
      'Receipt scan failed',
      expect.objectContaining({
        reason: 'ZodError',
        issues: [{ path: 'entries', code: 'invalid_type' }],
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
