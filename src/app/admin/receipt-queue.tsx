import { Badge } from '@/components/ui/badge'
import { listAdminReceiptScans } from '@/lib/receipt-queue'
import { receiptScanStages } from '@/lib/receipt-scan-progress'
import { getFormatter, getTranslations } from 'next-intl/server'
import { ReceiptQueueRefresh } from './receipt-queue-refresh'

export async function AdminReceiptQueue() {
  const [t, scanStatus, format, scans] = await Promise.all([
    getTranslations('Admin.ReceiptQueue'),
    getTranslations('CreateFromReceipt.Queue.status'),
    getFormatter(),
    listAdminReceiptScans().catch(() => null),
  ])
  const now = Date.now()
  const active =
    scans?.some(
      ({ status, cancelling }) =>
        status === 'QUEUED' || status === 'RUNNING' || cancelling,
    ) ?? false

  return (
    <section
      aria-labelledby="admin-receipt-queue"
      className="rounded-lg border bg-card text-card-foreground"
    >
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <h2 id="admin-receipt-queue" className="font-semibold">
          {t('title')}
        </h2>
        <ReceiptQueueRefresh active={active} />
      </div>
      {scans?.length ? (
        <ul className="divide-y">
          {scans.map((scan) => (
            <li key={scan.id} className="space-y-3 px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="min-w-0 wrap-anywhere font-medium">
                  {scan.groupName}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <time
                    className="text-xs text-muted-foreground"
                    dateTime={scan.queuedAt.toISOString()}
                  >
                    {format.dateTime(scan.queuedAt, {
                      dateStyle: 'short',
                      timeStyle: 'medium',
                    })}
                  </time>
                  <Badge
                    variant={
                      scan.status === 'FAILED' ? 'destructive' : 'secondary'
                    }
                  >
                    {scan.cancelling
                      ? t('cancelling')
                      : scanStatus(scan.status)}
                  </Badge>
                </div>
              </div>
              {!scan.diagnostics &&
              (scan.status === 'READY' || scan.status === 'FAILED') ? (
                <p className="text-sm text-muted-foreground">
                  {t('noDiagnostics')}
                </p>
              ) : (
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {receiptScanStages.map((stage) => {
                    const details = scan.diagnostics?.[stage]
                    const durationMs =
                      details?.status === 'running'
                        ? Math.max(0, now - Date.parse(details.startedAt))
                        : details?.durationMs
                    const waiting =
                      (scan.status === 'QUEUED' || scan.status === 'RUNNING') &&
                      (stage !== 'translation' || scan.translationRequested)
                    return (
                      <div
                        key={stage}
                        className="min-w-0 rounded-md border px-3 py-2 text-sm"
                      >
                        <dt className="font-medium">{t(`stage.${stage}`)}</dt>
                        <dd className="wrap-anywhere text-muted-foreground">
                          {t(
                            `progress.${details?.status ?? (waiting ? 'waiting' : 'skipped')}`,
                          )}
                          {durationMs !== undefined && (
                            <>
                              {' '}
                              ·{' '}
                              {format.number(durationMs / 1000, {
                                style: 'unit',
                                unit: 'second',
                                maximumFractionDigits: 1,
                              })}
                            </>
                          )}
                          {details?.model && (
                            <span className="block text-xs">
                              {details.model}
                            </span>
                          )}
                          {details?.failure && (
                            <span className="block text-destructive">
                              {t(`failure.${details.failure}`, {
                                status: details.httpStatus ?? '',
                              })}
                            </span>
                          )}
                        </dd>
                      </div>
                    )
                  })}
                </dl>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {t(scans ? 'empty' : 'error')}
        </p>
      )}
    </section>
  )
}
