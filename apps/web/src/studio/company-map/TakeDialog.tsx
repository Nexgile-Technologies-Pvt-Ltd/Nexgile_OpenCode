/**
 * What a project gets from the company map, before anybody takes it (CMP-5): the entries that somebody chose with everything that they name, or every newer text of its copies. It says what is
 * different, which tests would give another result and what the check would find, and asks for what only a person can say. Where the project and the map both changed a place, nothing is chosen
 * for the person, and nothing is taken before they said it.
 */
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioSaved, StudioSharedKey, StudioTakeDecision, StudioTakeEffect } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { BothChanged, type BothSides } from '../changes/BothChanged'
import { Problem, Reading } from '../changes/parts'
import { useKeptAnswer, useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { entryName, kindWord, ownerWords } from '../ontology/entry-name'
import { FIELD } from '../release/parts'
import { PART } from '../ontology/entry-changes'
import { Refused } from '../skills/parts'
import { Changed, Entry, Lines, useFolded } from './parts'
import { NOTHING_SAID, saidBody, useTake, type Said } from './use-project-map'
import { companyMapProblem, counted, inPartWords, takeWords, testWords, versionInText } from './words'

const SIDES: BothSides = [['theirs', 'studio.companyMap.both.project'], ['mine', 'studio.companyMap.both.map']]
type Taken = StudioTakeEffect['entries'][number]
/** With its entry as it was when the service asked about it: what is different stands there also after somebody has said which text stays. */
type Place = StudioTakeEffect['conflicts'][number] & { entry: Taken | undefined }
/** The project has an entry of its own with the same name: one of the two stays as a whole. */
const isWhole = ({ path }: Pick<Place, 'path'>): boolean => path.length === 0
const isOf = ({ kind, id }: Pick<Taken, 'kind' | 'id'>, file: string): boolean => file.endsWith(`/${PART[kind]}/${id}.yaml`)
const placeOf = ({ file, path, what, nth }: Pick<Place, 'file' | 'path' | 'what' | 'nth'>): string => JSON.stringify([file, path, what, nth ?? 1])

export interface TakeDialogProps {
  client: StudioClient
  project: { id: string; title: string }
  /** What somebody chose. Null: every copy of which the map has a newer text. */
  keys: readonly StudioSharedKey[] | null
  mayTake: boolean
  onClose(): void
  /** To what stood there before, such as the list in which they chose. */
  onBack?(): void
  onTaken(saved: StudioSaved, effect: StudioTakeEffect): void
}

export function TakeDialog({ client, project, keys, mayTake, onClose, onBack, onTaken }: TakeDialogProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [said, setSaid] = useState<Said>(NOTHING_SAID)
  /** Every place that the service has asked about, and what the person says. It is asked with all of them or with none. */
  const [takes, setTakes] = useState<ReadonlyMap<string, 'here' | 'map'>>(new Map())
  const [isMissing, setMissing] = useState(false)
  const asked = JSON.stringify({ entries: (keys ?? []).map(({ kind, id: name }) => ({ kind, id: name })), ...saidBody(said) })
  const read = useRead(useCallback((signal: AbortSignal) => client.call('studio.companyMap.effect', { params: { orgId, projectId: project.id }, body: JSON.parse(asked) }, { signal }), [client, orgId, project.id, asked]))
  const { value: effect, error } = useKeptAnswer(read)
  const places = useRef(new Map<string, Place>())
  for (const place of effect?.conflicts ?? []) places.current.set(placeOf(place), { ...place, entry: effect!.entries.find((one) => isOf(one, place.file)) })
  const both = [...places.current]
  const open = both.filter(([name]) => !takes.has(name))
  /** What was shown when the service said that it is not so any more: nobody takes that. */
  const [old, setOld] = useState<StudioTakeEffect | null>(null)
  const { busy, error: refused, take } = useTake(client, { orgId, projectId: project.id }, onTaken, () => {
    setOld(effect)
    // another text, or another version of the project: the places are other ones too
    places.current.clear()
    setTakes(new Map())
    setSaid((now) => ({ ...now, decisions: [] }))
    read.again()
  })
  const decide = (names: readonly string[], one: 'here' | 'map') => {
    const next = new Map([...takes, ...names.map((name) => [name, one] as const)])
    setTakes(next)
    setMissing(false)
    if (both.every(([name]) => next.has(name))) setSaid((now) => ({ ...now, decisions: both.map(([name, { file, path, what, nth }]): StudioTakeDecision => ({ file, path, what, ...(nth !== undefined && { nth }), take: next.get(name)! })) }))
  }
  const changes = effect?.entries.filter(({ becomes }) => becomes !== 'same' && becomes !== 'kept') ?? []
  const isNothing = effect !== null && changes.length === 0 && both.length === 0
  const canTake = mayTake && effect !== null && effect !== old && (changes.length > 0 || both.length > 0)
  const send = () => {
    if (!canTake) return
    setMissing(open.length > 0)
    if (open.length === 0) take(effect, said, keys === null)
  }
  const inPart = effect && inPartWords(t, effect.entries)
  const map = effect?.map ?? null
  const title = keys !== null ? t('studio.companyMap.take.title') : map === null ? t('studio.companyMap.take.titleNewer') : mayTake ? takeWords(t, map) : t('studio.companyMap.take.titleToRead', { version: versionInText(t, map) })
  return (
    <SettingsDialog
      name="take-from-map" title={title} wide="lg" scrollBody steady busy={busy} onClose={onClose} onSubmit={send}
      description={<p dir="auto" className="wrap-anywhere">{t('studio.companyMap.take.into', { project: written(project.title) })}</p>}
      actions={
        <>
          {onBack && <SecondaryButton onClick={onBack} disabled={busy} className="me-auto" data-take-back="">{t('studio.companyMap.back')}</SecondaryButton>}
          <SecondaryButton onClick={onClose} disabled={busy}>{t(mayTake ? 'common.cancel' : 'common.close')}</SecondaryButton>
          {mayTake && (
            <PrimaryButton type="submit" disabled={busy || !canTake} data-take-from-map="">
              {t(busy ? 'studio.companyMap.take.taking' : 'studio.companyMap.take.button')}
            </PrimaryButton>
          )}
        </>
      }
    >
      {!effect && error === null && <Reading text={t('studio.companyMap.effect.reading')} />}
      {error !== null && (companyMapProblem(t, error).isRefusal ? <Refused error={error} problemOf={companyMapProblem} /> : <Problem error={error} reading={read.reading} onRetry={read.again} />)}
      {effect && (
        <div className="flex min-w-0 flex-col gap-5" data-map-effect={changes.length} data-ready={read.reading ? undefined : ''}>
          {isNothing && effect.refused.length === 0 && <p className="text-label-sm" data-take-nothing="">{t('studio.companyMap.effect.nothing')}</p>}
          <NotTaken refused={effect.refused} isChosen={keys !== null} />
          {inPart !== null && <Notice tone="info"><p dir="auto" className="wrap-anywhere" data-take-part="">{inPart}</p></Notice>}
          <WhatComes entries={changes.filter((one) => !both.some(([, place]) => isWhole(place) && isOf(one, place.file)))} />
          {both.length > 0 && (
            <Both
              places={both} takes={takes} missing={isMissing && open.length > 0 ? `${id}-missing` : null} disabled={busy || !mayTake} onTake={decide}
            />
          )}
          <Sources sources={effect.sources} said={said} disabled={busy || !mayTake} onSaid={(connections) => setSaid((now) => ({ ...now, connections }))} />
          {effect.rows.tables > 0 && mayTake && (
            <div className="flex min-w-0 flex-col gap-1" data-take-rows={effect.rows.tables}>
              <label htmlFor={`${id}-rows`} className="text-label-sm font-medium">{t('studio.companyMap.rows.label', counted(effect.rows.tables))}</label>
              <p id={`${id}-rows-hint`} className="text-label-sm text-secondary">{effect.rows.own.length === 0 ? t('studio.companyMap.rows.hint') : t('studio.companyMap.rows.own', { sources: formatList(effect.rows.own.map((name) => written(name))) })}</p>
              <select
                id={`${id}-rows`} aria-describedby={`${id}-rows-hint`} value={said.rowsFor ?? ''} disabled={busy} className={`${FIELD} min-h-9 max-w-full self-start pointer-coarse:min-h-11`} data-rows-for=""
                onChange={({ target: { value } }) => setSaid((now) => ({ ...now, rowsFor: value === '' ? null : value }))}
              >
                <option value="">{t('studio.companyMap.rows.nobody')}</option>
                {effect.rows.roles.map((role) => <option key={role} value={role}>{ownerWords(t, role)}</option>)}
              </select>
            </div>
          )}
          {effect.readers.closed.length > 0 && (
            <Notice tone="info"><p data-take-readers={effect.readers.people}>{t('studio.companyMap.readers', { ...counted(effect.readers.people), sources: formatList(effect.readers.closed.map((name) => written(name))) })}</p></Notice>
          )}
          {effect.withoutPaper > 0 && <Notice tone="info"><p data-take-paper={effect.withoutPaper}>{t('studio.companyMap.withoutPaper', counted(effect.withoutPaper))}</p></Notice>}
          <Tests tests={effect.tests} />
          {effect.findings.length > 0 && (
            <Lines name="findings" title={t('studio.companyMap.findings', counted(effect.findings.length + effect.moreFindings))} more={effect.moreFindings}>
              {effect.findings.map(({ file, message }) => t('studio.companyMap.finding', { file: written(file), message: written(message) }))}
            </Lines>
          )}
          {changes.some(({ approveAgain }) => approveAgain) && <p className="text-label-sm text-secondary" data-take-approve="">{t('studio.companyMap.approveAgain', counted(changes.filter(({ approveAgain }) => approveAgain).length))}</p>}
        </div>
      )}
      <Refused error={refused} problemOf={companyMapProblem} />
    </SettingsDialog>
  )
}

function NotTaken({ refused, isChosen }: { refused: StudioTakeEffect['refused']; isChosen: boolean }) {
  const { t } = useTranslation()
  if (refused.length === 0) return null
  return (
    <Notice tone="info">
      <p className="font-medium" data-take-refused={refused.length}>{t(isChosen ? 'studio.companyMap.notTaken.title' : 'studio.companyMap.notTaken.titleNewer')}</p>
      <ul role="list" className="ms-4 mt-1 list-disc">
        {refused.slice(0, 20).map((one) => <li key={`${one.kind}/${one.id}`} dir="auto" className="wrap-anywhere" data-not-taken={one.why}>{t(`studio.companyMap.notTaken.${one.why}`, { name: entryName({ title: one.title, id: one.id }) })}</li>)}
        {refused.length > 20 && <li>{t('studio.asFile.more', counted(refused.length - 20))}</li>}
      </ul>
    </Notice>
  )
}

/** What is different, and what comes along because another entry names it. */
function WhatComes({ entries }: { entries: StudioTakeEffect['entries'] }) {
  const { t } = useTranslation()
  const [different, along, added] = useMemo(() => [
    entries.filter(({ becomes }) => becomes !== 'new'), entries.filter(({ becomes, chosen }) => becomes === 'new' && !chosen), entries.filter(({ becomes, chosen }) => becomes === 'new' && chosen),
  ], [entries])
  const [shown, more, list] = useFolded(different)
  return (
    <>
      {different.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2" aria-label={t('studio.companyMap.effect.different')} data-take-different={different.length}>
          <h3 className="text-label font-semibold">{t('studio.companyMap.effect.different')}</h3>
          <ul ref={list} role="list" className="flex min-w-0 flex-col divide-y divide-border">
            {shown.map((entry) => (
              <li key={`${entry.kind}/${entry.id}`} className="flex min-w-0 flex-col gap-1.5 py-3 outline-none" data-take-entry={`${entry.kind}/${entry.id}`} data-take-becomes={entry.becomes}>
                <Entry of={entry} />
                {entry.becomes === 'joined' && <p className="text-label-sm text-secondary">{t('studio.companyMap.effect.joined')}</p>}
                {entry.becomes === 'conflict' ? <p className="text-label-sm">{t('studio.companyMap.effect.conflict')}</p> : <Changed of={entry} />}
              </li>
            ))}
          </ul>
          {more}
        </section>
      )}
      <Coming name="new" title={t('studio.companyMap.effect.new')} entries={added} />
      <Coming name="along" title={t('studio.companyMap.effect.along')} about={t('studio.companyMap.effect.alongAbout')} entries={along} />
    </>
  )
}
function Coming({ name, title, about, entries }: { name: string; title: string; about?: string; entries: StudioTakeEffect['entries'] }) {
  const [shown, more, list] = useFolded(entries)
  if (entries.length === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={title} data-take-coming={name} data-take-count={entries.length}>
      <h3 className="text-label font-semibold">{title}</h3>
      {about !== undefined && <p className="text-label-sm text-secondary">{about}</p>}
      <ul ref={list} role="list" className="flex min-w-0 flex-col gap-1.5">{shown.map((entry) => <li key={`${entry.kind}/${entry.id}`} className="min-w-0 outline-none" data-take-entry={`${entry.kind}/${entry.id}`} data-take-becomes={entry.becomes}><Entry of={entry} /></li>)}</ul>
      {more}
    </section>
  )
}

