/**
 * A picture or a recording of a screen (DBR-10). Before a picture leaves the computer, the person is reminded of customer data
 * and can cover it: by dragging over it, or with the keyboard (**Add a cover**, then the arrow keys). What is covered is painted
 * over in the file that is uploaded (`cover.ts`). A recording cannot be covered here, and the dialog says so.
 */
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp, SquarePlus, Undo2 } from 'lucide-react'
import { ATTACHMENT_IMAGE_TYPES, ATTACHMENT_LIMITS, ATTACHMENT_VIDEO_TYPES, attachmentMaxBytes, createIdempotencyKey, isAttachmentImageType, isAttachmentVideoType, type ProgramScreenJson } from '@nexgile/platform-client'
import { copiedFiles } from '@nexgile/ui/copied-files'
import { formatNumber } from '../../format'
import { photoEndings } from '../../host/files/photos'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { isPickTooLarge, pickedToSend, pickedType } from '../editor/attachments/picked'
import { attachmentFailure, attachmentFailureKey, uploadAttachment } from '../editor/attachments/upload'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { boxAfterKey, boxBetween, coverPicture, type Box } from './cover'
import type { ProgramParams } from './dialogs'
import type { Words } from './model'

/** As it is painted into the file, in the light and in the dark theme. */
const COVER = '#000'
const megabytes = (bytes: number): string => formatNumber(bytes / (1024 * 1024))
const ACCEPT = `${[...ATTACHMENT_IMAGE_TYPES, ...ATTACHMENT_VIDEO_TYPES].join(',')}${photoEndings()}`

/** Why a file cannot be a picture of a screen; null when it can. */
export function pictureFault(file: Pick<File, 'name' | 'type' | 'size'> | null): Words | null {
  if (!file) return { key: 'specs.lostPrograms.picture.missing' }
  const type = pickedType(file)
  if (!isAttachmentImageType(type) && !isAttachmentVideoType(type)) return { key: 'specs.lostPrograms.picture.wrongType' }
  if (file.size === 0) return { key: 'specs.lostPrograms.picture.empty' }
  const max = attachmentMaxBytes(type)
  return isPickTooLarge(file, max) ? { key: 'specs.lostPrograms.picture.tooLarge', values: { max: megabytes(max) } } : null
}

