'use client'

import { CategoryIcon } from '@/app/groups/[groupId]/expenses/category-icon'
import {
  extractExpenseInformationFromImage,
  ReceiptExtractedInfo,
} from '@/app/groups/[groupId]/expenses/create-from-receipt-button-actions'
import { DocumentImageEditor } from '@/components/document-image-editor'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { ToastAction } from '@/components/ui/toast'
import { useToast } from '@/components/ui/use-toast'
import { useAnalytics } from '@/lib/analytics/context'
import type { Currency } from '@/lib/currency'
import { useMediaQuery } from '@/lib/hooks'
import { randomId } from '@/lib/random'
import {
  MAX_RECEIPT_AMOUNT,
  MAX_RECEIPT_ITEMS,
  MAX_RECEIPT_MINOR_UNITS,
  splitReceiptItems,
} from '@/lib/receipt-split'
import { uploadExpenseDocument } from '@/lib/upload-expense-document'
import {
  amountAsDecimal,
  amountAsMinorUnits,
  formatCurrency,
  formatDate,
  getCurrencyFromGroup,
} from '@/lib/utils'
import { trpc } from '@/trpc/client'
import {
  Check,
  ChevronRight,
  FileQuestion,
  Loader2,
  Plus,
  Receipt,
  Trash2,
} from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { PropsWithChildren, ReactNode, useRef, useState } from 'react'
import { useCurrentGroup } from '../current-group-context'

type ReceiptDocument = Awaited<ReturnType<typeof uploadExpenseDocument>>
type ReceiptItem = {
  id: string
  name: string
  price: string
  participants: string[]
}

function newReceiptItem(name = '', price = ''): ReceiptItem {
  return { id: randomId(), name, price, participants: [] }
}

function readPrice(price: string, currency: Currency) {
  const value = price.trim().replace(',', '.')
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null
  const decimalPlaces = value.split('.')[1]?.replace(/0+$/, '').length ?? 0
  if (decimalPlaces > currency.decimal_digits) return null
  const amount = Number(value)
  const units = amountAsMinorUnits(amount, currency)
  return Math.abs(amount) <= MAX_RECEIPT_AMOUNT &&
    Math.abs(units) <= MAX_RECEIPT_MINOR_UNITS
    ? units
    : null
}

export function CreateFromReceiptButton({
  enableReceiptOcr,
}: {
  enableReceiptOcr: boolean
}) {
  const t = useTranslations('CreateFromReceipt')
  const isDesktop = useMediaQuery('(min-width: 640px)')

  const DialogOrDrawer = isDesktop
    ? CreateFromReceiptDialog
    : CreateFromReceiptDrawer

  return (
    <DialogOrDrawer
      trigger={
        <Button
          size="icon"
          variant="secondary"
          title={t('Dialog.triggerTitle')}
        >
          <Receipt className="w-4 h-4" />
        </Button>
      }
      title={
        <>
          <span>{t('Dialog.title')}</span>
          <Badge className="bg-pink-700 hover:bg-pink-600 dark:bg-pink-500 dark:hover:bg-pink-600">
            Beta
          </Badge>
        </>
      }
      description={<>{t('Dialog.description')}</>}
    >
      <ReceiptDialogContent enableReceiptOcr={enableReceiptOcr} />
    </DialogOrDrawer>
  )
}

