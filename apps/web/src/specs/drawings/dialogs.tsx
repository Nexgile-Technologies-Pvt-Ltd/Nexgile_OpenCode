/** What is asked before a drawing is uploaded, renamed or deleted (KNW-5). */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DRAWINGS_LIMITS, type DrawingDetail, type DrawingKind } from '@nexgile/platform-client'
import { DeleteForGood } from '../components/DeleteForGood'
import { insideDrawing } from '../inside'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { CardChoice } from '../components/CardChoice'
import { SpecsNotRead } from '../components/lists-not-read'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/specs-styles'
import { useSpecsByName, type SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { useOpened } from '../../shell/opened'
import { describedBy, Field } from '../parity/parts'
import { criteriaDocumentOf } from '../tests/draft-with-agent'
import { drawingProblem, kindOfPage, nameOfFile, PAGE_FAULT_KEYS, readPage, type PageFault } from './model'
import { useRepeatKey } from './use-drawing'

const THUMB = 'pointer-coarse:min-h-11'
const FAULT_VALUES = { max: DRAWINGS_LIMITS.htmlBytes / 1024 / 1024 }

interface DialogProps {
  client: SpecsClient
  params: { orgId: string; drawingId: string }
  onClose(): void
}

interface PickedPage {
  html: string
  name: string
}

/** The file of a page, read here: what is wrong with it is said before anything is sent. */
function PageField({ busy, fault, onPick }: { busy: boolean; fault: PageFault | 'missing' | null; onPick(picked: PickedPage | PageFault): void }) {
  const { t } = useTranslation()
  const id = useId()
  const asked = useRef(0)
  const words = fault === null ? null : fault === 'missing' ? t('specs.drawings.upload.missing') : t(PAGE_FAULT_KEYS[fault], FAULT_VALUES)
  return (
    <Field id={id} label={t('specs.drawings.upload.file')} hint={t('specs.drawings.upload.hint', FAULT_VALUES)} fault={words}>
      <input
        id={id}
        type="file"
        accept=".html,.htm,text/html"
        disabled={busy}
        className="min-h-11 w-full min-w-0 text-label-sm file:me-3 file:min-h-9 file:rounded-md file:border file:border-border file:bg-raised file:px-3 file:text-foreground"
        aria-invalid={fault !== null || undefined}
        aria-describedby={describedBy(id, true, fault !== null)}
        data-drawing-file=""
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (!file) return
          const now = ++asked.current
          void readPage(file).then((read) => {
            if (now === asked.current) onPick(typeof read === 'string' ? read : { ...read, name: nameOfFile(file.name) })
          })
        }}
      />
    </Field>
  )
}

const isPage = (picked: PickedPage | PageFault | null): picked is PickedPage => picked !== null && typeof picked === 'object'

