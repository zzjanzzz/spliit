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
  DrawerClose,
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
import type { Locale } from '@/i18n/request'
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
  MAX_RECEIPT_WEIGHT,
  priceAfterDiscount,
  splitReceiptItems,
} from '@/lib/receipt-split'
import { uploadExpenseDocument } from '@/lib/upload-expense-document'
import {
  amountAsDecimal,
  amountAsMinorUnits,
  cn,
  formatCurrency,
  formatDate,
  getCurrencyFromGroup,
} from '@/lib/utils'
import { trpc } from '@/trpc/client'
import type { AppRouter } from '@/trpc/routers/_app'
import type { inferRouterOutputs } from '@trpc/server'
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileQuestion,
  Loader2,
  Plus,
  Receipt,
  Trash2,
  X,
} from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Image from 'next/image'
import { useRouter, useSearchParams } from 'next/navigation'
import { PropsWithChildren, ReactNode, useId, useRef, useState } from 'react'
import { useCurrentGroup } from '../current-group-context'
import {
  ReceiptItemTranslation,
  ReceiptTranslationControls,
  ReceiptTranslationLanguageSelect,
  useReceiptTranslation,
} from './receipt-translation'

type ReceiptDocument = Awaited<ReturnType<typeof uploadExpenseDocument>>
type ReceiptJob = inferRouterOutputs<AppRouter>['groups']['receipts']['get']
type SavedReceipt = NonNullable<
  inferRouterOutputs<AppRouter>['groups']['expenses']['get']['receipt']
>
type SavedExpenseReview = {
  id: string
  title: string
  amount: number
  photo?: ReceiptDocument & { ocrText: string | null }
  receipt: SavedReceipt
  enableTranslation: boolean
}

type ReviewSource = { job: ReceiptJob } | { expense: SavedExpenseReview }

type ReceiptItem = {
  id: string
  name: string
  price: string
  participants: string[]
  weightInputs: Record<string, string>
  fixedAllocation?: { amount: number; shares: Record<string, number> }
}

function newReceiptItem(name = '', price = ''): ReceiptItem {
  return { id: randomId(), name, price, participants: [], weightInputs: {} }
}

function setItemParticipants(item: ReceiptItem, participants: string[]) {
  const weightInputs = Object.fromEntries(
    Object.entries(item.weightInputs).filter(
      ([id]) => participants.length > 1 && participants.includes(id),
    ),
  )
  return { ...item, participants, weightInputs, fixedAllocation: undefined }
}

function readReceiptWeight(input: string) {
  const weight = Number(input)
  return /^\d+$/.test(input) && weight >= 1 && weight <= MAX_RECEIPT_WEIGHT
    ? weight
    : null
}

function readItemWeights(inputs: ReceiptItem['weightInputs']) {
  const weights: [string, number][] = []
  for (const [id, input] of Object.entries(inputs)) {
    const weight = readReceiptWeight(input)
    if (weight === null) return null
    if (weight !== 1) weights.push([id, weight])
  }
  return Object.fromEntries(weights)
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
          type="button"
          variant="outline"
          title={t('Dialog.triggerTitle')}
          className="h-auto min-h-11 min-w-0 flex-1 gap-1.5 px-2 text-center whitespace-normal wrap-anywhere sm:min-h-10 sm:flex-none sm:px-4"
        >
          <Receipt className="size-4 shrink-0" aria-hidden />
          {t('Dialog.scanReceipt')}
        </Button>
      }
      title={t('Queue.uploadTitle')}
      description={t('Queue.uploadDescription')}
    >
      <div className="min-h-0 overflow-y-auto px-4 pb-4 sm:px-6 sm:pb-6">
        <ReceiptUpload onQueued={() => setOpen(false)} />
      </div>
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
  const [autoTranslate, setAutoTranslate] = useState(false)
  const [translationLocale, setTranslationLocale] = useState<Locale>('de-DE')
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
        translationLocale: autoTranslate ? translationLocale : undefined,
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

  const translationOptions = (
    <div className="space-y-2">
      <label className="flex w-fit items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={autoTranslate}
          onChange={(event) => setAutoTranslate(event.currentTarget.checked)}
          disabled={pending}
        />
        {t('Translation.automatic')}
      </label>
      {autoTranslate && (
        <ReceiptTranslationLanguageSelect
          language={translationLocale}
          onChange={setTranslationLocale}
          disabled={pending}
        />
      )}
    </div>
  )

  if (editFile) {
    return (
      <div className="space-y-4">
        {translationOptions}
        <DocumentImageEditor
          file={editFile}
          confirmLabel={t('Queue.add')}
          onCancel={() => {
            setEditFile(null)
            requestAnimationFrame(() => selectImageButton.current?.focus())
          }}
          onConfirm={(file) => void queuePhoto(file)}
        />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {translationOptions}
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
    </div>
  )
}

