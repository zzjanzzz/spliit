'use client'

import { CategoryIcon } from '@/app/groups/[groupId]/expenses/category-icon'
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/use-toast'
import { useAnalytics } from '@/lib/analytics/context'
import type { Currency } from '@/lib/currency'
import {
  documentUploadPath,
  parseDocumentUrl,
} from '@/lib/expense-document-url'
import { useMediaQuery } from '@/lib/hooks'
import { randomId } from '@/lib/random'
import type { SavedReceiptItems } from '@/lib/receipt-items'
import {
  MAX_RECEIPT_AMOUNT,
  MAX_RECEIPT_ITEMS,
  MAX_RECEIPT_MINOR_UNITS,
  priceAfterDiscount,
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
import type { AppRouter } from '@/trpc/routers/_app'
import type { inferRouterOutputs } from '@trpc/server'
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
import { useRouter, useSearchParams } from 'next/navigation'
import { PropsWithChildren, ReactNode, useRef, useState } from 'react'
import { useCurrentGroup } from '../current-group-context'

type ReceiptDocument = Awaited<ReturnType<typeof uploadExpenseDocument>>
type ReceiptJob = inferRouterOutputs<AppRouter>['groups']['receipts']['get']
type SavedReceipt = NonNullable<
  inferRouterOutputs<AppRouter>['groups']['expenses']['get']['receipt']
>
type SavedExpenseReview = {
  id: string
  title: string
  amount: number
  photo?: ReceiptDocument
  receipt: SavedReceipt
}

type ReviewSource = { job: ReceiptJob } | { expense: SavedExpenseReview }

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

type ReceiptDialogProps = PropsWithChildren<{
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger: ReactNode
  title: ReactNode
  description: ReactNode
}>

function ReceiptDialog(props: ReceiptDialogProps) {
  const isDesktop = useMediaQuery('(min-width: 640px)')
  return isDesktop ? (
    <CreateFromReceiptDialog {...props} />
  ) : (
    <CreateFromReceiptDrawer {...props} />
  )
}

export function CreateFromReceiptButton() {
  const t = useTranslations('CreateFromReceipt')
  const [open, setOpen] = useState(false)

  return (
    <ReceiptDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          size="icon"
          variant="secondary"
          title={t('Dialog.triggerTitle')}
        >
          <Receipt className="size-4" />
        </Button>
      }
      title={t('Queue.uploadTitle')}
      description={t('Queue.uploadDescription')}
    >
      <ReceiptUpload onQueued={() => setOpen(false)} />
    </ReceiptDialog>
  )
}

function ReceiptUpload({ onQueued }: { onQueued: () => void }) {
  const { groupId } = useCurrentGroup()
  const t = useTranslations('CreateFromReceipt')
  const { toast } = useToast()
  const sendEvent = useAnalytics()
  const utils = trpc.useUtils()
  const enqueue = trpc.groups.receipts.enqueue.useMutation()
  const [editFile, setEditFile] = useState<File | null>(null)
  const [retry, setRetry] = useState<{ file: File; upload?: ReceiptDocument }>()
  const [pending, setPending] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const selectImageButton = useRef<HTMLButtonElement>(null)

  async function queuePhoto(file: File, upload?: ReceiptDocument) {
    setPending(true)
    setEditFile(null)
    setRetry(undefined)

    try {
      upload ??= await uploadExpenseDocument(groupId, file)
      const document = parseDocumentUrl(upload.url)
      if (!document || document.groupId !== groupId)
        throw new Error('Invalid upload')
      await enqueue.mutateAsync({
        groupId,
        id: document.id,
        width: upload.width,
        height: upload.height,
      })
      sendEvent(
        { event: 'expense: scan receipt', props: {} },
        `/groups/${groupId}/expenses`,
      )
      void utils.groups.receipts.list.invalidate({ groupId })
      toast({ title: t('Queue.added') })
      onQueued()
    } catch (error) {
      setRetry({ file, upload })
      const queueFull =
        error instanceof Error &&
        'data' in error &&
        (error.data as { code?: string } | undefined)?.code ===
          'TOO_MANY_REQUESTS'
      toast({
        title: t(queueFull ? 'Queue.full' : 'Queue.enqueueError'),
        variant: 'destructive',
      })
    } finally {
      setPending(false)
    }
  }

  if (editFile) {
    return (
      <DocumentImageEditor
        file={editFile}
        confirmLabel={t('Queue.add')}
        onCancel={() => {
          setEditFile(null)
          requestAnimationFrame(() => selectImageButton.current?.focus())
        }}
        onConfirm={(file) => void queuePhoto(file)}
      />
    )
  }

  return (
    <div className="flex flex-wrap gap-2">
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
      <Button
        ref={selectImageButton}
        onClick={() => fileInput.current?.click()}
        disabled={pending}
      >
        {t('Dialog.selectImage')}
      </Button>
      {retry && (
        <Button
          variant="outline"
          onClick={() => void queuePhoto(retry.file, retry.upload)}
        >
          {t('ErrorToast.retry')}
        </Button>
      )}
      {pending && (
        <p role="status" className="flex items-center gap-2">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t('Queue.uploading')}
        </p>
      )}
    </div>
  )
}

