/** @jest-environment node */
import { readDocumentImage } from '@/lib/expense-document-storage'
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