export function ReceiptScanQueue() {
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
          ({ status, translationStatus, cancelling }) =>
            status === 'QUEUED' ||
            status === 'RUNNING' ||
            cancelling ||
            translationStatus !== null,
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
  const cancel = trpc.groups.receipts.cancelScan.useMutation({
    onSettled: async (_data, error, { id }) => {
      await Promise.all([
        utils.groups.receipts.list.invalidate({ groupId }),
        utils.groups.receipts.get.invalidate({ groupId, id }),
      ])
      if (error)
        toast({ title: t('Queue.cancelError'), variant: 'destructive' })
    },
  })

  if (!queue.data?.length && !queue.isError) return null

  return (
    <section
      className="mx-4 space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-3 sm:mx-6 sm:p-4 dark:border-border dark:bg-muted/50"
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
          const canCancel = job.status === 'QUEUED' || job.status === 'RUNNING'
          const reviewable = !canCancel && !job.cancelling
          return (
            <li
              key={job.id}
              className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 py-2 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
            >
              <Image
                src={`${documentUploadPath(groupId)}/${job.id}`}
                width={job.width}
                height={job.height}
                loading="lazy"
                className="size-10 self-start rounded-lg bg-card object-contain"
                alt=""
              />
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium wrap-anywhere">
                  {job.title ?? t('Queue.receipt')}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
                  <span>
                    {formatDate(job.createdAt, locale, {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                  <Badge
                    role="status"
                    variant={
                      job.status === 'FAILED' ? 'destructive' : 'secondary'
                    }
                  >
                    {job.cancelling
                      ? t('Queue.cancelling')
                      : job.translationStatus === 'RUNNING'
                        ? t('Translation.loading')
                        : t(`Queue.status.${job.status}`)}
                  </Badge>
                  {job.translationStatus === 'QUEUED' && (
                    <Badge role="status" variant="secondary">
                      {t('Translation.queued')}
                    </Badge>
                  )}
                </div>
              </div>
              <div className="col-start-2 flex min-w-0 flex-wrap items-center gap-2 sm:col-start-3 sm:row-start-1 sm:justify-end">
                {reviewable && (
                  <ReviewReceiptButton
                    id={job.id}
                    startOpen={reopen === job.id}
                  />
                )}
                {canCancel && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={cancel.isPending}
                    onClick={() =>
                      cancel.mutate({
                        groupId,
                        id: job.id,
                        queuedAt: job.queuedAt,
                      })
                    }
                  >
                    {job.translationStatus === 'RUNNING'
                      ? t('Translation.cancel')
                      : t('Queue.cancel')}
                  </Button>
                )}
                {job.status !== 'RUNNING' && !job.cancelling && (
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
              </div>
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
}: {
  id: string
  startOpen: boolean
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
        state.data?.status === 'QUEUED' ||
        state.data?.status === 'RUNNING' ||
        state.data?.cancelling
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
      job.data.status !== 'QUEUED' &&
      job.data.status !== 'RUNNING' &&
      !job.data.cancelling ? (
        <ReceiptDialogContent
          source={{ job: job.data }}
          onClose={() => setOpen(false)}
        />
      ) : (
        <p role="status" className="px-4 pb-4 sm:px-6 sm:pb-6">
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
        onClose={() => setOpen(false)}
      />
    </ReceiptDialog>
  )
}

function ReceiptDialogContent({
  source,
  onClose,
}: {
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
  const ocrText = job?.ocrText ?? expense?.photo?.ocrText
  const document = job
    ? {
        width: job.width,
        height: job.height,
        url: `${documentUploadPath(groupId)}/${job.id}`,
      }
    : expense?.photo
  const currency = group ? getCurrencyFromGroup(group) : null
  const [items, setItems] = useState<ReceiptItem[]>(() => {
    const savedItems =
      expense?.receipt.items ??
      (job?.draft?.wholeReceiptParticipants ? undefined : job?.draft?.items)
    if (savedItems && currency) {
      return savedItems.map(
        ({ name, amount, participants, weights, fixedShares }) => ({
          ...newReceiptItem(name, amountAsDecimal(amount, currency).toString()),
          participants,
          fixedAllocation: fixedShares
            ? { amount, shares: fixedShares }
            : undefined,
          weightInputs: Object.fromEntries(
            Object.entries(weights ?? {}).map(([id, weight]) => [
              id,
              String(weight),
            ]),
          ),
        }),
      )
    }
    return (
      receiptInfo?.items.map(({ name, amount }) =>
        newReceiptItem(name, amount?.toString()),
      ) ?? []
    )
  })
  const translation = useReceiptTranslation(
    job
      ? { groupId, source: { type: 'scan', id: job.id } }
      : expense?.enableTranslation
        ? { groupId, source: { type: 'expense', id: expense.id } }
        : undefined,
    items.map(({ name }) => name),
    job?.translationLocale
      ? { language: job.translationLocale, items: receiptInfo?.translations }
      : undefined,
  )
  const [receiptTotal, setReceiptTotal] = useState(() => {
    if (expense && currency)
      return amountAsDecimal(expense.amount, currency).toString()
    if (job?.draft && currency) {
      const amount =
        job.draft.amount === undefined
          ? job.draft.items.reduce((sum, item) => sum + item.amount, 0)
          : job.draft.amount
      return amount === null ? '' : amountAsDecimal(amount, currency).toString()
    }
    return receiptInfo?.amount?.toString() ?? ''
  })
  const [splitEntireReceipt, setSplitEntireReceipt] = useState(
    Boolean(job?.draft?.wholeReceiptParticipants),
  )
  const [wholeReceiptParticipants, setWholeReceiptParticipants] = useState(
    job?.draft?.wholeReceiptParticipants ?? [],
  )
  const [showUnassigned, setShowUnassigned] = useState(false)
  const [showReceiptDetails, setShowReceiptDetails] = useState(false)
  const receiptDetailsId = useId()
  const [expandedAssignments, setExpandedAssignments] = useState<string[]>([])
  const [confirmRescan, setConfirmRescan] = useState(false)
  const [preserveImageDetail, setPreserveImageDetail] = useState(
    job?.preserveImageDetail ?? false,
  )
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
  const scan = () => {
    if (job) retry.mutate({ id: job.id, groupId, preserveImageDetail })
  }

  if (!group || !currency) return null

  const pricedItems = items.map((item) => {
    const amount = readPrice(item.price, currency)
    return {
      ...item,
      amount,
      weights: readItemWeights(item.weightInputs),
      fixedShares:
        item.fixedAllocation?.amount === amount
          ? item.fixedAllocation.shares
          : undefined,
    }
  })
  const validPrices = pricedItems.every(({ amount }) => amount !== null)
  const itemTotal = pricedItems.reduce(
    (sum, { amount }) => sum + (amount ?? 0),
    0,
  )
  const enteredTotal = readPrice(receiptTotal, currency)
  const total = enteredTotal ?? itemTotal
  const totals = splitReceiptItems(
    pricedItems.flatMap(({ participants, amount, weights, fixedShares }) =>
      weights === null
        ? []
        : [{ participants, amount: amount ?? 0, weights, fixedShares }],
    ),
  )
  const invalidTotal =
    (receiptTotal.trim() !== '' && enteredTotal === null) ||
    total <= 0 ||
    total > MAX_RECEIPT_MINOR_UNITS
  const totalMismatch = enteredTotal !== null && enteredTotal !== itemTotal
  const incompleteItems =
    !validPrices ||
    items.some(({ name, participants }) => !name.trim() || !participants.length)
  const negativeShare = Array.from(totals.values()).some((amount) => amount < 0)
  const invalidWeights = pricedItems.some(({ weights }) => weights === null)
  const invalidSplit =
    invalidTotal ||
    totalMismatch ||
    incompleteItems ||
    negativeShare ||
    invalidWeights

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
  const selectedParticipants = participantIds.filter((id) =>
    wholeReceiptParticipants.includes(id),
  )
  const pendingAssignments = items.filter(
    ({ participants }) => !participants.length,
  ).length
  const assignedCount = items.length - pendingAssignments
  const participantsWithTotals = group.participants.filter(({ id }) =>
    Boolean(totals.get(id)),
  )
  const draftEdited =
    wholeReceiptParticipants.length > 0 ||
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

  const requestRescan = () => {
    if (draftEdited) setConfirmRescan(true)
    else scan()
  }

  const receiptInfoCategory =
    (receiptInfo?.categoryId &&
      categories?.find((c) => String(c.id) === receiptInfo.categoryId)) ||
    null

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col text-sm">
      {job && (
        <div
          role="group"
          aria-label={t('WholeReceipt.splitMode')}
          className="grid shrink-0 grid-cols-2 gap-2 border-b px-4 py-2 sm:flex sm:flex-wrap sm:px-6"
        >
          <Button
            type="button"
            size="sm"
            className="h-auto min-h-11 min-w-0 px-2 py-1.5 text-center whitespace-normal wrap-anywhere sm:min-h-9 sm:px-3"
            variant={splitEntireReceipt ? 'outline' : 'default'}
            aria-pressed={!splitEntireReceipt}
            disabled={pending}
            onClick={() => setSplitEntireReceipt(false)}
          >
            {t('WholeReceipt.byItem')}
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-auto min-h-11 min-w-0 px-2 py-1.5 text-center whitespace-normal wrap-anywhere sm:min-h-9 sm:px-3"
            variant={splitEntireReceipt ? 'default' : 'outline'}
            aria-pressed={splitEntireReceipt}
            disabled={pending}
            onClick={() => setSplitEntireReceipt(true)}
          >
            {t('WholeReceipt.byTotal')}
          </Button>
        </div>
      )}
      <div className="grid min-h-0 flex-1 content-start items-start gap-4 overflow-y-auto overscroll-contain bg-background px-4 py-4 sm:px-6 md:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
        <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-3 sm:p-4 md:sticky md:top-0 md:max-h-[calc(100dvh-14rem)] md:overflow-y-auto">
          {job?.status === 'FAILED' && (
            <p role="status" className="text-destructive">
              {t('ScanError.description')}
            </p>
          )}
          {job?.status === 'CANCELLED' && (
            <p role="status" className="text-muted-foreground">
              {t('Queue.cancelledHint')}
            </p>
          )}
          <label className="block space-y-1">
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
          {receiptInfo?.currencyCode &&
            currency.code &&
            receiptInfo.currencyCode !== currency.code && (
              <p role="status" className="text-destructive">
                {t('Items.currencyMismatch', {
                  receiptCurrency: receiptInfo.currencyCode,
                  groupCurrency: currency.code,
                })}
              </p>
            )}
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full justify-between px-2 md:hidden"
            aria-expanded={showReceiptDetails}
            aria-controls={receiptDetailsId}
            onClick={() => setShowReceiptDetails((visible) => !visible)}
          >
            {t('Dialog.receiptDetails')}
            <ChevronDown
              aria-hidden
              className={cn(
                'size-4 shrink-0',
                showReceiptDetails && 'rotate-180',
              )}
            />
          </Button>
          <div
            id={receiptDetailsId}
            className={cn(
              'space-y-3 md:block',
              !showReceiptDetails && 'hidden',
            )}
          >
            <div className="grid grid-cols-2 gap-2">
              <div className="min-w-0 wrap-anywhere">
                <strong>{t('Dialog.titleLabel')}</strong>
                <div>{receiptInfo?.title ?? expense?.title ?? <Unknown />}</div>
              </div>
              <div className="min-w-0 wrap-anywhere">
                <strong>{t('Dialog.categoryLabel')}</strong>
                <div>
                  {receiptInfo ? (
                    receiptInfoCategory ? (
                      <div className="flex flex-wrap items-center gap-x-1 wrap-anywhere">
                        <CategoryIcon
                          category={receiptInfoCategory}
                          className="size-4 shrink-0"
                        />
                        <span>{receiptInfoCategory.grouping}</span>
                        <ChevronRight className="size-3 shrink-0" />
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
              <div className="min-w-0 wrap-anywhere">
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
              <details className="rounded-lg border bg-background/70 p-2.5">
                <summary className="cursor-pointer py-2 font-medium sm:py-0">
                  {t('Dialog.viewImage')}
                </summary>
                <Image
                  src={document.url}
                  width={document.width}
                  height={document.height}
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
            {ocrText && <ReceiptOcrPreview text={ocrText} />}
            {pending && (
              <p role="status" className="text-sm text-muted-foreground">
                {t('Queue.adding')}
              </p>
            )}
            {job && !pending && (
              <label className="flex w-fit items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  checked={preserveImageDetail}
                  onChange={(event) =>
                    setPreserveImageDetail(event.currentTarget.checked)
                  }
                />
                {t('Items.preserveImageDetail')}
              </label>
            )}
            {!pending && confirmRescan && (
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
                    onClick={scan}
                  >
                    {t('Items.replaceAndScan')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmRescan(false)}
                  >
                    {t('Items.keepEdits')}
                  </Button>
                </div>
              </div>
            )}
            {job && !pending && !confirmRescan && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={requestRescan}
              >
                {t('Items.retryScan')}
              </Button>
            )}
          </div>
        </section>
        {splitEntireReceipt && (
          <fieldset
            disabled={pending}
            className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4"
          >
            <legend className="px-1 text-base font-semibold tracking-tight">
              {t('WholeReceipt.participants')}
            </legend>
            <p className="text-muted-foreground">
              {t('WholeReceipt.description')}
            </p>
            <div className="flex flex-wrap gap-2">
              {group.participants.map(({ id, name }) => {
                const selected = selectedParticipants.includes(id)
                return (
                  <Button
                    key={id}
                    type="button"
                    size="sm"
                    variant={selected ? 'default' : 'outline'}
                    aria-pressed={selected}
                    className="h-auto min-h-11 max-w-full justify-start gap-1.5 rounded-full whitespace-normal wrap-anywhere sm:min-h-10"
                    onClick={() =>
                      setWholeReceiptParticipants((previous) =>
                        previous.includes(id)
                          ? previous.filter((participant) => participant !== id)
                          : [...previous, id],
                      )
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
          </fieldset>
        )}
        <fieldset
          hidden={splitEntireReceipt}
          disabled={pending || splitEntireReceipt}
          className="min-w-0 space-y-3"
        >
          <legend className="mb-1 text-base font-semibold tracking-tight">
            {t('Items.title')}
          </legend>
          <p className="text-muted-foreground">
            {t('Items.description', {
              currency: currency.code || currency.symbol,
            })}
          </p>
          <ReceiptTranslationControls translation={translation} />
          {items.length > 0 && (
            <div className="space-y-2.5 rounded-xl border border-primary/20 bg-primary/5 p-3 sm:p-4 dark:border-border dark:bg-muted/50">
              <p className="font-medium tabular-nums" aria-live="polite">
                {t('Items.assignmentProgress', {
                  assigned: assignedCount,
                  total: items.length,
                })}
              </p>
              <progress
                aria-hidden="true"
                value={assignedCount}
                max={items.length}
                className="block h-1.5 w-full appearance-none overflow-hidden rounded-full bg-primary/10 [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-primary/10 [&::-webkit-progress-value]:bg-primary"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-pressed={showUnassigned}
                  className="h-auto min-h-11 max-w-full py-1.5 whitespace-normal sm:min-h-9 aria-pressed:border-primary aria-pressed:bg-primary/10"
                  onClick={() => setShowUnassigned(!showUnassigned)}
                >
                  {t('Items.onlyUnassigned')}
                </Button>
                {pendingAssignments > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-auto min-h-11 max-w-full py-1.5 whitespace-normal sm:min-h-9"
                    onClick={() =>
                      setItems((previous) =>
                        previous.map((item) =>
                          item.participants.length
                            ? item
                            : setItemParticipants(item, participantIds),
                        ),
                      )
                    }
                  >
                    {t('Items.shareUnassigned', {
                      count: pendingAssignments,
                    })}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-auto min-h-11 max-w-full py-1.5 whitespace-normal sm:min-h-9"
                  disabled={assignedCount === 0}
                  onClick={() =>
                    setItems((previous) =>
                      previous.map((item) =>
                        item.participants.length
                          ? setItemParticipants(item, [])
                          : item,
                      ),
                    )
                  }
                >
                  {t('Items.clearAllAssignments')}
                </Button>
              </div>
            </div>
          )}
          {showUnassigned && !pendingAssignments && (
            <p className="text-muted-foreground">{t('Items.allAssigned')}</p>
          )}
          {pricedItems.map((item, index) => {
            if (showUnassigned && item.participants.length) return null
            const assignmentsExpanded = expandedAssignments.includes(item.id)
            const assignmentsId = `${receiptDetailsId}-${item.id}`
            const assignmentCount = t('Items.assignmentCount', {
              count: item.participants.length,
            })
            const allSelected =
              item.participants.length === participantIds.length
            const itemShares =
              item.participants.length > 1 &&
              item.amount !== null &&
              item.weights !== null
                ? splitReceiptItems([
                    { ...item, amount: item.amount, weights: item.weights },
                  ])
                : null
            const customWeights =
              !!item.fixedShares ||
              item.weights === null ||
              Object.keys(item.weights).length > 0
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
              <div
                key={item.id}
                className="space-y-3 rounded-xl border bg-card p-3 sm:p-4"
              >
                <div className="grid grid-cols-[minmax(0,1fr)_4.25rem_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_auto]">
                  <label className="min-w-0 space-y-1 text-xs font-medium text-muted-foreground">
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
                  <label className="min-w-0 space-y-1 text-xs font-medium text-muted-foreground">
                    {t('Items.price')}
                    <Input
                      inputMode="decimal"
                      aria-invalid={item.amount === null}
                      className="px-2 text-foreground tabular-nums aria-invalid:border-destructive sm:px-3"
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
                <ReceiptItemTranslation
                  original={item.name}
                  item={translation.get(item.name)}
                  language={translation.language}
                />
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
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-auto min-h-11 min-w-0 flex-1 justify-between gap-1 px-2 text-start whitespace-normal wrap-anywhere sm:hidden"
                      aria-expanded={assignmentsExpanded}
                      aria-controls={assignmentsId}
                      onClick={() =>
                        setExpandedAssignments((previous) =>
                          previous.includes(item.id)
                            ? previous.filter((id) => id !== item.id)
                            : [...previous, item.id],
                        )
                      }
                    >
                      {item.participants.length
                        ? assignmentCount
                        : t('Items.chooseParticipants')}
                      <ChevronDown
                        aria-hidden
                        className={cn(
                          'size-4 shrink-0',
                          assignmentsExpanded && 'rotate-180',
                        )}
                      />
                    </Button>
                    <span
                      className={cn(
                        'hidden text-sm font-medium sm:inline',
                        item.participants.length
                          ? 'text-primary'
                          : 'text-muted-foreground',
                      )}
                    >
                      {assignmentCount}
                    </span>
                    {participantIds.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-auto min-h-11 max-w-full whitespace-normal sm:min-h-9"
                        onClick={() =>
                          updateItem(item.id, (line) =>
                            setItemParticipants(
                              line,
                              allSelected ? [] : participantIds,
                            ),
                          )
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
                  <div
                    id={assignmentsId}
                    className={cn(
                      'space-y-2 sm:block',
                      !assignmentsExpanded && 'hidden',
                    )}
                  >
                    <div className="flex flex-wrap gap-2 p-0.5 sm:max-h-36 sm:overflow-auto">
                      {group.participants.map(({ id, name }) => {
                        const selected = item.participants.includes(id)
                        return (
                          <Button
                            key={id}
                            type="button"
                            size="sm"
                            variant={selected ? 'default' : 'outline'}
                            aria-pressed={selected}
                            className="h-auto min-h-11 max-w-full sm:min-h-10 justify-start gap-1.5 rounded-full whitespace-normal wrap-anywhere"
                            onClick={() =>
                              updateItem(item.id, (line) =>
                                setItemParticipants(
                                  line,
                                  line.participants.includes(id)
                                    ? line.participants.filter(
                                        (participant) => participant !== id,
                                      )
                                    : [...line.participants, id],
                                ),
                              )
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
                    {item.participants.length > 1 && (
                      <details className="rounded-md border p-2">
                        <summary className="cursor-pointer font-medium">
                          {t(
                            item.fixedShares
                              ? 'Items.fixedAllocation'
                              : customWeights
                                ? 'Items.customShares'
                                : 'Items.adjustShares',
                          )}
                        </summary>
                        <div className="mt-2 space-y-2">
                          <p className="text-xs text-muted-foreground">
                            {t(
                              item.fixedShares
                                ? 'Items.fixedAllocationHint'
                                : 'Items.sharesHint',
                            )}
                          </p>
                          {group.participants
                            .filter(({ id }) => item.participants.includes(id))
                            .map(({ id, name }) => {
                              const input = item.weightInputs[id] ?? '1'
                              const amount = itemShares?.get(id)
                              return (
                                <label
                                  key={id}
                                  className="grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-x-2 gap-y-1"
                                >
                                  <span className="min-w-0 wrap-anywhere">
                                    {name}
                                    {amount !== undefined && (
                                      <span className="block text-xs text-muted-foreground tabular-nums">
                                        {formatCurrency(
                                          currency,
                                          amount,
                                          locale,
                                        )}
                                      </span>
                                    )}
                                  </span>
                                  <Input
                                    inputMode="numeric"
                                    aria-label={t('Items.sharesFor', { name })}
                                    aria-invalid={
                                      readReceiptWeight(input) === null
                                    }
                                    className="text-center tabular-nums aria-invalid:border-destructive"
                                    value={input}
                                    onChange={(event) => {
                                      const value = event.target.value
                                      updateItem(item.id, (line) => ({
                                        ...line,
                                        fixedAllocation: undefined,
                                        weightInputs: {
                                          ...line.weightInputs,
                                          [id]: value,
                                        },
                                      }))
                                    }}
                                  />
                                </label>
                              )
                            })}
                          {item.weights === null && (
                            <p role="status" className="text-destructive">
                              {t('Items.invalidShares', {
                                max: MAX_RECEIPT_WEIGHT,
                              })}
                            </p>
                          )}
                          {customWeights && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                updateItem(item.id, (line) => ({
                                  ...line,
                                  fixedAllocation: undefined,
                                  weightInputs: {},
                                }))
                              }
                            >
                              {t('Items.splitEvenly')}
                            </Button>
                          )}
                        </div>
                      </details>
                    )}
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
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-t bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
        <div className="min-w-28 flex-1 wrap-anywhere" aria-live="polite">
          {splitEntireReceipt
            ? enteredTotal !== null &&
              !invalidTotal && (
                <p className="font-semibold tabular-nums">
                  {t('WholeReceipt.total', {
                    amount: formatCurrency(currency, enteredTotal, locale),
                  })}
                </p>
              )
            : items.length > 0 &&
              validPrices && (
                <>
                  <p className="font-semibold tabular-nums">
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
          className="h-auto min-h-11 max-w-full shrink-0 whitespace-normal sm:min-h-10"
          disabled={
            pending ||
            (expense !== null && items.length === 0) ||
            (splitEntireReceipt
              ? invalidTotal ||
                enteredTotal === null ||
                selectedParticipants.length === 0
              : items.length > 0
                ? invalidSplit
                : receiptTotal.trim() !== '' && invalidTotal)
          }
          onClick={async () => {
            const savedItems: SavedReceiptItems = splitEntireReceipt
              ? []
              : pricedItems.flatMap(
                  ({ name, participants, amount, weights, fixedShares }) =>
                    amount === null || weights === null
                      ? []
                      : [
                          {
                            name: name.trim(),
                            participants,
                            amount,
                            ...(Object.keys(weights).length > 0 && { weights }),
                            ...(fixedShares && { fixedShares }),
                          },
                        ],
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
                void utils.groups.activities.invalidate()
                void utils.groups.stats.invalidate()
                toast({ title: t('Saved.updated') })
                return
              }
              if (!job) return
              const amount = savedItems.length ? total : enteredTotal
              const draft = {
                items: savedItems,
                amount,
                wholeReceiptParticipants: splitEntireReceipt
                  ? selectedParticipants
                  : undefined,
              }
              const draftId = await saveDraft.mutateAsync({
                groupId,
                id: job.id,
                ...draft,
              })
              utils.groups.receipts.get.setData(
                { groupId, id: job.id },
                (previous) =>
                  previous
                    ? {
                        ...previous,
                        draft: { id: draftId, ...draft },
                      }
                    : previous,
              )
              const params = new URLSearchParams({
                receiptScanId: job.id,
                receiptDraftId: draftId,
              })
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

export function ReceiptOcrPreview({ text }: { text: string }) {
  const t = useTranslations('CreateFromReceipt.Dialog')
  return (
    <details className="min-w-0 rounded-lg border bg-background/70 p-2.5">
      <summary className="cursor-pointer py-2 font-medium sm:py-0">
        {t('viewOcr')}
      </summary>
      <pre
        role="region"
        aria-label={t('ocrText')}
        tabIndex={0}
        className="mt-2 max-h-64 overflow-auto overscroll-contain rounded bg-muted/40 p-2 text-xs whitespace-pre-wrap wrap-anywhere"
      >
        {text}
      </pre>
    </details>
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
      <DialogContent className="flex max-h-[94dvh] w-[calc(100%_-_2rem)] flex-col gap-0 overflow-hidden rounded-2xl bg-card p-0 sm:max-w-5xl">
        <DialogHeader className="shrink-0 border-b px-6 pt-5 pb-4 pe-12">
          <DialogTitle className="flex items-center gap-2 text-xl">
            {title}
          </DialogTitle>
          <DialogDescription className="text-start">
            {description}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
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
  const t = useTranslations('CreateFromReceipt.Dialog')
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerTrigger asChild>{trigger}</DrawerTrigger>
      <DrawerContent className="max-h-[93dvh] overflow-hidden rounded-t-2xl bg-card">
        <DrawerHeader className="relative shrink-0 border-b pe-14 text-start">
          <DrawerTitle className="flex items-center gap-2 text-xl">
            {title}
          </DrawerTitle>
          <DrawerDescription className="text-start">
            {description}
          </DrawerDescription>
          <DrawerClose asChild>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="absolute end-2 top-2"
              aria-label={t('close')}
            >
              <X className="size-4" aria-hidden />
            </Button>
          </DrawerClose>
        </DrawerHeader>
        <div data-vaul-no-drag className="flex min-h-0 flex-1 flex-col">
          {children}
        </div>
      </DrawerContent>
    </Drawer>
  )
}
