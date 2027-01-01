/**
 * The tests that people who work with real cases propose for a project (QUA-3, docs/agents/case-tests.md): those that wait, those that
 * somebody has decided about, and one of them with its file. It is a page of the step Tests and stands behind the switch `studio.gaps.qua`.
 */
import { useCallback, useEffect, useId, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, X } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioCaseTestInfo } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { holdsWords } from '../../shell/find-words'
import { LINK, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { nameOr } from '../release/words'
import { FIELD, LABEL, Section, SUMMARY } from '../tests/parts'
import type { TestsPlace } from '../tests/place'
import { useKeptFresh } from '../tests/use-kept'
import { Proposal } from './Proposal'
import { useFindInAddress } from '../find-in-address'

/** So many lines at first, and with each press. */
const PAGE = 50
/** With more than so many there is a field to search them. */
const SEARCHED = 8

interface ProposedPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  place: TestsPlace
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  /** What the person asked for is on the page, with its heading. */
  onShown(): void
  onSay(words: string | null): void
  heading: RefObject<HTMLHeadingElement>
  /** The newest version of the project. */
  version: number
  mayEdit: boolean
  onReload(): Promise<void>
}

export function ProposedPage({ client, params, place, hrefOf, onMove, onShown, onSay, heading, version, mayEdit, onReload }: ProposedPageProps) {
  if (place.proposal !== null) return <Proposal key={place.proposal} id={place.proposal} {...{ client, params, onShown, onSay, heading, version, mayEdit, onReload }} />
  return <Proposed {...{ client, params, hrefOf, onMove, onShown, heading, mayEdit }} />
}

function Proposed({ client, params, hrefOf, onMove, onShown, heading, mayEdit }: Pick<ProposedPageProps, 'client' | 'params' | 'hrefOf' | 'onMove' | 'onShown' | 'heading' | 'mayEdit'>) {
  const { t } = useTranslation()
  const ask = useCallback((signal: AbortSignal) => client.call('studio.caseTests.list', { params }, { signal }), [client, params])
  const { value, error, again } = useKeptFresh(ask)
  const isThere = value !== null
  useEffect(() => {
    if (isThere) onShown()
  }, [isThere, onShown])
  const id = useId()
  const [search, setSearch] = useFindInAddress('find')
  const isWanted = ({ title, runtime, package: name, release }: StudioCaseTestInfo) => holdsWords(search, title, runtime.name, name, release)
  const [open, decided] = [value?.open.filter(isWanted) ?? [], value?.decided.filter(isWanted) ?? []]
  const found = open.length + decided.length
  const lines = { hrefOf, onMove }
  return (
    <>
      <h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.proposed.title')}</h2>
      <p className="max-w-3xl text-secondary">{t('studio.proposed.about')}</p>
      {error !== null && <Problem error={error} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.proposed.reading')} />}
      {value && (
        <>
          {value.open.length + value.decided.length > SEARCHED && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={id} className={LABEL}>{t('studio.proposed.search')}</label>
              <input id={id} type="search" dir="auto" value={search} onChange={(event) => setSearch(event.target.value)} className={`${FIELD} h-9 w-full sm:max-w-72`} data-proposed-search="" />
            </div>
          )}
          <p role="status" className="text-label-sm text-secondary empty:sr-only" data-proposed-found="">{search.trim() !== '' && t('studio.proposed.found', { count: found, number: formatNumber(found) })}</p>
          <Section title={t('studio.proposed.waiting', { number: formatNumber(value.open.length) })} name="waiting">
            {value.open.length === 0 && <p className="text-secondary" data-none-waits="">{t('studio.proposed.none')}</p>}
            {open.length > 0 && <Lines key={search} all={open} {...lines} />}
            {value.open.length > 0 && !mayEdit && <p className="text-label-sm text-secondary">{t('studio.proposed.mayNot')}</p>}
          </Section>
          {value.decided.length > 0 && (
            <details className="min-w-0" data-decided={value.decided.length}>
              <summary className={SUMMARY}>{t('studio.proposed.decided', { number: formatNumber(value.decided.length) })}</summary>
              <div className="mt-2 flex min-w-0 flex-col gap-2">{decided.length > 0 && <Lines key={search} all={decided} {...lines} />}</div>
            </details>
          )}
        </>
      )}
    </>
  )
}

function Lines({ all, hrefOf, onMove }: { all: readonly StudioCaseTestInfo[] } & Pick<ProposedPageProps, 'hrefOf' | 'onMove'>) {
  const { t } = useTranslation()
  const [most, setMost] = useMoreLines(PAGE)
  // whoever asked for more goes on at the first new line
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (most > PAGE) list.current?.children[most - PAGE]?.querySelector('a')?.focus()
  }, [most])
  return (
    <>
      <ul ref={list} role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
        {all.slice(0, most).map((one) => (
          <li key={one.id} className="flex min-w-0 flex-col gap-0.5 p-3" data-proposed={one.id} data-state={one.state}>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <ShellLink href={hrefOf({ page: 'proposed', proposal: one.id })} onClick={onMove} dir="auto" className={`${LINK.replace('text-label-sm ', '')} min-w-0 font-semibold wrap-anywhere`}>{written(one.title)}</ShellLink>
              <StateMark state={one.state} />
            </div>
            <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.proposed.from', { runtime: written(one.runtime.name), package: one.package, release: one.release, time: formatDateTime(one.cameAt) })}</p>
            <Decided info={one} className="text-label-sm wrap-anywhere" />
          </li>
        ))}
      </ul>
      {all.length > most && <SecondaryButton onClick={() => setMost(most + PAGE)} className="w-fit" data-more-proposed="">{t('studio.proposed.more', { shown: formatNumber(most), all: formatNumber(all.length) })}</SecondaryButton>}
    </>
  )
}

/** Whether somebody took it over or declined it. Nothing while it waits. */
export function StateMark({ state }: Pick<StudioCaseTestInfo, 'state'>) {
  const { t } = useTranslation()
  if (state === 'open') return null
  const [Icon, look] = state === 'taken' ? [Check, 'border-success/40 text-[color:var(--success-text)]'] : [X, 'border-border text-secondary']
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 text-label-sm font-medium ${look}`} data-proposed-state={state}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{t(state === 'taken' ? 'studio.proposed.state.taken' : 'studio.proposed.state.declined')}</span>
}

/** Who decided, when, and where the test is now. */
export function Decided({ info: { decided, taken }, className }: { info: Pick<StudioCaseTestInfo, 'decided' | 'taken'>; className?: string }) {
  const { t } = useTranslation()
  if (!decided) return null
  const said = { name: nameOr(t, decided.by), time: formatDateTime(decided.at) }
  return <p dir="auto" className={className} data-proposed-decided="">{taken ? t('studio.proposed.taken', { ...said, path: taken.path, version: formatNumber(taken.version) }) : t('studio.proposed.declined', said)}</p>
}