export function ReceiptScanQueue({
  enableReceiptOcr,
}: {
  enableReceiptOcr: boolean
}) {
  const { groupId } = useCurrentGroup()
  const t = useTranslations('CreateFromReceipt')
  const locale = useLocale()
  const { toast } = useToast()
  const utils = trpc.useUtils()
  const reopen = useSearchParams().get('receipt')
  const queue = trpc.groups.receipts.list.useQuery(
    { groupId },
    {
      refetchInterval: ({ state }) =>
        state.data?.some(
          ({ status }) => status === 'QUEUED' || status === 'RUNNING',
        )
          ? 2000
          : 15000,
    },
  )
  const discard = trpc.groups.receipts.discard.useMutation({
    onSuccess: () => utils.groups.receipts.list.invalidate({ groupId }),
    onError: () =>
      toast({ title: t('Queue.discardError'), variant: 'destructive' }),
  })

  if (!queue.data?.length && !queue.isError) return null

  return (
    <section
      className="mx-4 space-y-3 rounded-lg border p-3 sm:mx-6 sm:p-4"
      aria-labelledby="receipt-queue-title"
    >
      <h3 id="receipt-queue-title" className="font-semibold">
        {t('Queue.title')}
      </h3>
      {queue.isError && (
        <p role="status" className="text-sm text-destructive">
          {t('Queue.loadError')}
        </p>
      )}
      <ul className="divide-y">
        {queue.data?.map((job) => {
          const reviewable = job.status === 'READY' || job.status === 'FAILED'
          return (
            <li key={job.id} className="flex flex-wrap items-center gap-3 py-2">
              <Image
                src={`${documentUploadPath(groupId)}/${job.id}`}
                width={job.width}
                height={job.height}
                unoptimized
                loading="lazy"
                className="size-10 rounded bg-muted object-contain"
                alt=""
              />
              <div className="min-w-32 flex-1">
                <p className="font-medium wrap-anywhere">
                  {job.title ?? t('Queue.receipt')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatDate(job.createdAt, locale, {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </p>
              </div>
              <Badge
                role="status"
                variant={job.status === 'FAILED' ? 'destructive' : 'secondary'}
              >
                {t(`Queue.status.${job.status}`)}
              </Badge>
              {reviewable && (
                <ReviewReceiptButton
                  id={job.id}
                  startOpen={reopen === job.id}
                  enableReceiptOcr={enableReceiptOcr}
                />
              )}
              {job.status !== 'RUNNING' && (
                <Button
                  variant="ghost"
                  size="icon"
                  title={t('Queue.discard')}
                  aria-label={t('Queue.discard')}
                  disabled={discard.isPending}
                  onClick={() => discard.mutate({ groupId, id: job.id })}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function ReviewReceiptButton({
  id,
  startOpen,
  enableReceiptOcr,
}: {
  id: string
  startOpen: boolean
  enableReceiptOcr: boolean
}) {
  const { groupId } = useCurrentGroup()
  const t = useTranslations('CreateFromReceipt')
  const [open, setOpen] = useState(startOpen)
  const job = trpc.groups.receipts.get.useQuery(
    { groupId, id },
    {
      enabled: open,
      staleTime: 0,
      refetchInterval: ({ state }) =>
        state.data?.status === 'QUEUED' || state.data?.status === 'RUNNING'
          ? 2000
          : false,
    },
  )

  return (
    <ReceiptDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" variant="outline">
          {t('Queue.review')}
        </Button>
      }
      title={t('Queue.reviewTitle')}
      description={t('Queue.reviewDescription')}
    >
      {job.data &&
      (job.data.status === 'READY' || job.data.status === 'FAILED') ? (
        <ReceiptDialogContent
          source={{ job: job.data }}
          enableReceiptOcr={enableReceiptOcr}
          onClose={() => setOpen(false)}
        />
      ) : (
        <p role="status">
          {t(
            job.isError
              ? 'Queue.loadError'
              : job.isFetching
                ? 'Queue.loading'
                : 'Queue.alreadyQueued',
          )}
        </p>
      )}
    </ReceiptDialog>
  )
}

export function EditSavedReceiptButton({
  expense,
}: {
  expense: SavedExpenseReview
}) {
  const t = useTranslations('CreateFromReceipt')
  const [open, setOpen] = useState(false)
  return (
    <ReceiptDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" variant="outline">
          {t('Saved.edit')}
        </Button>
      }
      title={t('Saved.title')}
      description={t('Queue.reviewDescription')}
    >
      <ReceiptDialogContent
        source={{ expense }}
        enableReceiptOcr={false}
        onClose={() => setOpen(false)}
      />
    </ReceiptDialog>
  )
}

function ReceiptDialogContent({
  enableReceiptOcr,
  source,
  onClose,
}: {
  enableReceiptOcr: boolean
  source: ReviewSource
  onClose: () => void
}) {
  const { groupId, group } = useCurrentGroup()
  const sendEvent = useAnalytics()
  const { data: categoriesData } = trpc.categories.list.useQuery()
  const categories = categoriesData?.categories
  const locale = useLocale()
  const t = useTranslations('CreateFromReceipt')
  const { toast } = useToast()
  const router = useRouter()
  const utils = trpc.useUtils()
  const job = 'job' in source ? source.job : null
  const expense = 'expense' in source ? source.expense : null
  const receiptInfo = job?.result
  const document = job
    ? {
        width: job.width,
        height: job.height,
        url: `${documentUploadPath(groupId)}/${job.id}`,
      }
    : expense?.photo
  const currency = group ? getCurrencyFromGroup(group) : null
  const [items, setItems] = useState<ReceiptItem[]>(() => {
    const savedItems = expense?.receipt.items ?? job?.draft?.items
    if (savedItems && currency) {
      return savedItems.map(({ name, amount, participants }) => ({
        ...newReceiptItem(name, amountAsDecimal(amount, currency).toString()),
        participants,
      }))
    }
    return (
      receiptInfo?.items.map(({ name, amount }) =>
        newReceiptItem(name, amount?.toString()),
      ) ?? []
    )
  })
  const [receiptTotal, setReceiptTotal] = useState(() => {
    if (expense && currency)
      return amountAsDecimal(expense.amount, currency).toString()
    if (job?.draft && currency)
      return amountAsDecimal(
        job.draft.items.reduce((sum, item) => sum + item.amount, 0),
        currency,
      ).toString()
    return receiptInfo?.amount?.toString() ?? ''
  })
  const [showUnassigned, setShowUnassigned] = useState(false)
  const [rescanChoice, setRescanChoice] = useState<boolean | null>(null)
  const retry = trpc.groups.receipts.retry.useMutation({
    onSuccess: () => {
      if (job)
        utils.groups.receipts.list.setData({ groupId }, (jobs) =>
          jobs?.map((row) =>
            row.id === job.id ? { ...row, status: 'QUEUED' } : row,
          ),
        )
      onClose()
      if (job)
        void utils.groups.receipts.get.invalidate({ groupId, id: job.id })
      void utils.groups.receipts.list.invalidate({ groupId })
      toast({ title: t('Queue.added') })
    },
    onError: () =>
      toast({ title: t('Queue.enqueueError'), variant: 'destructive' }),
  })
  const saveDraft = trpc.groups.receipts.saveDraft.useMutation()
  const saveSaved = trpc.groups.expenses.updateReceipt.useMutation()
  const pending = retry.isPending || saveDraft.isPending || saveSaved.isPending
  const scan = (useOcr: boolean) => {
    if (job) retry.mutate({ id: job.id, groupId, useOcr })
  }

  if (!group || !currency) return null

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

  const applyDiscount = (discountId: string, productId: string) => {
    setItems((previous) => {
      const discount = previous.find(({ id }) => id === discountId)
      const product = previous.find(({ id }) => id === productId)
      if (!discount || !product) return previous

      const net = priceAfterDiscount(
        readPrice(product.price, currency),
        readPrice(discount.price, currency),
      )
      if (net === null) return previous

      return previous
        .filter(({ id }) => id !== discountId)
        .map((item) =>
          item.id === productId
            ? { ...item, price: amountAsDecimal(net, currency).toString() }
            : item,
        )
    })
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

  const requestRescan = (useOcr: boolean) => {
    if (draftEdited) setRescanChoice(useOcr)
    else scan(useOcr)
  }

  const receiptInfoCategory =
    (receiptInfo?.categoryId &&
      categories?.find((c) => String(c.id) === receiptInfo.categoryId)) ||
    null

  return (
    <div className="space-y-4 text-sm">
      <div className="grid items-start gap-4 sm:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
        <section className="min-w-0 space-y-3 sm:sticky sm:top-0 sm:rounded-lg sm:border sm:bg-background sm:p-3">
          {job?.status === 'FAILED' && (
            <p role="status" className="text-destructive">
              {t('ScanError.description')}
            </p>
          )}
          <div className="grid gap-x-4 gap-y-2 grid-cols-2">
            <div className="col-span-2">
              <strong>{t('Dialog.titleLabel')}</strong>
              <div>{receiptInfo?.title ?? <Unknown />}</div>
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
                disabled={pending}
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
                  <Unknown />
                )}
              </div>
            </div>
          </div>
          {document && (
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
          )}
          {pending && (
            <p role="status" className="text-sm text-muted-foreground">
              {t('Queue.adding')}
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
                  onClick={() => scan(rescanChoice)}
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
          {job && !pending && rescanChoice === null && (
            <div className="flex flex-wrap gap-2">
              {job?.status === 'FAILED' && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => requestRescan(job.useOcr)}
                >
                  {t('Items.retryScan')}
                </Button>
              )}
              {enableReceiptOcr && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => requestRescan(!job.useOcr)}
                >
                  {t(job.useOcr ? 'Items.scanWithoutOcr' : 'Items.scanWithOcr')}
                </Button>
              )}
            </div>
          )}
        </section>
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
          {pricedItems.map((item, index) => {
            if (showUnassigned && item.participants.length) return null
            const allSelected =
              item.participants.length === participantIds.length
            const products =
              item.amount !== null && item.amount < 0
                ? pricedItems.flatMap((product, productIndex) => {
                    const net = priceAfterDiscount(product.amount, item.amount)
                    return net === null || !product.name.trim()
                      ? []
                      : [
                          {
                            id: product.id,
                            name: product.name,
                            number: productIndex + 1,
                            net,
                          },
                        ]
                  })
                : []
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
                      aria-invalid={item.amount === null}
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
                {products.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" size="sm" variant="outline">
                        {t('Items.applyDiscount')}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="start"
                      className="max-h-(--radix-dropdown-menu-content-available-height) w-72 max-w-[calc(100vw-2rem)] overflow-y-auto"
                    >
                      {products.map(({ id, name, number, net }) => (
                        <DropdownMenuItem
                          key={id}
                          className="min-h-10 justify-between gap-2"
                          onSelect={() => applyDiscount(item.id, id)}
                        >
                          <span className="min-w-0 wrap-anywhere">
                            {name}
                            <span className="block text-xs text-muted-foreground">
                              {t('Items.product', { number })}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {formatCurrency(currency, net, locale)}
                          </span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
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
                <p className="text-muted-foreground">{t('Items.incomplete')}</p>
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
      </div>
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t bg-background py-3">
        <div aria-live="polite">
          {items.length > 0 && validPrices && (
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
            (expense !== null && items.length === 0) ||
            (items.length > 0
              ? invalidSplit
              : receiptTotal.trim() !== '' && invalidTotal)
          }
          onClick={async () => {
            const savedItems: SavedReceiptItems = pricedItems.flatMap(
              ({ name, participants, amount }) =>
                amount === null
                  ? []
                  : [{ name: name.trim(), participants, amount }],
            )
            try {
              if (expense) {
                await saveSaved.mutateAsync({
                  groupId,
                  expenseId: expense.id,
                  items: savedItems,
                  version: expense.receipt.version,
                })
                onClose()
                void utils.groups.expenses.get.invalidate({
                  groupId,
                  expenseId: expense.id,
                })
                void utils.groups.expenses.list.invalidate({ groupId })
                void utils.groups.stats.invalidate()
                toast({ title: t('Saved.updated') })
                return
              }
              if (!job || !document) return
              const params = new URLSearchParams({
                receiptScanId: job.id,
                imageUrl: document.url,
                imageWidth: String(document.width),
                imageHeight: String(document.height),
              })
              if (savedItems.length) {
                const draftId = await saveDraft.mutateAsync({
                  groupId,
                  id: job.id,
                  items: savedItems,
                })
                params.set('receiptDraftId', draftId)
                utils.groups.receipts.get.setData(
                  { groupId, id: job.id },
                  (previous) =>
                    previous
                      ? {
                          ...previous,
                          draft: { id: draftId, items: savedItems },
                        }
                      : previous,
                )
              }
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
              sendEvent(
                { event: 'expense: create from receipt', props: {} },
                `/groups/${groupId}/expenses`,
              )
              router.push(`/groups/${group.id}/expenses/create?${params}`)
            } catch {
              toast({ title: t('Saved.saveError'), variant: 'destructive' })
            }
          }}
        >
          {t(expense ? 'Saved.save' : 'Dialog.continue')}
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
  open,
  onOpenChange,
  trigger,
  title,
  description,
  children,
}: ReceiptDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
  open,
  onOpenChange,
  trigger,
  title,
  description,
  children,
}: ReceiptDialogProps) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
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