/** The picture with its covers. Dragging makes one; each one can be moved, sized and taken away with the keyboard. */
export function Cover({ url, name, boxes, busy, onBoxes, onImage, onBroken }: { url: string; name: string; boxes: readonly Box[]; busy: boolean; onBoxes(boxes: Box[]): void; onImage(image: HTMLImageElement): void; onBroken(): void }) {
  const { t } = useTranslation()
  const area = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null)
  const at = (event: PointerEvent) => {
    const r = area.current!.getBoundingClientRect()
    return { x: (event.clientX - r.left) / r.width, y: (event.clientY - r.top) / r.height }
  }
  const drawn = drag && boxBetween(-1, drag.from, drag.to)
  const place = (box: Box) => ({ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` })
  return (
    <div
      ref={area}
      className="relative w-fit max-w-full cursor-crosshair touch-none overflow-hidden rounded-md border border-border select-none"
      onPointerDown={(event) => {
        if (busy || event.button !== 0 || event.target instanceof HTMLButtonElement) return
        event.currentTarget.setPointerCapture(event.pointerId)
        setDrag({ from: at(event), to: at(event) })
      }}
      onPointerMove={(event) => drag && setDrag({ ...drag, to: at(event) })}
      onPointerUp={(event) => {
        if (!drag) return
        const box = boxBetween(Math.max(0, ...boxes.map((b) => b.id)) + 1, drag.from, at(event))
        setDrag(null)
        if (box) onBoxes([...boxes, box])
      }}
      onPointerCancel={() => setDrag(null)}
      data-lost-cover={boxes.length}
    >
      <img src={url} alt={name} draggable={false} className="block max-h-[55vh] max-w-full" onLoad={(event) => onImage(event.currentTarget)} onError={onBroken} />
      {boxes.map((box, n) => (
        <button
          key={box.id}
          type="button"
          className="absolute cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
          style={{ ...place(box), backgroundColor: COVER }}
          disabled={busy}
          aria-label={t('specs.lostPrograms.cover.box', { number: formatNumber(n + 1) })}
          onKeyDown={(event) => {
            if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault()
              return onBoxes(boxes.filter((b) => b.id !== box.id))
            }
            const moved = boxAfterKey(box, event.key, event.shiftKey, event.ctrlKey || event.metaKey)
            if (!moved) return
            event.preventDefault()
            onBoxes(boxes.map((b) => (b.id === box.id ? moved : b)))
          }}
          data-lost-box=""
        />
      ))}
      {drawn && <span aria-hidden="true" className="absolute opacity-70" style={{ ...place(drawn), backgroundColor: COVER }} />}
    </div>
  )
}

export function PictureDialog({ client, params, screen, onClose, onSaved }: { client: SpecsClient; params: ProgramParams; screen: Pick<ProgramScreenJson, 'id' | 'name'>; onClose(): void; onSaved(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [file, setFile] = useState<File | null>(null)
  const [boxes, setBoxes] = useState<Box[]>([])
  const [looked, setLooked] = useState(false)
  const [broken, setBroken] = useState(false)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<Words | null>(null)
  const [problem, setProblem] = useState<Words | null>(null)
  const image = useRef<HTMLImageElement | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  /** The same file with the same covers keeps its key, so one that got through although its answer was lost is not there twice. */
  const key = useRef(createIdempotencyKey())
  const isImage = file !== null && isAttachmentImageType(pickedType(file))
  const url = useMemo(() => (file && isImage && file.size > 0 ? URL.createObjectURL(file) : null), [file, isImage])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  useEffect(() => () => abort.current?.abort(), [])

  const fault: Words | null = broken ? { key: 'specs.lostPrograms.picture.broken' } : pictureFault(file)
  const shown = fault && (touched || file) ? t(fault.key, fault.values) : null
  const choose = async (picked: File) => {
    key.current = createIdempotencyKey()
    image.current = null
    setBoxes([])
    setLooked(false)
    setBroken(false)
    setProblem(null)
    if (pictureFault(picked)) return setFile(picked)
    // the person looks at the picture as it is sent: the photo of an iPhone can be shown in few browsers
    setFile(null)
    setBusy(true)
    setStep({ key: 'specs.lostPrograms.picture.preparing' })
    try {
      setFile(await pickedToSend(picked))
    } catch (error) {
      setProblem({ key: attachmentFailureKey(attachmentFailure(error).reason) })
    } finally {
      setBusy(false)
      setStep(null)
    }
  }
  const cover = (next: Box[]) => {
    key.current = createIdempotencyKey()
    // what was looked at is another picture now
    setLooked(false)
    setBoxes(next)
  }
  // a screenshot from the clipboard, wherever the focus is in the dialog
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const picked = copiedFiles(event.clipboardData).find((f) => isAttachmentImageType(f.type))
      if (!picked || busy) return
      event.preventDefault()
      void choose(picked)
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [busy])

  async function save() {
    setBusy(true)
    setProblem(null)
    const stop = new AbortController()
    abort.current = stop
    try {
      setStep({ key: 'specs.lostPrograms.picture.preparing' })
      const covered = boxes.length > 0 && image.current ? await coverPicture(file!, image.current, boxes) : file!
      const attachment = await uploadAttachment({ client }, { ...params, targetType: 'program_screen', targetId: screen.id }, covered, {
        signal: stop.signal,
        idempotencyKey: key.current,
        onProgress: (e) => setStep(e.phase === 'uploading' ? { key: 'specs.workItems.attachments.uploading', values: { percent: e.percent ?? 0 } } : e.phase === 'checking' ? { key: 'specs.workItems.attachments.checking' } : { key: 'specs.lostPrograms.picture.preparing' }),
      })
      if (attachment) onSaved()
    } catch (error) {
      if (stop.signal.aborted) return
      // a refused one was made: the next try is another upload
      key.current = createIdempotencyKey()
      setProblem({ key: attachmentFailureKey(attachmentFailure(error).reason) })
    } finally {
      if (!stop.signal.aborted) {
        setBusy(false)
        setStep(null)
      }
    }
  }
  return (
    <SettingsDialog
      name="lost-picture"
      title={t('specs.lostPrograms.picture.title', { screen: screen.name })}
      description={<p className="rounded-md border border-info/50 bg-info-tint px-3 py-2" data-lost-reminder="">{t('specs.lostPrograms.picture.reminder')}</p>}
      busy={busy}
      wide="xl"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return document.getElementById(`${id}-file`)?.focus()
        if (!looked) return document.getElementById(`${id}-looked`)?.focus()
        void save()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-lost-save="">{t(busy ? 'specs.lostPrograms.picture.busy' : 'specs.lostPrograms.picture.save')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <input
          ref={input}
          type="file"
          hidden
          accept={ACCEPT}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const picked = event.target.files?.[0]
            // the same file can be chosen again after it was changed
            event.target.value = ''
            if (picked) void choose(picked)
          }}
          data-lost-file=""
        />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SecondaryButton id={`${id}-file`} autoFocus className="gap-2" disabled={busy} onClick={() => input.current?.click()} aria-describedby={`${id}-file-hint${shown ? ` ${id}-file-fault` : ''}`}><FileUp aria-hidden="true" className="size-4 shrink-0" />{t(file ? 'specs.lostPrograms.picture.other' : 'specs.lostPrograms.picture.choose')}</SecondaryButton>
          {file && <span className="min-w-0 text-label-sm wrap-anywhere">{file.name}</span>}
        </div>
        <p id={`${id}-file-hint`} className="text-label-sm text-foreground/70">{t('specs.lostPrograms.picture.hint', { image: megabytes(ATTACHMENT_LIMITS.maxBytes), video: megabytes(ATTACHMENT_LIMITS.maxVideoBytes) })}</p>
        {shown && <p id={`${id}-file-fault`} role="alert" className="text-label-sm text-destructive">{shown}</p>}
      </div>
      {file && !fault && url && (
        <div className="flex min-w-0 flex-col gap-2">
          <p id={`${id}-cover`} className="text-label-sm">{t('specs.lostPrograms.cover.text')}</p>
          <Cover url={url} name={file.name} boxes={boxes} busy={busy} onBoxes={cover} onImage={(el) => (image.current = el)} onBroken={() => setBroken(true)} />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <SecondaryButton
              className="h-9 gap-1.5 px-2"
              disabled={busy}
              onClick={(event) => {
                cover([...boxes, { id: Math.max(0, ...boxes.map((b) => b.id)) + 1, x: 0.35, y: 0.45, width: 0.3, height: 0.1 }])
                const dialog = event.currentTarget.closest('dialog')
                requestAnimationFrame(() => dialog?.querySelector<HTMLElement>('[data-lost-box]:last-of-type')?.focus())
              }}
              aria-describedby={`${id}-keys`}
              data-lost-add-box=""
            >
              <SquarePlus aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.cover.add')}
            </SecondaryButton>
            {boxes.length > 0 && <SecondaryButton className="h-9 gap-1.5 px-2" disabled={busy} onClick={() => cover(boxes.slice(0, -1))} data-lost-undo-box=""><Undo2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.cover.undo')}</SecondaryButton>}
            <span role="status" className="text-label-sm text-foreground/70">{t('specs.lostPrograms.cover.count', { count: boxes.length, formatted: formatNumber(boxes.length) })}</span>
          </div>
          <p id={`${id}-keys`} className="text-label-sm text-foreground/70">{t('specs.lostPrograms.cover.keys')}</p>
        </div>
      )}
      {file && !fault && !isImage && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-lost-recording="">{t('specs.lostPrograms.picture.recording')}</p>}
      {file && !fault && (
        <div className="flex min-w-0 flex-col gap-1">
          <label className="flex min-w-0 items-start gap-2 text-label-sm font-medium" htmlFor={`${id}-looked`}>
            <input id={`${id}-looked`} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={looked} disabled={busy} aria-invalid={touched && !looked ? true : undefined} aria-describedby={touched && !looked ? `${id}-looked-fault` : undefined} onChange={(event) => setLooked(event.target.checked)} data-lost-looked="" />
            <span className="min-w-0">{t('specs.lostPrograms.picture.looked')}</span>
          </label>
          {touched && !looked && <p id={`${id}-looked-fault`} className="pl-6 text-label-sm text-destructive">{t('specs.lostPrograms.picture.lookedMissing')}</p>}
        </div>
      )}
      <div role="status" className="empty:hidden text-label-sm">{step && t(step.key, step.values)}</div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