/** Every place that both changed, under the name of its entry. */
function Both({ places, takes, missing, disabled, onTake }: {
  places: ReadonlyArray<[string, Place]>; takes: ReadonlyMap<string, 'here' | 'map'>; missing: string | null; disabled: boolean; onTake(names: readonly string[], take: 'here' | 'map'): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const files = [...Map.groupBy(places, ([, { file }]) => file)]
  const own = places.filter(([, place]) => isWhole(place)).length
  const title = t(own === places.length ? 'studio.companyMap.both.titleOwn' : 'studio.companyMap.both.title')
  const choice = (name: string, label: string) => (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 text-label-sm" disabled={disabled} aria-describedby={missing !== null && !takes.has(name) ? missing : undefined}>
      <legend className="sr-only">{label}</legend>
      {(['here', 'map'] as const).map((one) => (
        <label key={one} className="flex min-h-7 items-center gap-1.5 pointer-coarse:min-h-11">
          <input type="radio" name={`${id} ${name}`} checked={takes.get(name) === one} onChange={() => onTake([name], one)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-both-take={one} />
          {t(one === 'here' ? 'studio.companyMap.both.keep' : 'studio.companyMap.both.replace')}
        </label>
      ))}
    </fieldset>
  )
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={title} data-take-both={places.length}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-label font-semibold">{title}</h3>
        {places.length > own && <p className="text-label-sm text-secondary">{t('studio.companyMap.both.about', counted(places.length - own))}</p>}
        {own > 0 && <p className="text-label-sm text-secondary">{t('studio.companyMap.both.aboutOwn', counted(own))}</p>}
      </div>
      {places.length > 1 && !disabled && (
        <p className="flex min-w-0 flex-wrap gap-2">
          <SecondaryButton onClick={() => onTake(places.map(([name]) => name), 'here')} data-both-all="here">{t('studio.companyMap.both.keepAll')}</SecondaryButton>
          <SecondaryButton onClick={() => onTake(places.map(([name]) => name), 'map')} data-both-all="map">{t('studio.companyMap.both.replaceAll')}</SecondaryButton>
        </p>
      )}
      <ul role="list" className="flex min-w-0 flex-col gap-3">
        {files.map(([file, all]) => {
          const entry = all[0]![1].entry
          const name = entry ? entryName(entry) : file
          return (
            <li key={file} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-3" data-both-file={file}>
              <h4 dir="auto" className="text-label-sm font-semibold wrap-anywhere">{name}{entry && <span className="font-normal text-secondary"> {kindWord(t, entry.kind)}</span>}</h4>
              <ul role="list" className="flex min-w-0 flex-col gap-4">
                {all.map(([place, conflict]) => (
                  <li key={place} className="flex min-w-0 flex-col gap-2" data-both-place={conflict.path.join('.')}>
                    {isWhole(conflict) && entry
                      ? <><p className="text-label-sm">{t('studio.companyMap.both.instead')}</p><Changed of={entry} /></>
                      : <ul role="list"><BothChanged conflict={conflict} sides={SIDES} /></ul>}
                    {choice(place, t('studio.companyMap.both.of', { name, place: conflict.path.length === 0 ? t('studio.git.conflict.wholeFile') : conflict.path.join(', ') }))}
                  </li>
                ))}
              </ul>
            </li>
          )
        })}
      </ul>
      {missing !== null && <p id={missing} role="alert" className="text-label-sm text-destructive" data-both-missing="">{t('studio.companyMap.both.missing')}</p>}
    </section>
  )
}

const NAME = /^[a-z][a-z0-9-]{0,63}$/
/** How the project calls the sources of the map. The name of one that is new can be changed here, and its rights and its password come from whoever runs the project. */
function Sources({ sources, said, disabled, onSaid }: { sources: StudioTakeEffect['sources']; said: Said; disabled: boolean; onSaid(connections: Record<string, string>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const fresh = sources.filter(({ key, is }) => is === 'new' || Object.hasOwn(said.connections, key))
  if (fresh.length === 0) return null
  const put = (key: string, name: string, was: string) => {
    if (!NAME.test(name) || name === was) return
    onSaid({ ...said.connections, [key]: name })
  }
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={t('studio.companyMap.sources.title', counted(fresh.length))} data-take-sources={fresh.length}>
      <h3 className="text-label font-semibold">{t('studio.companyMap.sources.title', counted(fresh.length))}</h3>
      <p className="text-label-sm text-secondary">{t('studio.companyMap.sources.about')}</p>
      {fresh.map(({ key, name, connection, is }) => {
        const value = typed[key] ?? connection
        const isWrong = !NAME.test(value)
        return (
          <div key={key} className="flex min-w-0 flex-col gap-1" data-take-source={key}>
            <label htmlFor={`${id}-${key}`} className="text-label-sm font-medium wrap-anywhere">{t('studio.companyMap.sources.name', { source: written(name) })}</label>
            <input
              id={`${id}-${key}`} type="text" enterKeyHint="done" dir="ltr" value={value} maxLength={64} autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={disabled} aria-invalid={isWrong || undefined} aria-describedby={`${id}-${key}-hint`}
              className={`${FIELD} min-h-9 w-full max-w-sm font-mono pointer-coarse:min-h-11`} data-connection-name={key}
              onChange={({ target }) => setTyped((now) => ({ ...now, [key]: target.value }))} onBlur={() => put(key, value, connection)}
              // the name goes with the press
              onKeyDown={(event) => { if (event.key === 'Enter') put(key, value, connection) }}
            />
            <p id={`${id}-${key}-hint`} className={`text-label-sm ${isWrong ? 'text-destructive' : 'text-secondary'}`} role={isWrong ? 'alert' : undefined}>
              {isWrong ? t('studio.companyMap.sources.wrong') : t(is === 'there' ? 'studio.companyMap.sources.there' : 'studio.companyMap.sources.new')}
            </p>
          </div>
        )
      })}
    </section>
  )
}

function Tests({ tests }: { tests: StudioTakeEffect['tests'] }) {
  const { t } = useTranslation()
  if (tests.count === 0) return null
  const sides = ({ title, by, before, after }: StudioTakeEffect['tests']['other'][number]['numbers'][number]): string => {
    const none = t('studio.companyMap.tests.none')
    const values = { name: written(title), before: written(before ?? none), after: written(after ?? none) }
    return by === null ? t('studio.companyMap.tests.number', values) : t('studio.companyMap.tests.numberBy', { ...values, field: written(by) })
  }
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={t('studio.companyMap.tests.title')} data-take-tests={tests.otherCount} data-take-unsure={tests.unsureCount}>
      <h3 className="text-label font-semibold">{t('studio.companyMap.tests.title')}</h3>
      <p className="text-label-sm">{testWords(t, tests)}</p>
      {tests.other.length > 0 && <Lines name="other" more={tests.otherCount - tests.other.length}>{tests.other.map(({ title, numbers }) => [written(title), ...numbers.slice(0, 3).map(sides)].join(' · '))}</Lines>}
      {tests.unsure.length > 0 && <Lines name="unsure" title={t('studio.companyMap.tests.lookAt')} more={tests.unsureCount - tests.unsure.length}>{tests.unsure.map(({ title }) => written(title))}</Lines>}
    </section>
  )
}
