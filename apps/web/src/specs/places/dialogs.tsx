/**
 * RPL-7: the forms of the page of the places: a state for the chosen cells, places to add, their group, their name, what
 * they are called, a place that goes, and the export.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PLACE_LIMITS, PLACE_STATES, type Places, type PlaceState, type PlatformClient } from '@nexgile/platform-client'
import { PLACE_DAY } from '@nexgile/spec-model/places'
import { serverNow } from '../../server-clock'
import { unlessGone } from '../specs-errors'
import { formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useLastLook } from '../components/last-look'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useLastWords } from '../hooks/last-words'
import { useRequestKey } from '../hooks/useRequestKey'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { insidePlace } from '../inside'
import { useOpened } from '../../shell/opened'
import { describedBy, Field } from '../parity/parts'
import { spreadsheetQuery } from '../spreadsheet'
import { stateLook, StateSign } from './Matrix'
import { EXPLAIN_KEYS, FIRST_DAY, namesToAdd, placeName, placesProblem, sinceFault, todayOf, wheresOf, type Chosen, type Column, type PlaceProblem, type Where } from './model'

export interface ProjectParams {
  orgId: string
  projectId: string
}
interface DialogProps {
  client: SpecsClient
  params: ProjectParams
  onClose(): void
  /** What the page shows is no longer what is there: it reads it again, and the form stays with what was typed. */
  onStale(): void
  onSaved(places: Places): void
}

/** One request at a time, its problem kept for the place that asked, and said over the page when that is gone (`last-words.ts`). */
export function useSend(onStale: () => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PlaceProblem | null>(null)
  const running = useRef(false)
  const { open, failed } = useLastWords()
  const { t } = useTranslation()
  async function send(action: () => Promise<void>, names?: readonly string[]) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    failed(null)
    try {
      await action()
    } catch (error) {
      const found = placesProblem(error, names && { names, t })
      if (open.current) setProblem(found)
      failed(found, error)
      if (found.stale) onStale()
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, send }
}

function Buttons({ busy, onClose, children }: { busy: boolean; onClose(): void; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      {children}
    </>
  )
}
const Save = ({ busy, children }: { busy: boolean; children: ReactNode }) => {
  const { t } = useTranslation()
  return <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-places-save="">{busy ? t('specs.parity.form.saving') : children}</PrimaryButton>
}

// ---- a state for the chosen cells ----

