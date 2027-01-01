/** One set of settled cases (EVL-4): what the newest version says to them, the questions that somebody has to answer, and the part that is locked. */
import { useEffect, useId, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import type { StudioTestCase, StudioTestSet } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { formatNumber } from '../../format'
import { PRIMARY_BUTTON_CLASS, SecondaryButton, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { MoreButton, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { usePress, type TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { useNameInTitle } from '../project/title'
import { studioProblem, untilGone } from '../studio-errors'
import { CaseCard } from './CaseCard'
import { FIELD, LABEL, Refused, resultWords, Section } from './parts'
import { testsProblem } from './problems'
import { CASE_LISTS, type CaseList, type TestsPlace } from './place'
import { useSaveSet } from './SaveSet'
import { useCases, type Cases } from './use-cases'
import type { Field } from './values'
import { WithRelease } from './WithRelease'

export interface SetPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  heading: RefObject<HTMLHeadingElement>
  set: StudioTestSet
  testedTitle: string
  fields: { input: readonly Field[]; decision: readonly Field[] }
  list: CaseList | null
  /** The words that are searched among the cases, as they stand in the address. */
  search: string
  onSearch(words: string): void
  mayEdit: boolean
  mayDecide: boolean
  /** The switch `studio.gaps.qua`: a set can be saved as a file (EVA-6). */
  hasQuality: boolean
  version: number
  onChanged(): void
  onSay(words: string | null): void
  onDeleted(focus: TakeFocus): void
}

export function SetPage({ client, params, hrefOf, onMove, heading, set, testedTitle, fields, list, search, onSearch, mayEdit, mayDecide, hasQuality, version, onChanged, onSay, onDeleted }: SetPageProps) {
  const { t } = useTranslation()
  useNameInTitle(set.title)
  const [isDeleting, setDeleting] = useState(false)
  const saved = useSaveSet(params, set)
  const lists = CASE_LISTS.filter((name) => name !== 'locked' || mayDecide)
  const counts: Record<CaseList, number> = { open: set.cases.open, ready: set.cases.ready, locked: set.locked, left_out: set.cases.leftOut }
  const shown = list && lists.includes(list) ? list : set.cases.open > 0 ? 'open' : 'ready'
  const total = set.cases.open + set.cases.ready + set.cases.leftOut + set.locked
  // with the switch off, only a set of which somebody said it before
  const showsRelease = hasQuality || set.allWithRelease === true
  /** How many cases of each list the search has found. */
  const [found, setFound] = useState<Cases['found']>(null)
  return (
    <>
      <header className="flex min-w-0 flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 ref={heading} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{set.title}</h2>
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t(`studio.tests.sets.tests.${set.tests.kind}`, { title: testedTitle })} {set.owner ? t('studio.tests.sets.owner', { name: set.owner.name ?? t('studio.tests.somebody') }) : t('studio.tests.sets.noOwner')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {mayEdit && set.isThere && <ShellLink href={hrefOf({ set: set.id, page: 'file' })} onClick={onMove} className={total === 0 ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} data-add-file="">{t('studio.tests.set.addFile')}</ShellLink>}
          {hasQuality && total > 0 && saved.buttons}
          {mayDecide && <ShellLink href={hrefOf({ set: set.id, page: 'edit' })} onClick={onMove} className={SECONDARY_BUTTON_CLASS} data-edit-set="">{t('studio.tests.set.edit')}</ShellLink>}
          {mayDecide && <SecondaryButton onClick={() => setDeleting(true)} data-delete-set="">{t('studio.tests.set.delete')}</SecondaryButton>}
        </div>
      </header>
      <Refused error={saved.error} />
      {!set.isThere && <p className="text-destructive" data-set-not-there="">{t('studio.tests.set.notThere')}</p>}
      {total === 0 && <p data-set-empty="">{t('studio.tests.set.empty')}</p>}
      {total > 0 && set.isThere && (set.tests.kind === 'rule' || !showsRelease) && (
        <Section title={t('studio.tests.results.title', { version })} name="results">
          {!set.results && <p>{t('studio.tests.results.inRuntime')}</p>}
          {set.results && set.cases.ready > 0 && <p data-results-open="">{t('studio.tests.results.open', { results: resultWords(t, set.results.open) })}</p>}
          {set.results && set.cases.ready + set.locked === 0 && <p>{t('studio.tests.results.none')}</p>}
          {set.locked > 0 && <p className="flex items-start gap-1.5" data-results-locked=""><Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span>{set.results ? t('studio.tests.results.locked', { count: set.locked, number: formatNumber(set.locked), results: resultWords(t, set.results.locked) }) : t('studio.tests.results.lockedCount', { count: set.locked, number: formatNumber(set.locked) })}</span></p>}
        </Section>
      )}
      {total > 0 && showsRelease && <WithRelease {...{ client, params, set, hrefOf, onMove, mayDecide, hasQuality }} onSaid={(words) => { onSay(words); onChanged() }} />}
      {mayDecide && set.cases.ready + set.locked > 0 && <LockForm client={client} params={params} set={set} onLocked={(words) => { onSay(words); onChanged() }} />}
      {(total >= FEW || search !== '') && <CaseSearch search={search} onSearch={onSearch} found={search === '' ? null : (found?.[shown] ?? null)} notSearched={mayDecide ? 0 : set.locked} />}
      {total > 0 && <CaseLists lists={lists} open={shown} counts={counts} found={search === '' ? null : found} words={(one) => `studio.tests.cases.list.${one}`} hrefOf={(name) => hrefOf({ set: set.id, list: name, search })} onOpen={() => onSay(null)} />}
      {total > 0 && <CaseCards key={shown} client={client} params={params} heading={heading} set={set} fields={fields} list={shown} search={search} onFound={setFound} mayDecide={mayDecide} version={version} onChanged={onChanged} onSay={onSay} />}
      {isDeleting && <DeleteSet client={client} params={params} set={set} total={total} onClose={() => setDeleting(false)} onDeleted={onDeleted} />}
    </>
  )
}

/** The lists of a set, each with how many cases it has, or how many a search has found there. `words`: the whole key of a list's name, so that the build finds it in the page that needs it. */
export function CaseLists({ lists, open, counts, found, words, hrefOf, onOpen }: { lists: readonly CaseList[]; open: CaseList; counts: Readonly<Record<CaseList, number>>; found: Cases['found']; words(list: CaseList): string; hrefOf(list: CaseList): string; onOpen(): void }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('studio.tests.cases.lists')} className="flex min-w-0 flex-wrap gap-1">
      {lists.map((name) => (
        <ShellLink key={name} href={hrefOf(name)} onClick={onOpen} aria-current={name === open ? 'page' : undefined} className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-label-sm font-medium hover:bg-fill-hover ${name === open ? 'bg-fill-selected' : ''}`} data-case-list={name}>
          {t(words(name), { number: formatNumber(found?.[name] ?? counts[name]) })}
        </ShellLink>
      ))}
    </nav>
  )
}

/** Asks before the set goes with all its cases. */
export function DeleteSet({ client, params, set, total, onClose, onDeleted }: Pick<SetPageProps, 'client' | 'params' | 'set' | 'onDeleted'> & { total: number; onClose(): void }) {
  const { t } = useTranslation()
  const press = usePress(testsProblem)
  const inProject = (set.runs?.counts.rows ?? 0) > 0
  return (
    <ConfirmDialog
      name="delete-test-set" danger title={t('studio.tests.delete.title', { title: set.title })} describe={studioProblem} onClose={onClose}
      description={<><p>{t('studio.tests.delete.text', { count: total, number: formatNumber(total) })}</p>{inProject && <p>{t('studio.tests.runs.delete')}</p>}</>}
      confirmLabel={t('studio.tests.delete.confirm')} busyLabel={t('studio.tests.delete.busy')}
      onConfirm={async () => {
        const now = press()
        await now.watch(untilGone(client.call('studio.tests.deleteSet', { params: { ...params, setId: set.id } })))
        onDeleted(now.focus)
      }}
    />
  )
}

/** Fewer cases than this are seen at once: they need no search. */
export const FEW = 6

/** Finds cases by what stands in them. `found`: how many the list below has, null before the answer. */
export function CaseSearch({ search, onSearch, found, notSearched }: Pick<SetPageProps, 'search' | 'onSearch'> & { found: number | null; notSearched: number }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useTypedSearch(search, onSearch)
  return (
    <div role="search" className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{t('studio.tests.search.label')}</label>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <LookFor id={id} dir="auto" maxLength={200} value={words} onLook={setWords} aria-describedby={`${id}-hint`} className={`${FIELD} h-9 min-w-0 flex-1 basis-48 sm:max-w-80`} data-find-case="" />
        <p role="status" className="text-label-sm text-secondary" data-found={found ?? undefined}>{found === null ? '' : t('studio.tests.search.found', { count: found, number: formatNumber(found) })}</p>
      </div>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.tests.search.hint')}{notSearched > 0 && ` ${t('studio.tests.search.notLocked', { count: notSearched, number: formatNumber(notSearched) })}`}</p>
    </div>
  )
}

const SHARE = 20

/** Locks a share of the cases by chance. */
export function LockForm({ client, params, set, onLocked }: { client: StudioClient; params: SetPageProps['params']; set: StudioTestSet; onLocked(words: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [share, setShare] = useState(String(SHARE))
  /** What the last press has locked: after a new sign-in it is not called unsent (`shell/kept-typing.ts`). */
  const [sent, setSent] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const number = /^\d{1,3}$/.test(share.trim()) ? Number(share) : 0
  const isWrong = number < 1 || number > 100
  const press = usePress(testsProblem)
  const once = useOnce()
  const lock = async () => {
    if (isWrong || busy) return
    const now = press()
    setBusy(true)
    setError(null)
    try {
      // the same press again, after an answer that got lost, says how many cases the first one has locked
      const { changed, locked } = await once(['lock', number], (idempotencyKey) => client.call('studio.tests.lock', { params: { ...params, setId: set.id }, body: { share: number } }, { idempotencyKey }))
      setSent(share)
      onLocked(changed > 0 ? t('studio.tests.done.locked', { count: changed, number: formatNumber(changed), all: formatNumber(locked) }) : t('studio.tests.done.lockedNone', { all: formatNumber(locked) }))
    } catch (caught) {
      setError(caught)
      now.failed(caught)
    }
    setBusy(false)
  }
  return (
    <Section title={t('studio.tests.lock.title')} name="lock">
      <p id={`${id}-about`} className="text-secondary">{t('studio.tests.lock.about')}</p>
      <form noValidate onSubmit={(event) => { event.preventDefault(); void lock() }} className="flex min-w-0 flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-share`} className={LABEL}>{t('studio.tests.lock.share')}</label>
          <input id={`${id}-share`} inputMode="numeric" data-is-stored={share === sent ? '' : undefined} value={share} onChange={(event) => setShare(event.target.value)} aria-invalid={isWrong || undefined} aria-describedby={isWrong ? `${id}-wrong` : `${id}-about`} className={`${FIELD} h-9 w-24`} data-lock-share="" />
        </div>
        <SecondaryButton type="submit" disabled={busy} data-lock="">{t('studio.tests.lock.lock')}</SecondaryButton>
      </form>
      {isWrong && <p id={`${id}-wrong`} className="text-label-sm text-destructive">{t('studio.tests.lock.wrong')}</p>}
      <Refused error={error} />
    </Section>
  )
}

function CaseCards({ client, params, heading, set, fields, list, search, onFound, mayDecide, version, onChanged, onSay }: Pick<SetPageProps, 'client' | 'params' | 'heading' | 'set' | 'fields' | 'search' | 'mayDecide' | 'version' | 'onChanged' | 'onSay'> & { list: CaseList; onFound(found: Cases['found']): void }) {
  const { t } = useTranslation()
  const { cases, more, found, error, reading, next, again, put } = useCases(client, params, set.id, list, search, version)
  useEffect(() => {
    if (!reading) onFound(found)
  }, [reading, found, onFound])
  /** The person has done something with it: it stays where it is until the list is opened again, so that nothing jumps under their hands. */
  const changed = (one: StudioTestCase, words: string) => {
    put(one)
    onSay(words)
    onChanged()
  }
  /** Somebody else was faster. A case that went to another list because of it goes with a word, and does not take the focus with it. */
  const outdated = async (one: StudioTestCase, focus: TakeFocus) => {
    const now = await again()
    // after it: without open questions the page may show another list
    onChanged()
    if (now === null || now.some(({ id }) => id === one.id)) return
    onSay(t('studio.tests.decide.elsewhere'))
    focus(heading.current)
  }
  if (!cases) return error === null ? <p role="status" className="text-secondary">{t('studio.tests.reading')}</p> : <Problem error={error} onRetry={() => void again()} />
  return (
    <div className="flex min-w-0 flex-col gap-3" data-cases={list} data-ready={reading ? undefined : ''} aria-busy={reading}>
      <p className="text-secondary">{cases.length === 0 ? t(search === '' ? `studio.tests.cases.none.${list}` : 'studio.tests.search.none') : t(`studio.tests.cases.about.${list}`)}</p>
      <ul role="list" className="flex min-w-0 flex-col gap-3">
        {cases.map((one, index) => <CaseCard key={one.id} client={client} params={{ ...params, setId: set.id }} one={one} number={index + 1} fields={fields} kind={set.tests.kind} mayDecide={mayDecide} onChanged={changed} onOutdated={(focus) => void outdated(one, focus)} />)}
      </ul>
      {error !== null && <Problem error={error} onRetry={cases.length > 0 && more ? next : () => void again()} />}
      {more && <MoreButton onMore={next} reading={reading} className="w-fit" data-more-cases="">{t(reading ? 'studio.tests.reading' : 'studio.tests.cases.more')}</MoreButton>}
    </div>
  )
}
