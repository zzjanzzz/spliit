'use client'

import { saveRecentGroup } from '@/app/groups/recent-groups-helpers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getCurrency } from '@/lib/currency'
import { randomId } from '@/lib/random'
import {
  MAX_SPLITWISE_CSV_BYTES,
  parseSplitwiseCsv,
  SplitwiseCsvError,
  type SplitwiseImport,
} from '@/lib/splitwise-csv'
import { formatCurrency } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRef, useState, type FormEvent } from 'react'

type FilePreview = {
  csv: string
  requestId: string
  participants: SplitwiseImport['participants']
  ledgers: Omit<SplitwiseImport['ledgers'][number], 'expenses'>[]
  skipped: number
}

type ImportedGroup = { id: string; name: string }

export function SplitwiseImportForm() {
  const t = useTranslations('Admin.SplitwiseImport')
  const locale = useLocale()
  const utils = trpc.useUtils()
  const fileVersion = useRef(0)
  const [name, setName] = useState('')
  const [preview, setPreview] = useState<FilePreview>()
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const [imported, setImported] = useState<ImportedGroup[]>()

  async function selectFile(file: File | undefined) {
    const version = ++fileVersion.current
    setPreview(undefined)
    setError(undefined)
    setReading(Boolean(file))
    if (!file) return
    try {
      if (file.size > MAX_SPLITWISE_CSV_BYTES) {
        setError(t('tooLarge'))
        return
      }
      const csv = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.arrayBuffer(),
      )
      if (version !== fileVersion.current) return
      const { participants, ledgers, skipped } = parseSplitwiseCsv(csv)
      setPreview({
        csv,
        requestId: randomId(),
        participants,
        ledgers: ledgers.map(({ expenses: _expenses, ...ledger }) => ledger),
        skipped,
      })
    } catch (issue) {
      if (version !== fileVersion.current) return
      if (issue instanceof SplitwiseCsvError) {
        const description = t(`Errors.${issue.issue}`)
        setError(
          issue.line
            ? t('lineError', { line: issue.line, description })
            : description,
        )
      } else {
        setError(t('readError'))
      }
    } finally {
      if (version === fileVersion.current) setReading(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!preview || saving || name.trim().length < 2) return
    setError(undefined)
    setSaving(true)
    try {
      const response = await fetch('/api/admin/groups/import-splitwise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          csv: preview.csv,
          requestId: preview.requestId,
        }),
      })
      if (!response.ok) {
        setError(
          t(
            response.status === 401
              ? 'signInAgain'
              : response.status === 429
                ? 'limited'
                : 'saveError',
          ),
        )
        return
      }
      const { groups } = (await response.json()) as { groups: ImportedGroup[] }
      setImported(groups)
      setPreview(undefined)
      for (const group of groups) saveRecentGroup(group)
      void utils.groups.invalidate()
    } catch {
      setError(t('saveError'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="space-y-5 rounded-lg border bg-card p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      {imported ? (
        <div className="space-y-3">
          <p role="status">{t('complete', { count: imported.length })}</p>
          <div className="flex flex-wrap gap-2">
            {imported.map((group) => (
              <Button key={group.id} asChild>
                <Link href={`/groups/${group.id}`}>{group.name}</Link>
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <form className="space-y-5" onSubmit={submit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="splitwise-group-name">{t('name')}</Label>
              <Input
                id="splitwise-group-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                minLength={2}
                maxLength={50}
                disabled={saving}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="splitwise-csv">{t('file')}</Label>
              <Input
                id="splitwise-csv"
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => void selectFile(event.target.files?.[0])}
                disabled={saving}
                required
              />
            </div>
          </div>
          {reading && <p role="status">{t('reading')}</p>}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {preview && (
            <div className="space-y-3">
              <h2 className="font-semibold">{t('preview')}</h2>
              {preview.ledgers.length > 1 && (
                <p className="text-sm">{t('oneGroupPerCurrency')}</p>
              )}
              {preview.skipped > 0 && (
                <p className="text-sm">
                  {t('skipped', { count: preview.skipped })}
                </p>
              )}
              {preview.ledgers.map((ledger) => (
                <fieldset
                  key={ledger.currency}
                  className="min-w-0 space-y-2 rounded-md border p-3"
                >
                  <legend className="px-1 font-semibold">
                    {ledger.currency}
                  </legend>
                  <p className="text-sm">
                    {t('summary', {
                      transactions: ledger.transactions,
                      payments: ledger.payments,
                      participants: preview.participants.length,
                    })}
                  </p>
                  {ledger.multiplePayers > 0 && (
                    <p className="text-sm text-muted-foreground">
                      {t('multiplePayers', { count: ledger.multiplePayers })}
                    </p>
                  )}
                  {ledger.rounded > 0 && (
                    <p className="text-sm text-muted-foreground">
                      {t('rounded', { count: ledger.rounded })}
                    </p>
                  )}
                  {ledger.footerDiffers && (
                    <p className="text-sm text-destructive">
                      {t('footerDiffers')}
                    </p>
                  )}
                  <details className="text-sm">
                    <summary className="cursor-pointer font-medium">
                      {t('balances')}
                    </summary>
                    <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1">
                      {preview.participants.map((participant, index) => (
                        <div className="contents" key={participant}>
                          <dt className="wrap-anywhere">{participant}</dt>
                          <dd className="text-end tabular-nums">
                            {formatCurrency(
                              getCurrency(ledger.currency),
                              ledger.balances[index],
                              locale,
                            )}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                </fieldset>
              ))}
            </div>
          )}
          <Button
            type="submit"
            disabled={!preview || name.trim().length < 2 || saving}
          >
            {saving ? t('importing') : t('title')}
          </Button>
        </form>
      )}
    </section>
  )
}
