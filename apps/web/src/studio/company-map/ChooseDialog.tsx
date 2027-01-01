/** What the company map has for a project (CMP-5): searched and chosen here, looked at and taken in the next step, where everything stands that comes along. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_COMPANY_MAP_LIMITS as L, STUDIO_SHARED_KINDS, type StudioMapEntriesPage, type StudioMapEntryToTake, type StudioSharedKey, type StudioSharedKind, type StudioSaved, type StudioTakeEffect } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { MoreButton, Problem, Reading, SaidHere } from '../changes/parts'
import { useKeptAnswer, useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { kindWord } from '../ontology/entry-words'
import { FIELD, useStep } from '../release/parts'
import { Badge } from '../skills/parts'
import { Entry } from './parts'
import { TakeDialog } from './TakeDialog'
import { companyMapProblem, counted, nameOfKey } from './words'

/** Somebody who types is asked for what they mean, and not for each letter. */
const REST_MS = 250

export interface ChooseDialogProps {
  client: StudioClient
  project: { id: string; title: string }
  /** Sources to choose from: those that the project connects, and of which the map knows something. */
  sources: ReadonlyArray<{ key: string; name: string }>
  /** The source whose entries stand there first. */
  source?: string | undefined
  onClose(): void
  onTaken(saved: StudioSaved, effect: StudioTakeEffect): void
}