/** A page that somebody has: a clickable design, or slides. It is shown in the same frame as one of the agent's. */
export function UploadDrawingDialog({ client, orgId, projectId, onClose, onMade }: { client: SpecsClient; orgId: string; projectId: string; onClose(): void; onMade(drawing: DrawingDetail): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [picked, setPicked] = useState<PickedPage | PageFault | null>(null)
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<DrawingKind>('clickable')
  const [documentId, setDocumentId] = useState('')
  const [touched, setTouched] = useState(false)
  const specs = useSpecsByName(orgId, projectId, client)
  const requirements = specs.flatMap((spec) => {
    const document = criteriaDocumentOf(spec.documents)
    return document ? [{ id: document.id, title: spec.title }] : []
  })
  const { busy, problem, send } = useSendOf(drawingProblem, () => undefined)
  const keyFor = useRepeatKey()
  const isNameless = touched && title.trim() === ''
  const submit = () => {
    setTouched(true)
    if (!isPage(picked) || title.trim() === '') return
    const body = { kind, title: title.trim(), html: picked.html, ...(documentId ? { documentId } : {}) }
    void send(async () => onMade(await client.call('specs.drawings.create', { params: { orgId, projectId }, body }, { idempotencyKey: keyFor(body) })))
  }
  return (
    <SettingsDialog
      name="drawing-upload"
      wide
      title={t('specs.drawings.upload.title')}
      description={<p>{t('specs.drawings.upload.text')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton className={THUMB} onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton className={THUMB} type="submit" disabled={busy}>{t(busy ? 'specs.drawings.upload.busy' : 'specs.drawings.upload.button')}</PrimaryButton>
        </>
      }
    >
      <PageField
        busy={busy}
        fault={typeof picked === 'string' ? picked : touched && picked === null ? 'missing' : null}
        onPick={(next) => {
          setPicked(next)
          if (!isPage(next)) return
          setKind(kindOfPage(next.html))
          setTitle((now) => now || next.name)
        }}
      />
      <Field id={`${id}-title`} label={t('specs.drawings.name')} fault={isNameless ? t('specs.drawings.nameMissing') : null}>
        <input id={`${id}-title`} className={SPECS_FIELD} value={title} maxLength={DRAWINGS_LIMITS.titleChars} disabled={busy} onChange={(event) => setTitle(event.target.value)} aria-invalid={isNameless || undefined} aria-describedby={describedBy(`${id}-title`, false, isNameless)} />
      </Field>
      <div className="flex min-w-0 flex-col gap-1.5">
        <p id={`${id}-kind`} className="text-label-sm font-medium">{t('specs.drawings.upload.kind')}</p>
        <CardChoice
          label={{ by: `${id}-kind` }}
          name="drawing-kind"
          value={kind}
          busy={busy}
          options={[
            { value: 'clickable', name: t('specs.drawings.kind.clickable'), hint: t('specs.drawings.upload.clickableHint') },
            { value: 'slides', name: t('specs.drawings.kind.slides'), hint: t('specs.drawings.upload.slidesHint', { max: DRAWINGS_LIMITS.slides }) },
          ]}
          onPick={(value) => setKind(value as DrawingKind)}
        />
      </div>
      {requirements.length > 0 && (
        <Field id={`${id}-of`} label={t('specs.drawings.upload.of')} hint={t('specs.drawings.upload.ofHint')}>
          <select id={`${id}-of`} className={SPECS_FIELD} value={documentId} disabled={busy} aria-describedby={describedBy(`${id}-of`, true, false)} onChange={(event) => setDocumentId(event.target.value)} data-drawing-of="">
            <option value="">{t('specs.drawings.upload.ofNone')}</option>
            {requirements.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}
          </select>
        </Field>
      )}
      <SpecsNotRead client={client} orgId={orgId} projectId={projectId} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function NewVersionDialog({ client, params, drawing, onClose, onDone }: DialogProps & { drawing: DrawingDetail; onDone(): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const [picked, setPicked] = useState<PickedPage | PageFault | null>(null)
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState(false)
  const { busy, problem, send } = useSendOf(drawingProblem, () => void onDone())
  const keyFor = useRepeatKey()
  const submit = () => {
    setTouched(true)
    if (!isPage(picked)) return
    const body = { after: drawing.versions[0]!.number, html: picked.html, ...(note.trim() ? { note: note.trim() } : {}) }
    void send(async () => {
      await client.call('specs.drawings.addVersion', { params, body }, { idempotencyKey: keyFor(body) })
      await onDone()
      onClose()
    })
  }
  return (
    <SettingsDialog
      name="drawing-version"
      title={t('specs.drawings.upload.version')}
      description={<p>{t('specs.drawings.upload.versionText')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton className={THUMB} onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton className={THUMB} type="submit" disabled={busy}>{t(busy ? 'specs.drawings.upload.busy' : 'specs.drawings.upload.button')}</PrimaryButton>
        </>
      }
    >
      <PageField busy={busy} fault={typeof picked === 'string' ? picked : touched && picked === null ? 'missing' : null} onPick={setPicked} />
      <Field id={id} label={t('specs.drawings.upload.note')} hint={t('specs.drawings.upload.noteHint')}>
        <input id={id} className={SPECS_FIELD} value={note} maxLength={DRAWINGS_LIMITS.noteChars} disabled={busy} onChange={(event) => setNote(event.target.value)} aria-describedby={describedBy(id, true, false)} />
      </Field>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function RenameDrawingDialog({ client, params, title, onClose, onDone }: DialogProps & { title: string; onDone(): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const { opened, send: sendKnowing } = useOpened({ title })
  const [name, setName] = useState(title)
  const [touched, setTouched] = useState(false)
  const { busy, problem, send } = useSendOf(drawingProblem, () => void onDone())
  const isMissing = touched && name.trim() === ''
  const submit = () => {
    setTouched(true)
    if (name.trim() === '') return
    if (name.trim() === opened.title) return onClose()
    void send(async () => {
      await sendKnowing((was) => client.call('specs.drawings.update', { params, body: { title: name.trim(), was } }))
      await onDone()
      onClose()
    })
  }
  return (
    <SettingsDialog
      name="drawing-rename"
      title={t('specs.drawings.rename.title')}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton className={THUMB} onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton className={THUMB} type="submit" disabled={busy}>{t('specs.drawings.rename.button')}</PrimaryButton>
        </>
      }
    >
      <Field id={id} label={t('specs.drawings.name')} fault={isMissing ? t('specs.drawings.nameMissing') : null}>
        <input id={id} className={SPECS_FIELD} value={name} maxLength={DRAWINGS_LIMITS.titleChars} disabled={busy} onChange={(event) => setName(event.target.value)} aria-invalid={isMissing || undefined} aria-describedby={describedBy(id, false, isMissing)} />
      </Field>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function DeleteDrawingDialog({ client, params, drawing, onClose, onDone }: DialogProps & { drawing: DrawingDetail; onDone(): void }) {
  const { t } = useTranslation()
  return (
    <DeleteForGood
      name="drawing-delete"
      row={drawing}
      read={() => client.call('specs.drawings.get', { params })}
      inside={insideDrawing}
      title={t('specs.drawings.delete.title', { title: drawing.title })}
      description={(now) => <p>{t('specs.drawings.delete.text', { count: now.versions.length })}</p>}
      confirmLabel={t('specs.drawings.delete.button')}
      busyLabel={t('specs.drawings.deleting')}
      describe={(error) => drawingProblem(error)}
      onClose={onClose}
      remove={() => client.call('specs.drawings.delete', { params })}
      onDeleted={onDone}
    />
  )
}
