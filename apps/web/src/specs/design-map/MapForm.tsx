/**
 * The forms of the map (MAP-2): a new part or piece, a new arrow, and other words of a box. Each writes one thing into the design document it
 * belongs to (`specs.designMap.change`): by whoever may edit that document as an edit, by others as a suggestion. What the
 * map does not take is said at the field it is about.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DESIGN_MAP_KINDS, DESIGN_MAP_LIMITS, type DesignMap, type DesignMapBox, type DesignMapChangeInput, type DesignMapChanged, type DesignMapKind } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reasonOf } from '../../shell/errors'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { ownNameOf } from './map-twins'
import { KIND_KEYS } from './map-words'
import { compareNames } from '../by-name'

/** What the form is for, with what the person came from. */
export type MapFormOf = { what: 'part' } | { what: 'piece'; partOf: string | null } | { what: 'words'; box: DesignMapBox } | { what: 'arrow'; from: string | null }

type Field = 'name' | 'line' | 'to'
interface Values {
  name: string
  line: string
  kind: DesignMapKind
  /** '' for a piece that several share, and for a job that runs by itself. */
  partOf: string
  from: string
  to: string
  word: string
}

const PIECE_KINDS = ['piece', 'job'] as const
const PART_KINDS = DESIGN_MAP_KINDS.filter((kind) => kind !== 'piece')
const TITLE_KEYS: Readonly<Record<MapFormOf['what'], string>> = { part: 'specs.designMap.form.part', piece: 'specs.designMap.form.piece', words: 'specs.designMap.form.words', arrow: 'specs.designMap.form.arrow' }

/** What the platform refuses with a reason (`REASONS` of its `change.ts`), at the field it is about. */
const REFUSED: Readonly<Record<string, { key: string; field: Field }>> = {
  there_already: { key: 'specs.designMap.form.thereAlready', field: 'name' },
  waiting: { key: 'specs.designMap.form.waiting', field: 'name' },
  arrow_there_already: { key: 'specs.designMap.form.arrowThere', field: 'to' },
  inside: { key: 'specs.designMap.form.inside', field: 'to' },
  no_change: { key: 'specs.designMap.form.noChange', field: 'line' },
  name_in_list: { key: 'specs.designMap.form.nameInList', field: 'name' },
  words_in_sheet: { key: 'specs.designMap.form.wordsInSheet', field: 'line' },
  line_in_text: { key: 'specs.designMap.form.lineInText', field: 'line' },
  being_changed: { key: 'specs.designMap.form.beingChanged', field: 'line' },
}

/** The field that shows it: an arrow has no name and no line, and the name of some boxes is not changed here. */
export const fieldFor = (of: MapFormOf, field: Field): Field => (of.what === 'arrow' ? 'to' : of.what === 'words' && !of.box.changes.includes('name') ? 'line' : field)

export function firstValues(of: MapFormOf): Values {
  const empty: Values = { name: '', line: '', kind: of.what === 'piece' ? 'piece' : 'service', partOf: '', from: '', to: '', word: '' }
  if (of.what === 'piece') return { ...empty, partOf: of.partOf ?? '' }
  if (of.what === 'arrow') return { ...empty, from: of.from ?? '' }
  return of.what === 'words' ? { ...empty, name: ownNameOf(of.box), line: of.box.line ?? '' } : empty
}

/** The map has only the beginning of a long sentence: what is written here stands in its document in place of the whole one. */
export const isLineCut = (of: MapFormOf): boolean => of.what === 'words' && of.box.changes.includes('line') && of.box.line !== null && of.box.line.length > DESIGN_MAP_LIMITS.lineChars / 2 && of.box.line.endsWith('…')

/** What is missing before it is sent. */
export function faultOf(of: MapFormOf, values: Values): { field: Field; key: string } | null {
  if (of.what === 'arrow') return values.from && values.to ? null : { field: 'to', key: 'specs.designMap.form.bothEnds' }
  if (!values.name.trim()) return { field: 'name', key: 'specs.designMap.form.nameRequired' }
  const line = values.line.trim()
  if (isLineCut(of) && of.what === 'words' && line !== of.box.line && line.endsWith('…')) return { field: 'line', key: 'specs.designMap.form.lineEnd' }
  return changeOf(of, values) === null ? { field: 'line', key: 'specs.designMap.form.noChange' } : null
}

/** What is sent; null when nothing of it would change. */
export function changeOf(of: MapFormOf, values: Values): DesignMapChangeInput | null {
  const [name, line, word] = [values.name, values.line, values.word].map((v) => v.trim()) as [string, string, string]
  if (of.what === 'arrow') return { what: 'arrow', from: values.from, to: values.to, word: word || null }
  if (of.what !== 'words') return { what: 'box', name, kind: values.kind, line: line || null, partOf: of.what === 'piece' && values.partOf ? values.partOf : null }
  const [isName, isLine] = [of.box.changes.includes('name') && name !== ownNameOf(of.box), of.box.changes.includes('line') && line !== (of.box.line ?? '')]
  return isName || isLine ? { what: 'words', box: of.box.id, ...(isName ? { name } : {}), ...(isLine ? { line: line || null } : {}) } : null
}

export interface MapFormProps {
  of: MapFormOf
  orgId: string
  projectId: string
  client: Pick<SpecsClient, 'call'>
  system: DesignMap
  onClose(): void
  onDone(answer: DesignMapChanged): void
}

const FIELD = 'h-9 w-full min-w-0 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-11'