export function ChooseDialog({ client, project, sources, source: first, onClose, onTaken }: ChooseDialogProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [words, setWords] = useState('')
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<StudioSharedKind | ''>('')
  const [source, setSource] = useState(first ?? '')
  const [chosen, setChosen] = useState<ReadonlyMap<string, StudioSharedKey>>(new Map())
  const [isLooking, setLooking] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSearch(words.trim()), REST_MS)
    return () => clearTimeout(timer)
  }, [words])
  const ask = useCallback((after: string | null, signal?: AbortSignal) => client.call(
    'studio.companyMap.entries',
    { params: { orgId, projectId: project.id }, query: { ...(search !== '' && { search }), ...(kind !== '' && { kind }), ...(source !== '' && { source }), ...(after !== null && { after }) } },
    signal && { signal },
  ), [client, orgId, project.id, search, kind, source])
  const read = useRead(useCallback((signal: AbortSignal) => ask(null, signal), [ask]))
  const { value: page, error } = useKeptAnswer(read)
  /** What came after the first page, for as long as that page is the one that is shown. */
  const [rest, setRest] = useState<{ of: StudioMapEntriesPage; entries: readonly StudioMapEntryToTake[]; next: string | null } | null>(null)
  const more = useStep(undefined, companyMapProblem)
  const own = rest !== null && rest.of === page ? rest : null
  const entries = [...(page?.entries ?? []), ...(own?.entries ?? [])]
  const next = own ? own.next : (page?.next ?? null)
  const onMore = () => void more.run('more', async () => {
    if (!page || next === null) return
    const after = await ask(next)
    setRest((now) => ({ of: page, entries: [...(now?.of === page ? now.entries : []), ...after.entries], next: after.next }))
  })
  const put = (of: readonly StudioSharedKey[], isIn: boolean) => setChosen((now) => {
    const all = new Map(now)
    for (const { kind: one, id: name } of of) if (isIn) { if (all.size < L.chosen) all.set(nameOfKey({ kind: one, id: name }), { kind: one, id: name }) } else all.delete(nameOfKey({ kind: one, id: name }))
    return all
  })
  const list = useRef<HTMLUListElement>(null)
  const free = entries.filter(({ here }) => here !== 'copy')
  const hasAll = free.length > 0 && free.every((entry) => chosen.has(nameOfKey(entry)))
  const isFiltered = search !== '' || kind !== '' || source !== ''

  if (isLooking) return <TakeDialog client={client} project={project} keys={[...chosen.values()]} mayTake onClose={onClose} onBack={() => setLooking(false)} onTaken={onTaken} />
  return (
    <SettingsDialog
      name="choose-from-map" title={t('studio.companyMap.choose.title')} wide="lg" scrollBody steady onClose={onClose} onSubmit={() => { if (chosen.size > 0) setLooking(true) }}
      description={<p dir="auto" className="wrap-anywhere">{t('studio.companyMap.choose.about', { project: written(project.title) })}</p>}
      actions={
        <>
          <span role="status" className="me-auto self-center text-label-sm" data-chosen={chosen.size}>{chosen.size > 0 && t('studio.companyMap.choose.chosen', counted(chosen.size))}</span>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={chosen.size === 0} data-choose-look="">{t('studio.companyMap.choose.look')}</PrimaryButton>
        </>
      }
    >
      <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <LookFor
          dir="auto" value={words} maxLength={L.search} aria-label={t('studio.companyMap.choose.search')} placeholder={t('studio.companyMap.choose.search')} enterKeyHint="search" className={`${FIELD} h-9 w-full pointer-coarse:h-11`} data-choose-search=""
          onLook={setWords}
          // Enter looks at once, and does not go on with what is chosen already
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); setSearch(event.currentTarget.value.trim()) } }}
        />
        <select value={kind} aria-label={t('studio.companyMap.choose.kind')} onChange={({ target }) => setKind(target.value as StudioSharedKind | '')} className={`${FIELD} h-9 min-w-0 pointer-coarse:h-11`} data-choose-kind="">
          <option value="">{t('studio.companyMap.choose.everyKind')}</option>
          {STUDIO_SHARED_KINDS.map((one) => <option key={one} value={one}>{kindWord(t, one)}</option>)}
        </select>
        {sources.length > 0 && (
          <select value={source} aria-label={t('studio.companyMap.choose.source')} onChange={({ target }) => setSource(target.value)} className={`${FIELD} h-9 max-w-full min-w-0 pointer-coarse:h-11`} data-choose-source="">
            <option value="">{t('studio.companyMap.choose.everySource')}</option>
            {sources.map(({ key, name }) => <option key={key} value={key}>{written(name)}</option>)}
          </select>
        )}
      </div>
      {error !== null && <Problem error={error} reading={read.reading} onRetry={read.again} />}
      {!page && error === null && <Reading text={t('studio.companyMap.choose.reading')} />}
      {page && (
        <div className="flex min-w-0 flex-col gap-2" data-choose-entries={page.total} data-ready={read.reading ? undefined : ''}>
          <SaidHere>{isFiltered && <p className="text-label-sm text-secondary">{t('studio.companyMap.choose.found', counted(page.total))}</p>}</SaidHere>
          {page.total === 0 && !isFiltered && <p className="text-label-sm" data-choose-none="">{t('studio.companyMap.choose.none')}</p>}
          {free.length > 1 && <SecondaryButton className="self-start" onClick={() => put(free, !hasAll)} data-choose-all="">{t(hasAll ? 'studio.companyMap.choose.noneOfThese' : 'studio.companyMap.choose.allOfThese', { number: formatNumber(free.length) })}</SecondaryButton>}
          <ul ref={list} role="list" className="flex min-w-0 flex-col divide-y divide-border">
            {entries.map((entry) => {
              const name = nameOfKey(entry)
              return (
                <li key={name} className="min-w-0" data-choose-entry={name}>
                  <label htmlFor={`${id} ${name}`} className="flex min-h-9 min-w-0 cursor-pointer items-start gap-3 px-1 py-2.5 hover:bg-sunken has-disabled:cursor-default has-disabled:hover:bg-transparent">
                    <input
                      id={`${id} ${name}`} type="checkbox" checked={entry.here === 'copy' || chosen.has(name)} disabled={entry.here === 'copy'} onChange={({ target }) => put([entry], target.checked)}
                      className="mt-1 size-4 shrink-0 accent-[var(--accent-solid)]" data-choose={name}
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <Entry of={entry}>
                        {entry.here === 'copy' && <Badge look="plain" data-choose-here="copy">{t('studio.companyMap.choose.has')}</Badge>}
                        {entry.here === 'own' && <Badge look="wait" data-choose-here="own">{t('studio.companyMap.choose.own')}</Badge>}
                      </Entry>
                      {entry.about !== '' && <span dir="auto" className="line-clamp-2 text-label-sm wrap-anywhere">{written(entry.about)}</span>}
                      {entry.sources.length > 0 && <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.companyMap.choose.from', { sources: formatList(entry.sources.map(({ name: one }) => written(one))) })}</span>}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
          {next !== null && more.error === null && <MoreButton onMore={onMore} reading={more.busy !== null} className="self-start" data-choose-more="">{t('studio.companyMap.more', counted(Math.min(L.page, page.total - entries.length)))}</MoreButton>}
          {more.error !== null && <Problem error={more.error} onRetry={onMore} reading={more.busy !== null} />}
        </div>
      )}
    </SettingsDialog>
  )
}
