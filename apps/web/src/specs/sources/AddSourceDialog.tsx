/**
 * **Add source** (TRC-1.3): the place in the text (the caret's when the dialog opens), what it rests on, and the words.
 * What it rests on is asked for by `SourceTarget`. **Choose another source** (TRC-3) is the same for the place of a source
 * that goes with it. What is missing is said under its field, which gets the focus.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RequirementSource, SpecCommentThread } from '@nexgile/platform-client'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { exactAnchorId, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { bodyOf, checkAdd, emptyValues, type AddField, type AddKind, type AddValues } from './add-source'
import { placeName, shortened, sourceProblem } from './model'
import { FIELD, SourceTarget, TargetFields, type TargetFieldsProps } from './SourceTarget'
import type { SourcesClient } from './store'

export interface AddSourceFieldsProps extends TargetFieldsProps {
  places: readonly SourceAnchor[]
}

/** The place, then what it rests on; the lists are handed in. */
export function AddSourceFields({ places, ...target }: AddSourceFieldsProps) {
  return (
    <>
      <PlaceField values={target.values} places={places} faults={target.faults} change={target.change} />
      <TargetFields {...target} />
    </>
  )
}

function PlaceField({ values, places, faults, change }: Pick<AddSourceFieldsProps, 'values' | 'places' | 'faults' | 'change'>) {
  const { t } = useTranslation()
  const id = useId()
  const fault = faults.place ? t(faults.place.key, faults.place.values) : null
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-place`} className="text-label-sm font-medium">
        {t('specs.sources.add.place')}
      </label>
      <select
        id={`${id}-place`}
        value={values.place}
        onChange={(event) => change({ place: event.target.value })}
        aria-invalid={faults.place ? true : undefined}
        aria-describedby={faults.place ? `${id}-place-error` : undefined}
        className={`${FIELD} select-long-label`}
        data-add-field="place"
      >
        {values.place === '' && <option value="">{t('specs.sources.add.choosePlace')}</option>}
        {places.map((place) => {
          const text = shortened(plainHeading(place.text), 240)
          const label = place.kind === 'heading' ? placeName({ ...place, text }, t) : `${placeName(place, t)}: ${text}`
          return <option key={place.id} value={exactAnchorId(place)}>{label}</option>
        })}
      </select>
      {faults.place && (
        <p id={`${id}-place-error`} role="alert" className="text-label-sm text-destructive">
          {fault}
        </p>
      )}
    </div>
  )
}

/** The place of the source that goes: it is not to be chosen. */
function PlaceLine({ place }: { place: SourceAnchor | undefined }) {
  const { t } = useTranslation()
  if (!place) return null
  return (
    <p className="min-w-0 text-label-sm wrap-anywhere" dir="auto" data-add-place={place.id}>
      <span className="font-medium">{place.kind === 'heading' ? placeName({ ...place, text: shortened(place.text, 80) }, t) : placeName(place, t)}</span>
      {place.kind !== 'heading' && <>: {shortened(place.text, 200)}</>}
    </p>
  )
}

export interface AddSourceDialogProps {
  client: SourcesClient
  orgId: string
  projectId: string
  documentId: string
  /** The kinds that can be named here. */
  kinds: readonly AddKind[]
  /** Every place of the text, and the caret's. */
  places: readonly SourceAnchor[]
  place: string | null
  comments: readonly SpecCommentThread[]
  /** Another source is chosen for the place of this one, called `name`. */
  instead?: { id: string; name: string }
  onAdded(source: RequirementSource): void
  onClose(): void
}

export function AddSourceDialog({ client, orgId, projectId, documentId, kinds, places, place, comments, instead, onAdded, onClose }: AddSourceDialogProps) {
  const { t } = useTranslation()
  const first = places.find((p) => p.id === place)
  const [values, setValues] = useState<AddValues>(() => emptyValues(first ? exactAnchorId(first) : null, kinds[0]!))
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const change = (next: Partial<AddValues>) => {
    setProblem(null)
    setValues((current) => ({ ...current, ...next }))
  }
  const faults = tried ? checkAdd(values) : {}

  // a step that takes the place of another keeps the focus in the form
  const focusField = (field: AddField) => requestAnimationFrame(() => area.current?.querySelector<HTMLElement>(`[data-add-field="${field}"]`)?.focus())

  const submitter = useMemo(() => new Submitter((body: ReturnType<typeof bodyOf>, idempotencyKey) => client.call('specs.sources.create', { params: { orgId, documentId }, body }, { idempotencyKey })), [client, documentId, orgId])
  const submit = async () => {
    setTried(true)
    const missing = (Object.keys(checkAdd(values)) as AddField[])[0]
    if (missing) {
      focusField(missing)
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit({ ...bodyOf(values), ...(instead ? { replaces: instead.id } : {}) })
    if (outcome.kind === 'busy') return
    setBusy(false)
    if (outcome.kind === 'done') onAdded(outcome.value)
    else setProblem(sourceProblem(outcome.error))
  }

  return (
    <SettingsDialog
      name="add-source"
      title={t(instead ? 'specs.sources.replace.heading' : 'specs.sources.add.heading')}
      description={instead ? t('specs.sources.replace.description', { name: instead.name }) : t('specs.sources.add.description')}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>
            {t('specs.project.cancel')}
          </SecondaryButton>
          <PrimaryButton type="submit" aria-disabled={busy || undefined} data-add-submit="">
            {t(instead ? (busy ? 'specs.sources.replace.saving' : 'specs.sources.replace.submit') : busy ? 'specs.sources.add.adding' : 'specs.sources.add.submit')}
          </PrimaryButton>
        </>
      }
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        {instead ? <PlaceLine place={first} /> : <PlaceField values={values} places={places} faults={faults} change={change} />}
        <SourceTarget client={client} orgId={orgId} projectId={projectId} comments={comments} values={values} kinds={kinds} faults={faults} focusField={focusField} change={change} />
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}
