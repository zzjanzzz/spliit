export async function register() {
  if (
    process.env.NEXT_RUNTIME === 'nodejs' &&
    process.env.NEXT_PHASE !== 'phase-production-build'
  ) {
    const { startDocumentCleanup } = await import('@/lib/document-cleanup')
    const { startReceiptWorker } = await import('@/lib/receipt-worker')
    startDocumentCleanup()
    await startReceiptWorker()
  }
}