export function MapForm({ of, orgId, projectId, client, system, onClose, onDone }: MapFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [values, setValues] = useState(() => firstValues(of))
  const [fault, setFault] = useState<{ field: Field; key: string } | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [isSending, setSending] = useState(false)
  const isThere = useRef(true)
  useEffect(() => {
    isThere.current = true
    return () => {
      isThere.current = false
    }
  }, [])
  const submitter = useMemo(() => new Submitter<DesignMapChangeInput, DesignMapChanged>((body, idempotencyKey) => client.call('specs.designMap.change', { params: { orgId, projectId }, body }, { idempotencyKey })), [client, orgId, projectId])

  const set = (next: Partial<Values>) => {
    setFault(null)
    setValues((was) => ({ ...was, ...next }))
  }
  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setProblem(null)
    const missing = faultOf(of, values)
    const change = changeOf(of, values)
    setFault(missing)
    if (missing || !change) return
    setSending(true)
    const outcome = await submitter.submit(change)
    if (!isThere.current) return
    setSending(false)
    if (outcome.kind === 'done') return onDone(outcome.value)
    if (outcome.kind !== 'failed') return
    const refused = REFUSED[reasonOf(outcome.error) ?? '']
    const failed = specsProblem(outcome.error)
    if (refused) setFault({ key: refused.key, field: fieldFor(of, refused.field) })
    // of a document with a text of its own the name is its title, which only an editor changes
    else if (failed.notAllowed && change.what === 'words' && change.name !== undefined) setFault({ field: 'name', key: 'specs.designMap.form.nameTakesEditor' })
    else setProblem(failed.gone ? { ...failed, key: 'specs.designMap.form.gone' } : failed)
  }

  const errorOf = (field: Field) => fault?.field === field && <p id={`${id}-${field}-error`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-map-form-fault={field}>{t(fault.key)}</p>
  const aria = (field: Field) => (fault?.field === field ? { 'aria-invalid': true, 'aria-describedby': `${id}-${field}-error` } as const : {})
  const text = (field: 'name' | 'line' | 'word', label: string, max: number, hint?: ReactNode) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${field}`} className="text-label-sm font-medium">{label}</label>
      <input id={`${id}-${field}`} value={values[field]} maxLength={max} dir="auto" autoComplete="off" readOnly={isSending} onChange={(event) => set({ [field]: event.target.value })} className={FIELD} data-map-form-field={field} {...(field === 'word' ? {} : aria(field))} />
      {hint}
      {field !== 'word' && errorOf(field)}
    </div>
  )
  const choice = (field: 'kind' | 'partOf' | 'from' | 'to', label: string, options: ReadonlyArray<{ value: string; words: string }>) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${field}`} className="text-label-sm font-medium">{label}</label>
      <select id={`${id}-${field}`} value={values[field]} disabled={isSending} onChange={(event) => set({ [field]: event.target.value })} className={FIELD} data-map-form-field={field} {...(field === 'to' ? aria('to') : {})}>
        {options.map(({ value, words }) => <option key={value} value={value}>{words}</option>)}
      </select>
      {field === 'to' && errorOf('to')}
    </div>
  )
  const parts = system.boxes.filter((box) => box.level === 'part')
  const partName = (box: DesignMapBox) => system.boxes.find((b) => b.id === box.parent)?.name
  /** Every box with the part it is in, since two parts can have pieces with the same name. */
  const ends = useMemo(() => [
    { value: '', words: t('specs.designMap.form.choose') },
    ...system.boxes.map((box) => ({ value: box.id, words: box.parent === null ? box.name : t('specs.designMap.form.inPart', { name: box.name, part: partName(box) ?? '' }) })).sort((a, b) => compareNames(a.words, b.words)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `partName` reads the system only
  ], [system, t])

  return (
    <SettingsDialog
      name={`design-map-${of.what}`}
      title={t(TITLE_KEYS[of.what])}
      busy={isSending}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isSending}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isSending} data-map-form-send="">{t(isSending ? 'specs.designMap.form.sending' : 'specs.designMap.form.send')}</PrimaryButton>
        </>
      }
    >
      {of.what === 'arrow' ? (
        <>
          {choice('from', t('specs.designMap.form.from'), ends)}
          {choice('to', t('specs.designMap.form.to'), ends)}
          {text('word', t('specs.designMap.form.word'), DESIGN_MAP_LIMITS.wordChars, <p className="text-label-sm text-foreground/70">{t('specs.designMap.form.wordHint')}</p>)}
        </>
      ) : (
        <>
          {(of.what !== 'words' || of.box.changes.includes('name')) && text('name', t('specs.designMap.form.name'), DESIGN_MAP_LIMITS.nameChars)}
          {of.what !== 'words' && choice('kind', t('specs.designMap.form.kind'), (of.what === 'piece' ? PIECE_KINDS : PART_KINDS).map((kind) => ({ value: kind, words: t(KIND_KEYS[kind]) })))}
          {of.what === 'piece' && choice('partOf', t('specs.designMap.form.partOf'), [{ value: '', words: t(values.kind === 'job' ? 'specs.designMap.form.byItself' : 'specs.designMap.form.shared') }, ...parts.map((box) => ({ value: box.id, words: box.name }))])}
          {(of.what !== 'words' || of.box.changes.includes('line')) && text('line', t('specs.designMap.form.line'), DESIGN_MAP_LIMITS.lineChars, <p className="text-label-sm text-foreground/70" data-map-form-line-hint={isLineCut(of) ? 'cut' : ''}>{t(isLineCut(of) ? 'specs.designMap.form.lineCut' : 'specs.designMap.form.lineHint')}</p>)}
          {of.what === 'words' && !of.box.changes.includes('line') && errorOf('line')}
        </>
      )}
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void submit() : undefined} retrying={isSending} />
    </SettingsDialog>
  )
}
