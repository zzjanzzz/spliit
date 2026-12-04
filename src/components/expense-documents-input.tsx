import { DocumentImageEditor } from '@/components/document-image-editor'
import { Button } from '@/components/ui/button'
import {
  Carousel,
  CarouselApi,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from '@/components/ui/carousel'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { ToastAction } from '@/components/ui/toast'
import { useToast } from '@/components/ui/use-toast'
import { legacyDocumentUrl, parseDocumentUrl } from '@/lib/expense-document-url'
import { randomId } from '@/lib/random'
import { ExpenseFormValues } from '@/lib/schemas'
import { uploadExpenseDocument } from '@/lib/upload-expense-document'
import { FileImage, Loader2, Plus, Trash, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Image from 'next/image'
import { useRef, useState } from 'react'

type Documents = ExpenseFormValues['documents']

type Props = {
  groupId: string
  documents: Documents
  updateDocuments: (update: (documents: Documents) => Documents) => void
  /** Called once per document successfully uploaded. */
  onDocumentAttached?: () => void
}

export function ExpenseDocumentsInput({
  groupId,
  documents,
  updateDocuments,
  onDocumentAttached,
}: Props) {
  const t = useTranslations('ExpenseDocumentsInput')
  const [pending, setPending] = useState(false)
  const [editFile, setEditFile] = useState<File | null>(null)
  const editor = useTranslations('DocumentImageEditor')
  const addButton = useRef<HTMLButtonElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const { toast } = useToast()

  const upload = async (file: File) => {
    try {
      setPending(true)
      const document = await uploadExpenseDocument(groupId, file)
      updateDocuments((current) => [
        ...current,
        { id: randomId(), ...document },
      ])
      onDocumentAttached?.()
    } catch (error) {
      console.error(error)
      toast({
        title: t('ErrorToast.title'),
        description: t('ErrorToast.description'),
        variant: 'destructive',
        action: (
          <ToastAction
            altText={t('ErrorToast.retry')}
            onClick={() => upload(file)}
          >
            {t('ErrorToast.retry')}
          </ToastAction>
        ),
      })
    } finally {
      setPending(false)
    }
  }

  return (
    <div>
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

      <Dialog
        open={editFile !== null}
        onOpenChange={(open) => {
          if (!open) setEditFile(null)
        }}
      >
        <DialogContent
          className="max-h-[95dvh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            addButton.current?.focus()
          }}
        >
          <DialogTitle className="pr-6">{editor('title')}</DialogTitle>
          <DialogDescription className="sr-only">
            {editor('hint')}
          </DialogDescription>
          {editFile && (
            <DocumentImageEditor
              file={editFile}
              confirmLabel={editor('attach')}
              onCancel={() => setEditFile(null)}
              onConfirm={(file) => {
                setEditFile(null)
                void upload(file)
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 [&_*]:aspect-square">
        {documents.map((doc) => (
          <DocumentThumbnail
            key={doc.id}
            document={doc}
            documents={documents}
            deleteDocument={(document) => {
              updateDocuments((current) =>
                current.filter((d) => d.id !== document.id),
              )
            }}
          />
        ))}

        <div>
          <Button
            variant="secondary"
            type="button"
            ref={addButton}
            aria-label={editor('attach')}
            onClick={() => fileInput.current?.click()}
            className="w-full h-full"
            disabled={pending}
          >
            {pending ? (
              <Loader2 className="w-8 h-8 animate-spin" />
            ) : (
              <Plus className="w-8 h-8" />
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function DocumentThumbnail({
  document,
  documents,
  deleteDocument,
}: {
  document: ExpenseFormValues['documents'][number]
  documents: ExpenseFormValues['documents']
  deleteDocument: (document: ExpenseFormValues['documents'][number]) => void
}) {
  const t = useTranslations('ExpenseDocumentsInput')
  const [open, setOpen] = useState(false)
  const [api, setApi] = useState<CarouselApi>()
  const openDocument = (isOpen: boolean) => {
    if (!isOpen) setApi(undefined)
    setOpen(isOpen)
  }

  return (
    <Dialog open={open} onOpenChange={openDocument}>
      <DialogTrigger asChild>
        <Button
          variant="secondary"
          type="button"
          aria-label={t('preview')}
          className="w-full h-full border overflow-hidden rounded shadow-inner"
        >
          {parseDocumentUrl(document.url) ? (
            <Image
              width={300}
              height={300}
              className="object-contain"
              src={document.url}
              unoptimized
              alt=""
            />
          ) : (
            <FileImage aria-hidden className="size-6" />
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="p-4 w-[100vw] max-w-[100vw] h-[100dvh] max-h-[100dvh] sm:max-w-[calc(100vw-32px)] sm:max-h-[calc(100dvh-32px)] [&>:last-child]:hidden">
        <DialogTitle className="sr-only">{t('preview')}</DialogTitle>
        <DialogDescription className="sr-only">
          {t('changesSavedWithExpense')}
        </DialogDescription>
        <div className="flex flex-col gap-4">
          <div className="flex justify-end">
            <Button
              variant="ghost"
              type="button"
              className="text-destructive"
              onClick={() => {
                const shownDocument = api
                  ? documents[api.selectedScrollSnap()]
                  : document
                if (shownDocument) deleteDocument(shownDocument)
                openDocument(false)
              }}
            >
              <Trash className="w-4 h-4 mr-2" />
              {t('deleteDocument')}
            </Button>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                <X className="w-4 h-4 mr-2" /> {t('closePreview')}
              </Button>
            </DialogClose>
          </div>

          <Carousel
            opts={{
              startIndex: documents.indexOf(document),
              loop: true,
              align: 'center',
            }}
            setApi={setApi}
          >
            <CarouselContent>
              {documents.map((document) => {
                const external = legacyDocumentUrl(document.url)
                return (
                  <CarouselItem key={document.id}>
                    {parseDocumentUrl(document.url) ? (
                      <Image
                        className="object-contain w-[calc(100vw-32px)] h-[calc(100dvh-32px-40px-16px-48px)] sm:w-[calc(100vw-32px-32px)] sm:h-[calc(100dvh-32px-40px-16px-32px-48px)]"
                        src={document.url}
                        unoptimized
                        width={document.width}
                        height={document.height}
                        alt=""
                      />
                    ) : (
                      <div className="grid min-h-48 place-items-center text-center">
                        {external ? (
                          <a
                            href={external}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline"
                          >
                            {t('openExternal')}
                          </a>
                        ) : (
                          <p>{t('unavailable')}</p>
                        )}
                      </div>
                    )}
                  </CarouselItem>
                )
              })}
            </CarouselContent>
            {documents.length > 1 && (
              <>
                <CarouselPrevious type="button" className="left-2" />
                <CarouselNext type="button" className="right-2" />
              </>
            )}
          </Carousel>
        </div>
      </DialogContent>
    </Dialog>
  )
}