function ReceiptDialogContent({
  enableReceiptOcr,
}: {
  enableReceiptOcr: boolean
}) {
  const { groupId, group } = useCurrentGroup()
  const sendEvent = useAnalytics()
  const { data: categoriesData } = trpc.categories.list.useQuery()
  const categories = categoriesData?.categories

  const locale = useLocale()
  const t = useTranslations('CreateFromReceipt')
  const [pending, setPending] = useState(false)
  const [editFile, setEditFile] = useState<File | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const selectImageButton = useRef<HTMLButtonElement>(null)
  const { toast } = useToast()
  const router = useRouter()
  const [document, setDocument] = useState<ReceiptDocument | null>(null)
  const [receiptInfo, setReceiptInfo] = useState<ReceiptExtractedInfo | null>(
    null,
  )
  const [items, setItems] = useState<ReceiptItem[]>([])
  const [receiptTotal, setReceiptTotal] = useState('')
  const [lastScanUsedOcr, setLastScanUsedOcr] = useState(enableReceiptOcr)
  const [showUnassigned, setShowUnassigned] = useState(false)
  const [rescanChoice, setRescanChoice] = useState<boolean | null>(null)

  const scan = async (upload: ReceiptDocument, useOcr = enableReceiptOcr) => {
    try {
      setRescanChoice(null)
      setPending(true)
      setLastScanUsedOcr(useOcr)
      const extracted = await extractExpenseInformationFromImage(
        groupId,
        upload.url,
        useOcr,
      )
      setShowUnassigned(false)
      setReceiptInfo(extracted)
      setReceiptTotal(extracted.amount?.toString() ?? '')
      setItems(
        extracted.items.map(({ name, amount }) =>
          newReceiptItem(name, amount?.toString()),
        ),
      )
    } catch (error) {
      console.error(error)
      toast({
        title: t('ScanError.title'),
        description: t('ScanError.description'),
        variant: 'destructive',
      })
    } finally {
      setPending(false)
    }
  }

  const uploadReceipt = async (file: File) => {
    sendEvent(
      { event: 'expense: scan receipt', props: {} },
      `/groups/${groupId}/expenses`,
    )
    try {
      setPending(true)
      const upload = await uploadExpenseDocument(groupId, file)
      setDocument(upload)
      setReceiptInfo(null)
      setItems([])
      setReceiptTotal('')
      await scan(upload)
    } catch (error) {
      console.error(error)
      toast({
        title: t('ErrorToast.title'),
        description: t('ErrorToast.description'),
        variant: 'destructive',
        action: (
          <ToastAction
            altText={t('ErrorToast.retry')}
            onClick={() => uploadReceipt(file)}
          >
            {t('ErrorToast.retry')}
          </ToastAction>
        ),
      })
    } finally {
      setPending(false)
    }
  }

  if (!group) return null

  if (editFile) {
    return (
      <DocumentImageEditor
        file={editFile}
        confirmLabel={t('Dialog.scanImage')}
        onCancel={() => {
          setEditFile(null)
          requestAnimationFrame(() => selectImageButton.current?.focus())
        }}
        onConfirm={(file) => {
          setEditFile(null)
          void uploadReceipt(file)
        }}
      />
    )
  }

  const currency = getCurrencyFromGroup(group)
  const pricedItems = items.map((item) => ({
    ...item,
    amount: readPrice(item.price, currency),
  }))
  const validPrices = pricedItems.every(({ amount }) => amount !== null)
  const itemTotal = pricedItems.reduce(
    (sum, { amount }) => sum + (amount ?? 0),
    0,
  )
  const enteredTotal = readPrice(receiptTotal, currency)
  const total = enteredTotal ?? itemTotal
  const totals = splitReceiptItems(
    pricedItems.map(({ participants, amount }) => ({
      participants,
      amount: amount ?? 0,
    })),
  )
  const allocations = Array.from(totals).filter(([, amount]) => amount > 0)
  const invalidTotal =
    (receiptTotal.trim() !== '' && enteredTotal === null) ||
    total <= 0 ||
    total > MAX_RECEIPT_MINOR_UNITS
  const totalMismatch = enteredTotal !== null && enteredTotal !== itemTotal
  const incompleteItems =
    !validPrices ||
    items.some(({ name, participants }) => !name.trim() || !participants.length)
  const negativeShare = Array.from(totals.values()).some((amount) => amount < 0)
  const invalidSplit =
    invalidTotal || totalMismatch || incompleteItems || negativeShare

  const updateItem = (
    id: string,
    update: (item: ReceiptItem) => ReceiptItem,
  ) => {
    setItems((previous) =>
      previous.map((item) => (item.id === id ? update(item) : item)),
    )
  }

  const participantIds = group.participants.map(({ id }) => id)
  const pendingAssignments = items.filter(
    ({ participants }) => !participants.length,
  ).length
  const participantsWithTotals = group.participants.filter(({ id }) =>
    Boolean(totals.get(id)),
  )
  const draftEdited =
    receiptTotal !== (receiptInfo?.amount?.toString() ?? '') ||
    items.length !== (receiptInfo?.items.length ?? 0) ||
    items.some(({ name, price, participants }, index) => {
      const original = receiptInfo?.items[index]
      return (
        participants.length > 0 ||
        name !== original?.name ||
        price !== (original?.amount?.toString() ?? '')
      )
    })

  const requestRescan = (upload: ReceiptDocument, useOcr: boolean) => {
    if (draftEdited) setRescanChoice(useOcr)
    else void scan(upload, useOcr)
  }

  const receiptInfoCategory =
    (receiptInfo?.categoryId &&
      categories?.find((c) => String(c.id) === receiptInfo.categoryId)) ||
    null

  return (
    <div className="space-y-4 text-sm">
      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) setEditFile(file)
        }}
      />
      <div
        className={
          document
            ? 'grid items-start gap-4 sm:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]'
            : ''
        }
      >
        <section
          className={
            document
              ? 'min-w-0 space-y-3 sm:sticky sm:top-0 sm:rounded-lg sm:border sm:bg-background sm:p-3'
              : ''
          }
        >
          <div className="grid gap-x-4 gap-y-2 grid-cols-3">
            <Button
              variant="secondary"
              className="row-span-3 w-full h-full min-h-28 relative"
              ref={selectImageButton}
              aria-label={t('Dialog.selectImage')}
              onClick={() => fileInput.current?.click()}
              disabled={pending}
            >
              {pending ? (
                <Loader2 className="w-8 h-8 animate-spin" />
              ) : document ? (
                <Image
                  src={document.url}
                  width={document.width}
                  height={document.height}
                  unoptimized
                  className="absolute inset-2 w-[calc(100%-1rem)] h-[calc(100%-1rem)] object-contain"
                  alt=""
                />
              ) : (
                <span className="whitespace-normal text-xs sm:text-sm text-muted-foreground">
                  {t('Dialog.selectImage')}
                </span>
              )}
            </Button>
            <div className="col-span-2">
              <strong>{t('Dialog.titleLabel')}</strong>
              <div>
                {receiptInfo ? (receiptInfo.title ?? <Unknown />) : '…'}
              </div>
            </div>
            <div className="col-span-2">
              <strong>{t('Dialog.categoryLabel')}</strong>
              <div>
                {receiptInfo ? (
                  receiptInfoCategory ? (
                    <div className="flex items-center">
                      <CategoryIcon
                        category={receiptInfoCategory}
                        className="inline w-4 h-4 mr-2"
                      />
                      <span className="mr-1">
                        {receiptInfoCategory.grouping}
                      </span>
                      <ChevronRight className="inline w-3 h-3 mr-1" />
                      <span>{receiptInfoCategory.name}</span>
                    </div>
                  ) : (
                    <Unknown />
                  )
                ) : (
                  ''
                )}
              </div>
            </div>
            <label>
              <strong>{t('Dialog.amountLabel')}</strong>
              <Input
                inputMode="decimal"
                value={receiptTotal}
                placeholder={currency.symbol}
                disabled={!document || pending}
                onChange={(event) => setReceiptTotal(event.target.value)}
              />
              {receiptTotal.trim() !== '' && invalidTotal && (
                <small className="text-destructive">
                  {t('Items.invalidTotal')}
                </small>
              )}
            </label>
            <div>
              <strong>{t('Dialog.dateLabel')}</strong>
              <div>
                {receiptInfo ? (
                  receiptInfo.date ? (
                    formatDate(
                      new Date(`${receiptInfo?.date}T12:00:00.000Z`),
                      locale,
                      { dateStyle: 'medium' },
                    )
                  ) : (
                    <Unknown />
                  )
                ) : (
                  '…'
                )}
              </div>
            </div>
          </div>
          {document && (
            <>
              <details className="rounded-md border p-2">
                <summary className="cursor-pointer font-medium">
                  {t('Dialog.viewImage')}
                </summary>
                <Image
                  src={document.url}
                  width={document.width}
                  height={document.height}
                  unoptimized
                  className="mt-2 h-auto max-h-[45dvh] w-full object-contain"
                  alt={t('Dialog.receiptImage')}
                />
                <a
                  href={document.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-block underline underline-offset-4"
                >
                  {t('Dialog.openImage')}
                </a>
              </details>
              {pending && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t('Dialog.scanning')}
                </p>
              )}
              {!pending && rescanChoice !== null && (
                <div
                  className="space-y-2"
                  role="group"
                  aria-label={t('Items.rescanEdits')}
                >
                  <p>{t('Items.rescanEdits')}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => scan(document, rescanChoice)}
                    >
                      {t('Items.replaceAndScan')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setRescanChoice(null)}
                    >
                      {t('Items.keepEdits')}
                    </Button>
                  </div>
                </div>
              )}
              {!pending && rescanChoice === null && (
                <div className="flex flex-wrap gap-2">
                  {!receiptInfo && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => requestRescan(document, lastScanUsedOcr)}
                    >
                      {t('Items.retryScan')}
                    </Button>
                  )}
                  {enableReceiptOcr && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => requestRescan(document, !lastScanUsedOcr)}
                    >
                      {t(
                        lastScanUsedOcr
                          ? 'Items.scanWithoutOcr'
                          : 'Items.scanWithOcr',
                      )}
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </section>
        {document && (
          <fieldset disabled={pending} className="space-y-3">
            <legend className="font-semibold">{t('Items.title')}</legend>
            <p className="text-muted-foreground">
              {t('Items.description', {
                currency: currency.code || currency.symbol,
              })}
            </p>
            {receiptInfo?.currencyCode &&
              currency.code &&
              receiptInfo.currencyCode !== currency.code && (
                <p role="status" className="text-sm text-destructive">
                  {t('Items.currencyMismatch', {
                    receiptCurrency: receiptInfo.currencyCode,
                    groupCurrency: currency.code,
                  })}
                </p>
              )}
            {items.length > 0 && (
              <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
                <p className="font-medium tabular-nums" aria-live="polite">
                  {t('Items.assignmentProgress', {
                    assigned: items.length - pendingAssignments,
                    total: items.length,
                  })}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-pressed={showUnassigned}
                    onClick={() => setShowUnassigned(!showUnassigned)}
                  >
                    {t('Items.onlyUnassigned')}
                  </Button>
                  {pendingAssignments > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setItems((previous) =>
                          previous.map((item) =>
                            item.participants.length
                              ? item
                              : { ...item, participants: participantIds },
                          ),
                        )
                      }
                    >
                      {t('Items.shareUnassigned', {
                        count: pendingAssignments,
                      })}
                    </Button>
                  )}
                </div>
              </div>
            )}
            {showUnassigned && !pendingAssignments && (
              <p className="text-muted-foreground">{t('Items.allAssigned')}</p>
            )}
            {items.map((item, index) => {
              if (showUnassigned && item.participants.length) return null
              const allSelected =
                item.participants.length === participantIds.length
              return (
                <div key={item.id} className="space-y-2 rounded-md border p-3">
                  <div className="grid grid-cols-[minmax(0,1fr)_5rem_auto] sm:grid-cols-[minmax(0,1fr)_6rem_auto] gap-2">
                    <label className="min-w-0">
                      {t('Items.product', { number: index + 1 })}
                      <Input
                        value={item.name}
                        maxLength={200}
                        onChange={(event) => {
                          const name = event.target.value
                          updateItem(item.id, (line) => ({ ...line, name }))
                        }}
                      />
                    </label>
                    <label>
                      {t('Items.price')}
                      <Input
                        inputMode="decimal"
                        aria-invalid={pricedItems[index].amount === null}
                        className="aria-invalid:border-destructive"
                        value={item.price}
                        onChange={(event) => {
                          const price = event.target.value
                          updateItem(item.id, (line) => ({ ...line, price }))
                        }}
                      />
                    </label>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="self-end"
                      aria-label={t('Items.remove', { number: index + 1 })}
                      onClick={() =>
                        setItems((previous) =>
                          previous.filter(({ id }) => id !== item.id),
                        )
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                  <div
                    role="group"
                    aria-label={t('Items.assignFor', {
                      name:
                        item.name || t('Items.product', { number: index + 1 }),
                    })}
                    className="space-y-2 border-t pt-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium">
                        {t('Items.assignmentCount', {
                          count: item.participants.length,
                        })}
                      </span>
                      {participantIds.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            updateItem(item.id, (line) => ({
                              ...line,
                              participants: allSelected ? [] : participantIds,
                            }))
                          }
                        >
                          {t(
                            allSelected
                              ? 'Items.clearSelection'
                              : 'Items.selectAll',
                          )}
                        </Button>
                      )}
                    </div>
                    <div className="flex max-h-36 flex-wrap gap-2 overflow-auto p-0.5">
                      {group.participants.map(({ id, name }) => {
                        const selected = item.participants.includes(id)
                        return (
                          <Button
                            key={id}
                            type="button"
                            size="sm"
                            variant={selected ? 'default' : 'outline'}
                            aria-pressed={selected}
                            className="h-auto min-h-10 max-w-full justify-start whitespace-normal wrap-anywhere rounded-full"
                            onClick={() =>
                              updateItem(item.id, (line) => ({
                                ...line,
                                participants: selected
                                  ? line.participants.filter(
                                      (participant) => participant !== id,
                                    )
                                  : [...line.participants, id],
                              }))
                            }
                          >
                            {selected && (
                              <Check aria-hidden className="size-4 shrink-0" />
                            )}
                            {name}
                          </Button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )
            })}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending || items.length >= MAX_RECEIPT_ITEMS}
              onClick={() =>
                setItems((previous) => [...previous, newReceiptItem()])
              }
            >
              <Plus className="mr-2 size-4" />
              {t('Items.add')}
            </Button>
            {items.length > 0 && (
              <div aria-live="polite" className="space-y-1">
                {incompleteItems && (
                  <p className="text-muted-foreground">
                    {t('Items.incomplete')}
                  </p>
                )}
                {receiptTotal.trim() === '' && invalidTotal && (
                  <p className="text-destructive">{t('Items.invalidTotal')}</p>
                )}
                {negativeShare && (
                  <p className="text-destructive">{t('Items.negativeShare')}</p>
                )}
                {participantsWithTotals.length > 0 && (
                  <section className="space-y-1 rounded-lg border p-3">
                    <h3 className="font-medium">{t('Items.assignedTotals')}</h3>
                    <ul className="space-y-1">
                      {participantsWithTotals.map(({ id, name }) => (
                        <li key={id} className="flex justify-between gap-2">
                          <span className="wrap-anywhere">{name}</span>
                          <span className="shrink-0 tabular-nums">
                            {formatCurrency(
                              currency,
                              totals.get(id) ?? 0,
                              locale,
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}
          </fieldset>
        )}
      </div>
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t bg-background py-3">
        <div aria-live="polite">
          {document && items.length > 0 && validPrices && (
            <>
              <p className="font-medium tabular-nums">
                {t('Items.total', {
                  amount: formatCurrency(currency, itemTotal, locale),
                })}
              </p>
              {totalMismatch && enteredTotal !== null && (
                <p className="text-destructive tabular-nums">
                  {t('Items.difference', {
                    amount: formatCurrency(
                      currency,
                      enteredTotal - itemTotal,
                      locale,
                    ),
                  })}
                </p>
              )}
            </>
          )}
        </div>
        <Button
          disabled={
            pending ||
            !document ||
            (items.length > 0
              ? invalidSplit
              : receiptTotal.trim() !== '' && invalidTotal)
          }
          onClick={() => {
            if (!document) return
            sendEvent(
              { event: 'expense: create from receipt', props: {} },
              `/groups/${groupId}/expenses`,
            )

            const params = new URLSearchParams({
              imageUrl: document.url,
              imageWidth: String(document.width),
              imageHeight: String(document.height),
            })
            if (receiptInfo?.title) params.set('title', receiptInfo.title)
            if (receiptInfo?.date) params.set('date', receiptInfo.date)
            if (receiptInfo?.categoryId)
              params.set('categoryId', receiptInfo.categoryId)
            if (items.length || enteredTotal !== null) {
              params.set('amount', String(amountAsDecimal(total, currency)))
            }
            if (items.length) {
              for (const [id, amount] of allocations) {
                params.append('receiptShare', `${id}:${amount}`)
              }
            }
            router.push(`/groups/${group.id}/expenses/create?${params}`)
          }}
        >
          {t('Dialog.continue')}
        </Button>
      </div>
    </div>
  )
}

function Unknown() {
  const t = useTranslations('CreateFromReceipt')
  return (
    <div className="flex gap-1 items-center text-muted-foreground">
      <FileQuestion className="w-4 h-4" />
      <em>{t('unknown')}</em>
    </div>
  )
}

function CreateFromReceiptDialog({
  trigger,
  title,
  description,
  children,
}: PropsWithChildren<{
  trigger: ReactNode
  title: ReactNode
  description: ReactNode
}>) {
  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{title}</DialogTitle>
          <DialogDescription className="text-left">
            {description}
          </DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

function CreateFromReceiptDrawer({
  trigger,
  title,
  description,
  children,
}: PropsWithChildren<{
  trigger: ReactNode
  title: ReactNode
  description: ReactNode
}>) {
  return (
    <Drawer>
      <DrawerTrigger asChild>{trigger}</DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle className="flex items-center gap-2">{title}</DrawerTitle>
          <DrawerDescription className="text-left">
            {description}
          </DrawerDescription>
        </DrawerHeader>
        <div
          data-vaul-no-drag
          className="max-h-[75dvh] overflow-y-auto px-4 pb-4"
        >
          {children}
        </div>
      </DrawerContent>
    </Drawer>
  )
}
