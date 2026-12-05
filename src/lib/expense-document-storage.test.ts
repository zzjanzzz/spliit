/** @jest-environment node */
import sharp from 'sharp'
import { prepareDocumentImage } from './expense-document-storage'

jest.mock('./env', () => ({ env: {} }))

const image = () =>
  sharp({
    create: { width: 10, height: 20, channels: 3, background: '#fff' },
  })

it.each(['jpeg', 'png'] as const)(
  'accepts and normalizes %s receipts',
  async (format) => {
    const input = await image().toFormat(format).toBuffer()
    await expect(prepareDocumentImage(input)).resolves.toMatchObject({
      info: { format: 'jpeg', width: 10, height: 20 },
    })
  },
)

it('rejects other decodable formats and invalid JPEG data', async () => {
  const webp = await image().webp().toBuffer()
  await expect(prepareDocumentImage(webp)).resolves.toBeNull()
  await expect(
    prepareDocumentImage(Buffer.from([0xff, 0xd8, 0xff])),
  ).resolves.toBeNull()
})
