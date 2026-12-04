'use client'

import { Button } from '@/components/ui/button'
import {
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENT_SIDE,
} from '@/lib/expense-document-url'
import { RotateCcw, RotateCw } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import ReactCrop, { type PercentCrop } from 'react-image-crop'
import 'react-image-crop/dist/ReactCrop.css'

const fullCrop: PercentCrop = { unit: '%', x: 0, y: 0, width: 100, height: 100 }
const maxPreviewSide = 960

type Size = { width: number; height: number }

function constrainSize({ width, height }: Size, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

function rotatedSize(image: HTMLImageElement, angle: number) {
  const radians = (angle * Math.PI) / 180
  const sin = Math.abs(Math.sin(radians))
  const cos = Math.abs(Math.cos(radians))

  return {
    width: image.naturalWidth * cos + image.naturalHeight * sin,
    height: image.naturalWidth * sin + image.naturalHeight * cos,
  }
}

function drawImage(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  angle: number,
  crop: PercentCrop,
) {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas is unavailable')

  const { width, height } = rotatedSize(image, angle)
  context.resetTransform()
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.scale(
    canvas.width / ((width * crop.width) / 100),
    canvas.height / ((height * crop.height) / 100),
  )
  context.translate(width * (0.5 - crop.x / 100), height * (0.5 - crop.y / 100))
  context.rotate((angle * Math.PI) / 180)
  context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2)
}

async function exportImage(
  file: File,
  image: HTMLImageElement,
  angle: number,
  crop: PercentCrop,
) {
  const isFullImage =
    crop.x === 0 && crop.y === 0 && crop.width === 100 && crop.height === 100
  if (
    angle === 0 &&
    isFullImage &&
    file.size <= MAX_DOCUMENT_BYTES &&
    (file.type === 'image/jpeg' || file.type === 'image/png')
  )
    return file

  const { width, height } = rotatedSize(image, angle)
  const size = constrainSize(
    {
      width: (width * crop.width) / 100,
      height: (height * crop.height) / 100,
    },
    MAX_DOCUMENT_SIDE,
  )
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  drawImage(canvas, image, angle, crop)

  for (const quality of [0.92, 0.82, 0.7]) {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', quality)
    })
    if (blob && blob.size <= MAX_DOCUMENT_BYTES) {
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', {
        type: 'image/jpeg',
      })
    }
  }
  throw new Error('Could not export a document within the upload limit')
}

export function DocumentImageEditor({
  file,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  file: File
  confirmLabel: string
  onConfirm: (file: File) => void
  onCancel: () => void
}) {
  const t = useTranslations('DocumentImageEditor')
  const angleId = useId()
  const canvas = useRef<HTMLCanvasElement>(null)
  const activeImage = useRef<HTMLImageElement | null>(null)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [angle, setAngle] = useState(0)
  const [crop, setCrop] = useState<PercentCrop>(fullCrop)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<'loadError' | 'exportError' | null>(null)

  useEffect(() => {
    const url = URL.createObjectURL(file)
    const source = new Image()
    activeImage.current = source
    source.onload = () => setImage(source)
    source.onerror = () => setError('loadError')
    source.src = url

    return () => {
      activeImage.current = null
      source.onload = null
      source.onerror = null
      URL.revokeObjectURL(url)
    }
  }, [file])

  const isFullCrop =
    crop.x === 0 && crop.y === 0 && crop.width === 100 && crop.height === 100
  const previewSize =
    image && constrainSize(rotatedSize(image, angle), maxPreviewSide)
  useLayoutEffect(() => {
    if (!canvas.current || !image) return
    try {
      drawImage(canvas.current, image, angle, fullCrop)
    } catch {
      setError('loadError')
    }
  }, [image, angle])

  const rotate = (degrees: number) => {
    setAngle((current) => ((current + degrees + 540) % 360) - 180)
  }

  const confirm = async () => {
    if (!image || exporting) return
    setExporting(true)
    setError(null)
    try {
      const edited = await exportImage(file, image, angle, crop)
      if (activeImage.current === image) onConfirm(edited)
    } catch {
      if (activeImage.current === image) setError('exportError')
    } finally {
      if (activeImage.current === image) setExporting(false)
    }
  }

  return (
    <div className="min-w-0 space-y-3">
      <p className="text-sm text-muted-foreground">{t('hint')}</p>
      {previewSize ? (
        <div
          className="flex min-h-24 justify-center rounded-md bg-muted p-2"
          data-vaul-no-drag
        >
          <ReactCrop
            crop={crop}
            onChange={(_, percentCrop) => setCrop(percentCrop)}
            disabled={exporting}
            minWidth={16}
            minHeight={16}
            className="max-w-full"
          >
            <canvas
              ref={canvas}
              width={previewSize.width}
              height={previewSize.height}
              className="block h-auto max-h-[45dvh] w-auto max-w-full select-none"
              role="img"
              aria-label={t('preview')}
            />
          </ReactCrop>
        </div>
      ) : !error ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('loading')}
        </p>
      ) : null}

      {image && (
        <div className="space-y-2" data-vaul-no-drag>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={angleId} className="text-sm font-medium">
              {t('rotation')}
            </label>
            <output htmlFor={angleId} className="text-sm tabular-nums">
              {angle}°
            </output>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={t('rotateLeft')}
              disabled={exporting}
              onClick={() => rotate(-90)}
            >
              <RotateCcw className="size-4" />
            </Button>
            <input
              id={angleId}
              type="range"
              min={-180}
              max={180}
              step={1}
              value={angle}
              onChange={(event) => setAngle(Number(event.target.value))}
              disabled={exporting}
              className="h-10 min-w-0 flex-1 touch-none accent-primary"
            />
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={t('rotateRight')}
              disabled={exporting}
              onClick={() => rotate(90)}
            >
              <RotateCw className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          className="mr-auto"
          disabled={exporting || (isFullCrop && !angle)}
          onClick={() => {
            setCrop(fullCrop)
            setAngle(0)
          }}
        >
          {t('reset')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={exporting}
          onClick={onCancel}
        >
          {t('cancel')}
        </Button>
        <Button
          type="button"
          disabled={
            !image ||
            !crop.width ||
            !crop.height ||
            exporting ||
            error === 'loadError'
          }
          onClick={confirm}
        >
          {exporting ? t('working') : confirmLabel}
        </Button>
      </div>
    </div>
  )
}