export function StateDialog({ client, params, chosen, columns, state: now, since, onClose, onStale, onSaved }: DialogProps & { chosen: Chosen; /** Every place of the project. */ columns: readonly Column[]; /** The one state all chosen cells have. */ state: PlaceState | null; since: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const [today] = useState(() => todayOf(new Date(serverNow())))
  // the state they have, to change its day; from "not yet" the next one is live
  const [state, setState] = useState<PlaceState>(now === null || now === 'not_yet' ? 'live' : now)
  const [day, setDay] = useState(since ?? today)
  // the day a person typed stays; another state began today unless they say so
  const typed = useRef(false)
  const choose = (next: PlaceState) => {
    setState(next)
    if (!typed.current) setDay(next === now ? (since ?? today) : today)
  }
  const [touched, setTouched] = useState(false)
  const wheres = wheresOf(chosen, columns)
  const whereWords = (w: Where) => {
    const n = { count: w.places.length, formatted: formatNumber(w.places.length) }
    if (w.kind === 'all') return t('specs.places.set.whereAll', n)
    return w.kind === 'group' ? t('specs.places.set.whereGroup', { ...n, group: w.group }) : t('specs.places.set.whereChosen', { ...n, name: placeName(w.places[0]!.place, w.places[0]!.n + 1, t) })
  }
  const [where, setWhere] = useState('chosen')
  const places = (wheres.find((w) => w.value === where) ?? wheres[0]!).places
  const cells = chosen.features.length * places.length
  const needs = PLACE_DAY[state]
  const wrong = sinceFault(needs, day, today)
  const fault = wrong && t(wrong)

  const save = () =>
    send(async () => {
      onSaved(await client.call('specs.places.set', { params, body: { features: chosen.features.map((f) => f.id), places: places.map((c) => c.place.id), state, ...(needs !== 'none' && day ? { since: day } : {}) } }))
    })

  return (
    <SettingsDialog
      name="places-state"
      title={t('specs.places.set.title')}
      description={<p className="wrap-anywhere">{t('specs.places.set.what', { features: chosen.features.length === 1 ? chosen.features[0]!.title : t('specs.places.set.features', { count: chosen.features.length, formatted: formatNumber(chosen.features.length) }), places: places.length === 1 ? placeName(places[0]!.place, places[0]!.n + 1, t) : t('specs.places.changes.places', { count: places.length, formatted: formatNumber(places.length) }) })}</p>}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return document.getElementById(`${id}-since`)?.focus()
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose}><Save busy={busy}>{t('specs.places.set.save', { count: cells, formatted: formatNumber(cells) })}</Save></Buttons>}
    >
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.places.set.state')}</legend>
        {(['live', 'pilot', 'not_yet', 'off', 'not_planned'] as const satisfies readonly (typeof PLACE_STATES)[number][]).map((s) => (
          <label key={s} className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-label-sm hover:bg-foreground/5">
            <input type="radio" name={`${id}-state`} className="mt-1" value={s} checked={state === s} autoFocus={s === state} disabled={busy} onChange={() => choose(s)} data-places-state={s} />
            <span className="min-w-0">
              <span className={`inline-flex items-center gap-1 rounded px-1.5 ${stateLook(s)}`}><StateSign state={s} /></span>
              <span className="block text-foreground/70">{t(EXPLAIN_KEYS[s])}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {needs !== 'none' && (
        <Field id={`${id}-since`} label={t(needs === 'needed' ? 'specs.places.set.since' : 'specs.places.set.sinceOptional')} fault={touched || day !== '' ? fault : null}>
          <input id={`${id}-since`} type="date" min={FIRST_DAY} max={today} className={SPECS_FIELD} value={day} disabled={busy} onChange={(event) => { typed.current = true; setDay(event.target.value) }} aria-invalid={fault && (touched || day !== '') ? true : undefined} aria-describedby={describedBy(`${id}-since`, false, fault !== null && (touched || day !== ''))} data-places-since="" />
        </Field>
      )}
      {wheres.length > 1 && (
        <Field id={`${id}-where`} label={t('specs.places.set.where')}>
          <select id={`${id}-where`} className={`${SPECS_FIELD} max-w-full truncate`} value={where} disabled={busy} onChange={(event) => setWhere(event.target.value)} data-places-where="">
            {wheres.map((w) => <option key={w.value} value={w.value}>{whereWords(w)}</option>)}
          </select>
        </Field>
      )}
      <SpecsProblemNotice problem={touched && fault ? null : problem} />
    </SettingsDialog>
  )
}

// ---- places ----

const WORDS = ['specs.places.word.countries', 'specs.places.word.customers', 'specs.places.word.sites'] as const

function WordField({ id, value, busy, onChange }: { id: string; value: string; busy: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  return (
    <Field id={id} label={t('specs.places.word.label')} hint={t('specs.places.word.hint')}>
      <input id={id} className={SPECS_FIELD} maxLength={PLACE_LIMITS.wordChars} list={`${id}-list`} autoComplete="off" value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} aria-describedby={describedBy(id, true, false)} data-places-word="" />
      <datalist id={`${id}-list`}>{WORDS.map((w) => <option key={w} value={t(w)} />)}</datalist>
    </Field>
  )
}
function GroupField({ id, value, groups, busy, autoFocus, onChange }: { id: string; value: string; groups: readonly string[]; busy: boolean; autoFocus?: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  return (
    <Field id={id} label={t('specs.places.group.label')} hint={t('specs.places.group.hint')}>
      <input id={id} autoFocus={autoFocus} className={SPECS_FIELD} maxLength={PLACE_LIMITS.groupChars} list={`${id}-list`} autoComplete="off" value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} aria-describedby={describedBy(id, true, false)} data-places-group-name="" />
      <datalist id={`${id}-list`}>{groups.map((g) => <option key={g} value={g} />)}</datalist>
    </Field>
  )
}
const groupNames = (places: Places['places']) => [...new Set(places.flatMap((p) => p.group ?? []))]

export function AddDialog({ client, params, places, onClose, onStale, onSaved }: DialogProps & { places: Places }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const keyFor = useRequestKey()
  const [text, setText] = useState('')
  const [group, setGroup] = useState('')
  const [first] = useState(places.places.length === 0)
  const [word, setWord] = useState('')
  const [touched, setTouched] = useState(false)
  const { names, fault } = namesToAdd(text, places.places)
  const sentence = !fault
    ? null
    : fault.kind === 'none'
      ? t('specs.places.add.none')
      : fault.kind === 'tooMany'
        ? t('specs.places.add.tooMany', { count: fault.room, formatted: formatNumber(fault.room) })
        : fault.kind === 'tooLong'
          ? t('specs.places.add.tooLong', { max: formatNumber(PLACE_LIMITS.nameChars), name: `${[...fault.name].slice(0, 40).join('')}…` })
          : fault.kind === 'exists'
            ? t('specs.places.add.exists', { names: fault.name })
            : t('specs.places.add.twice', { name: fault.name })
  const shown = touched ? sentence : null
  return (
    <SettingsDialog
      name="places-add"
      title={t('specs.places.add.title')}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return document.getElementById(`${id}-names`)?.focus()
        const body = { names, ...(group.trim() ? { group: group.trim() } : {}), ...(word.trim() ? { word: word.trim() } : {}) }
        void send(async () => onSaved(await client.call('specs.places.add', { params, body }, { idempotencyKey: keyFor(body) })), names)
      }}
      actions={<Buttons busy={busy} onClose={onClose}><Save busy={busy}>{names.length === 0 ? t('specs.places.add.button') : t('specs.places.add.save', { count: names.length, formatted: formatNumber(names.length) })}</Save></Buttons>}
    >
      {first && <WordField id={`${id}-word`} value={word} busy={busy} onChange={setWord} />}
      <Field id={`${id}-names`} label={t('specs.places.add.names')} hint={t('specs.places.add.namesHint', { max: formatNumber(PLACE_LIMITS.places) })} fault={shown}>
        <textarea id={`${id}-names`} rows={6} className={`${SPECS_FIELD} min-h-32 py-2`} value={text} disabled={busy} onChange={(event) => setText(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(`${id}-names`, true, shown !== null)} data-places-names="" />
      </Field>
      <GroupField id={`${id}-group`} value={group} groups={groupNames(places.places)} busy={busy} onChange={setGroup} />
      <SpecsProblemNotice problem={shown ? null : problem} />
    </SettingsDialog>
  )
}

export function GroupDialog({ client, params, places, chosen, onClose, onStale, onSaved }: DialogProps & { places: Places; chosen: readonly string[] }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  // the group they are all in already
  const [group, setGroup] = useState(() => {
    const now = new Set(places.places.filter((p) => chosen.includes(p.id)).map((p) => p.group ?? ''))
    return now.size === 1 ? [...now][0]! : ''
  })
  return (
    <SettingsDialog
      name="places-group"
      title={t('specs.places.group.title', { count: chosen.length, formatted: formatNumber(chosen.length) })}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void send(async () => onSaved(await client.call('specs.places.change', { params, body: { group: { places: [...chosen], name: group.trim() || null } } })))}
      actions={<Buttons busy={busy} onClose={onClose}><Save busy={busy}>{t('specs.places.group.save')}</Save></Buttons>}
    >
      <GroupField id={`${id}-group`} autoFocus value={group} groups={groupNames(places.places)} busy={busy} onChange={setGroup} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function WordDialog({ client, params, places, onClose, onStale, onSaved }: DialogProps & { places: Places }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const seen = useOpened({ word: places.word })
  const [word, setWord] = useState(places.word ?? '')
  return (
    <SettingsDialog
      name="places-word"
      title={t('specs.places.word.title')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        const next = word.trim() || null
        if (next === seen.opened.word) return onClose()
        void send(async () => onSaved(await seen.send((was) => client.call('specs.places.change', { params, body: { word: next, was } }))))
      }}
      actions={<Buttons busy={busy} onClose={onClose}><Save busy={busy}>{t('specs.parity.form.save')}</Save></Buttons>}
    >
      <WordField id={`${id}-word`} value={word} busy={busy} onChange={setWord} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function RenameDialog({ client, params, place, name: named, onClose, onStale, onSaved }: DialogProps & { place: string; name: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const seen = useOpened({ name: named })
  const [name, setName] = useState(named)
  const [touched, setTouched] = useState(false)
  const next = name.replace(/\s+/gu, ' ').trim()
  const fault = touched && next === '' ? t('specs.places.rename.missing') : null
  return (
    <SettingsDialog
      name="places-rename"
      title={t('specs.places.rename.title')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (next === '') return document.getElementById(`${id}-name`)?.focus()
        if (next === seen.opened.name) return onClose()
        void send(async () => onSaved(await seen.send((was) => client.call('specs.places.rename', { params: { ...params, placeId: place }, body: { name: next, was } }))), [next])
      }}
      actions={<Buttons busy={busy} onClose={onClose}><Save busy={busy}>{t('specs.parity.form.save')}</Save></Buttons>}
    >
      <Field id={`${id}-name`} label={t('specs.places.rename.name')} fault={fault}>
        <input id={`${id}-name`} autoFocus className={SPECS_FIELD} maxLength={PLACE_LIMITS.nameChars} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(`${id}-name`, false, fault !== null)} data-places-name="" />
      </Field>
      {/* what was wrong with another name says nothing of an empty one */}
      <SpecsProblemNotice problem={fault ? null : problem} />
    </SettingsDialog>
  )
}

export function DeleteDialog({ client, params, place, name, places, onClose, onStale, onSaved }: DialogProps & { place: string; name: string; places: Places }) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSend(onStale)
  const inside = (of: Places) => insidePlace(of, place)
  const read = async () => {
    const now = await client.call('specs.places.get', { params })
    return now.places.some((p) => p.id === place) ? now : null
  }
  const { seen, look, since } = useLastLook(places, read, inside)
  const states = inside(seen).parts.states ?? 0
  const remove = async () => {
    await look()
    const now = await unlessGone(client.call('specs.places.delete', { params: { ...params, placeId: place } }))
    if (now) return onSaved(now)
    onStale()
    onClose()
  }
  return (
    <SettingsDialog
      name="places-delete"
      title={t('specs.places.delete.title', { name })}
      description={<p>{t('specs.places.delete.text', { count: states, formatted: formatNumber(states) })}</p>}
      busy={busy}
      onClose={onClose}
      actions={
        <Buttons busy={busy} onClose={onClose}>
          <DangerButton disabled={busy} onClick={() => void send(remove)} data-places-delete-confirm="">{busy ? t('specs.parity.form.saving') : t('specs.places.delete.confirm')}</DangerButton>
        </Buttons>
      }
    >
      {since}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- the export ----

export function ExportDialog({ client, params, projectKey, named, onClose }: { client: Pick<PlatformClient, 'download'>; params: ProjectParams; projectKey: string; named: boolean; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(() => {})
  const [names, setNames] = useState(false)
  return (
    <SettingsDialog
      name="places-export"
      title={t('specs.places.export.title')}
      description={<p>{t('specs.places.export.text')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() =>
        void send(async () => {
          const res = await client.download('specs.places.export', { params, query: { names: names ? 'true' : 'false', ...spreadsheetQuery() } })
          saveBlobAs(await res.blob(), `${projectKey}-places.csv`)
          onClose()
        })
      }
      actions={<Buttons busy={busy} onClose={onClose}><Save busy={busy}>{t('specs.places.export.save')}</Save></Buttons>}
    >
      {named && (
        <label className="flex min-w-0 cursor-pointer items-start gap-2 text-label-sm">
          <input type="checkbox" className="mt-1" checked={names} disabled={busy} onChange={(event) => setNames(event.target.checked)} aria-describedby={`${id}-hint`} data-places-export-names="" />
          <span className="min-w-0">
            {t('specs.places.export.names')}
            <span id={`${id}-hint`} className="block text-foreground/70">{t('specs.places.export.namesHint')}</span>
          </span>
        </label>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** The state all chosen cells have, with its day when that is the same too. */
export const sameState = (states: ReadonlyArray<{ state: PlaceState; since: string | null }>): { state: PlaceState | null; since: string | null } => {
  const one = states[0]
  if (!one || states.some((s) => s.state !== one.state)) return { state: null, since: null }
  return { state: one.state, since: states.every((s) => s.since === one.since) ? one.since : null }
}
