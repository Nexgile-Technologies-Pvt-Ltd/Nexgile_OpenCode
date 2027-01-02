/**
 * IMP-7 (docs/specs/oddities.md): the two forms of what looks wrong and somebody may rely on.
 *
 * **Add an oddity** asks what the product does, why that looks wrong, who relies on it and in which files it is done;
 * the server reads the files, and what it cannot use is said under the place. An oddity in words that the list has
 * already is named with a way to it, and can be added all the same.
 *
 * **Edit** is the same form for what is there, of a rule that looks wrong too. After a decision only who relies on it
 * and the files can change here: what was decided about is opened again first.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, OPEN_POINT_LIMITS, type CreateOpenPointBody, type OpenPoint, type OpenPointCodeBody } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { PeopleNotRead, SpecsNotRead } from '../components/lists-not-read'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { Submitter } from '../submission'
import { Shell, TextArea, tooLong, useSend, type DialogProps, type TextChange } from './dialogs'
import { dueFault, pointProblem, today, type PointProblem, type PointRights } from './model'
import { FIELD, OwnerOptions, PointProblemNotice, type Members, type Place } from './parts'
import { PlaceFields, refusedPlaces } from './PlaceFields'
import { emptyPlace, placeBodies, placeOf, placesChanged, placesSound, type PlaceValues } from './places'

const L = OPEN_POINT_LIMITS

/** One line, with what is wrong with it under it. */
export function LineField({ label, hint, value, fault, busy, name, autoFocus = false, onChange }: { label: string; hint?: string; value: string; fault: string | null; busy: boolean; name: string; autoFocus?: boolean; onChange(next: string): void }) {
  const id = useId()
  const said = [fault ? `${id}-fault` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ')
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <input id={id} dir="auto" autoFocus={autoFocus} autoComplete="off" value={value} disabled={busy} aria-invalid={fault ? true : undefined} aria-describedby={said || undefined} onChange={(e) => onChange(e.target.value)} className={FIELD} data-point-text={name} />
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
    </div>
  )
}

interface OddityTexts {
  title: string
  note: string
  reliedOnBy: string
}
/** What is wrong with each text, in the reader's words: what a rule that looks wrong asks is not "what the product does". */
export function textFaults({ title, note, reliedOnBy }: OddityTexts, oddity: boolean, t: TFunction): Record<keyof OddityTexts, string | null> {
  const long = (text: string, max: number) => (tooLong(text, max) ? t('specs.sources.add.tooLong', { max }) : null)
  return {
    title: title.trim() === '' ? t(oddity ? 'specs.oddities.add.titleMissing' : 'specs.openPoints.add.titleMissing') : long(title, L.titleChars),
    note: long(note, L.noteChars),
    reliedOnBy: long(reliedOnBy, L.reliedOnByChars),
  }
}
export const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ')

export interface AddOddityDialogProps {
  client: SpecsClient
  at: Place
  projectId: string
  /** A guest of the project names no files: they see no code. */
  isGuest: boolean
  members: Members
  specs: ReadonlyArray<{ id: string; title: string }>
  me: string
  rights: PointRights
  /** The spec the list is filtered by. */
  specId?: string | null
  onClose(): void
  onAdded(point: OpenPoint): void
}

export function AddOddityDialog({ client, at, projectId, isGuest, members, specs, me, rights, specId = null, onClose, onAdded }: AddOddityDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [texts, setTexts] = useState<OddityTexts>({ title: '', note: '', reliedOnBy: '' })
  const [places, setPlaces] = useState<PlaceValues[]>(() => [emptyPlace()])
  const [ownerId, setOwnerId] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [spec, setSpec] = useState(specId ?? '')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PointProblem | null>(null)
  /** The places as they were sent, so that a refusal is said under its own. */
  const [sent, setSent] = useState<readonly string[]>([])
  const area = useRef<HTMLDivElement>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const submitter = useMemo(() => new Submitter((body: CreateOpenPointBody, idempotencyKey) => client.call('specs.openPoints.create', { params: { orgId: at.orgId, projectId }, body }, { idempotencyKey }), createIdempotencyKey), [at.orgId, client, projectId])
  const faults = textFaults(texts, true, t)
  const due = dueFault(dueOn, serverNow())
  const change = (next: Partial<OddityTexts>) => {
    setProblem(null)
    setTexts((now) => ({ ...now, ...next }))
  }
  /** The first field that is not right, in the order of the form. */
  const focusFault = () => focusSoon(() => area.current?.querySelector<HTMLElement>('[aria-invalid="true"]'))

  const submit = async (evenIfThere = false) => {
    setTried(true)
    if (faults.title || faults.note || faults.reliedOnBy || due || !placesSound(places)) return focusFault()
    const { code, ids } = placeBodies(places)
    setBusy(true)
    setProblem(null)
    setSent(ids)
    const outcome = await submitter.submit({
      kind: 'oddity',
      title: oneLine(texts.title),
      ...(texts.note.trim() ? { note: texts.note.trim() } : {}),
      ...(texts.reliedOnBy.trim() ? { reliedOnBy: texts.reliedOnBy.trim() } : {}),
      ...(code.length > 0 ? { code } : {}),
      ...(ownerId ? { ownerId } : {}),
      ...(dueOn ? { dueOn } : {}),
      ...(spec ? { links: [{ specId: spec }] } : {}),
      ...(evenIfThere ? { evenIfThere: true } : {}),
    })
    if (outcome.kind === 'busy' || !open.current) return
    setBusy(false)
    if (outcome.kind === 'done') return onAdded(outcome.value.point)
    const found = pointProblem(outcome.error)
    setProblem(found)
    if (found.places) focusFault()
  }

  return (
    <SettingsDialog
      name="add-oddity"
      title={t('specs.oddities.add.heading')}
      description={<p>{t('specs.oddities.add.description')}</p>}
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-point-submit="">{t(busy ? 'specs.openPoints.add.adding' : 'specs.oddities.add.submit')}</PrimaryButton>
        </>
      }
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        <LineField name="title" autoFocus label={t('specs.oddities.add.title')} hint={t('specs.oddities.add.titleHint')} value={texts.title} fault={tried ? faults.title : null} busy={busy} onChange={(title) => change({ title })} />
        <TextArea name="note" rows={2} label={t('specs.oddities.add.why')} hint={t('specs.oddities.add.whyHint')} value={texts.note} fault={tried ? faults.note : null} busy={busy} onChange={(note) => change({ note })} />
        <TextArea name="relied-on-by" rows={2} label={t('specs.oddities.reliedOnBy.label')} hint={t('specs.oddities.reliedOnBy.hint')} value={texts.reliedOnBy} fault={tried ? faults.reliedOnBy : null} busy={busy} onChange={(reliedOnBy) => change({ reliedOnBy })} />
        {!isGuest && (
          <PlaceFields
            client={client}
            at={at}
            projectId={projectId}
            places={places}
            tried={tried}
            busy={busy}
            refused={refusedPlaces(problem?.places, sent, t)}
            onChange={(next) => {
              setProblem(null)
              setPlaces(next)
            }}
          />
        )}
        <div className="grid min-w-0 gap-4 sm:grid-cols-3">
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-owner`} className="text-label-sm font-medium">{t('specs.oddities.add.owner')}</label>
            <select id={`${id}-owner`} value={ownerId} disabled={busy} onChange={(e) => setOwnerId(e.target.value)} className={FIELD} data-point-owner-select="">
              <OwnerOptions members={members} me={me} value={ownerId} others={rights.edit} />
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-due`} className="text-label-sm font-medium">{t('specs.openPoints.due.label')}</label>
            <input id={`${id}-due`} type="date" min={today(serverNow())} value={dueOn} disabled={busy} aria-invalid={tried && due ? true : undefined} aria-describedby={tried && due ? `${id}-due-fault` : undefined} onChange={(e) => setDueOn(e.target.value)} className={FIELD} data-point-due-input="" />
            {tried && due && <p id={`${id}-due-fault`} role="alert" className="text-label-sm text-destructive">{t(due)}</p>}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-spec`} className="text-label-sm font-medium">{t('specs.openPoints.add.spec')}</label>
            <select id={`${id}-spec`} value={spec} disabled={busy} onChange={(e) => setSpec(e.target.value)} className={FIELD} data-point-spec-select="">
              <option value="">{t('specs.openPoints.add.noSpec')}</option>
              {specs.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
              {spec && !specs.some((s) => s.id === spec) && <option value={spec}>{t('specs.project.activity.aSpec')}</option>}
            </select>
          </div>
        </div>
        <PeopleNotRead client={client} orgId={at.orgId} projectId={projectId} />
        <SpecsNotRead client={client} orgId={at.orgId} projectId={projectId} />
        <PointProblemNotice about="oddity" problem={problem} at={at} busy={busy} onAddAnyway={() => void submit(true)} />
      </div>
    </SettingsDialog>
  )
}

export function EditOddityDialog({ point, client, at, projectId, isGuest, onClose, onSend, onDone }: DialogProps<TextChange> & Pick<AddOddityDialogProps, 'client' | 'at' | 'projectId' | 'isGuest'>) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSend({ onSend, onDone })
  const [texts, setTexts] = useState<OddityTexts>({ title: point.title, note: point.note ?? '', reliedOnBy: point.reliedOnBy ?? '' })
  const [places, setPlaces] = useState<PlaceValues[]>(() => point.code.map(placeOf))
  const [tried, setTried] = useState(false)
  const [sent, setSent] = useState<readonly string[]>([])
  const oddity = point.kind === 'oddity'
  /** Its words can change until it is decided. */
  const words = point.state === 'open' || point.state === 'proposed'
  const found = textFaults(texts, oddity, t)
  const faults = words ? found : { ...found, title: null, note: null }
  const change = (next: Partial<OddityTexts>) => setTexts((now) => ({ ...now, ...next }))
  return (
    <Shell
      name="edit-open-point"
      title={t('specs.openPoints.edit.title', { key: point.key })}
      intro={t(words ? 'specs.openPoints.edit.intro' : 'specs.oddities.edit.laterIntro')}
      submit={t('specs.openPoints.save')}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (faults.title || faults.note || faults.reliedOnBy || !placesSound(places)) return
        const { code, ids } = placeBodies(places)
        setSent(ids)
        // the files are read again only when they are named differently
        const named: { code?: OpenPointCodeBody[] } = oddity && placesChanged(places, point.code) ? { code } : {}
        void send({ ...(words ? { title: oneLine(texts.title), note: texts.note.trim() || null } : {}), reliedOnBy: texts.reliedOnBy.trim() || null, ...named })
      }}
    >
      {words && <LineField name="title" autoFocus label={t(oddity ? 'specs.oddities.add.title' : 'specs.openPoints.add.title')} value={texts.title} fault={tried ? faults.title : null} busy={busy} onChange={(title) => change({ title })} />}
      {words && <TextArea name="note" rows={2} label={t(oddity ? 'specs.oddities.add.why' : 'specs.openPoints.add.note')} hint={t(oddity ? 'specs.oddities.add.whyHint' : 'specs.openPoints.add.noteHint')} value={texts.note} fault={tried ? faults.note : null} busy={busy} onChange={(note) => change({ note })} />}
      <TextArea name="relied-on-by" rows={2} autoFocus={!words} label={t('specs.oddities.reliedOnBy.label')} hint={t('specs.oddities.reliedOnBy.hint')} value={texts.reliedOnBy} fault={tried ? faults.reliedOnBy : null} busy={busy} onChange={(reliedOnBy) => change({ reliedOnBy })} />
      {oddity && !isGuest && <PlaceFields client={client} at={at} projectId={projectId} places={places} tried={tried} busy={busy} refused={refusedPlaces(problem?.places, sent, t)} onChange={setPlaces} />}
    </Shell>
  )
}
