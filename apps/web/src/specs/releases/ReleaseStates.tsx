/**
 * The states a frozen release recorded beside its texts (SCP-4): its work items, its test cases with their last result,
 * and the comment threads that were open. They are read in parts (1,000 entries each) and never change.
 *
 * `mark` is a work item (`NEX-12`) or test case (`TC-3`) a link of a frozen document named: it is searched for in the
 * parts, brought into view, outlined and focused; one the release does not hold is said.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReleaseDocument, ReleaseOpenPoint, ReleaseStates as States, ReleaseStateSection, ReleaseTestCase, ReleaseWorkItem, TestCaseStatus, TestResult, WorkItemStatus, WorkItemType } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ITEM_TYPE_KEYS, STATUS_KEYS } from '../items/model'
import { STATUS_KEYS as CASE_STATUS_KEYS } from '../tests/model'
import { RESULT_KEYS } from '../tests/runs-model'
import { useVersionTimes } from '../versions/parts'
import { releaseProblem } from './model'

type Entry = ReleaseWorkItem | ReleaseTestCase | ReleaseOpenPoint

const EMPTY_KEYS: Readonly<Record<ReleaseStateSection, string>> = {
  workItems: 'specs.releases.view.noItems',
  testCases: 'specs.releases.view.noTests',
  openPoints: 'specs.releases.view.noPoints',
}

const TH = 'py-2 pr-3 text-left font-medium'
const TD = 'py-2 pr-3 align-top'

function Table({ caption, head, children }: { caption: string; head: readonly string[]; children: ReactNode }) {
  return (
    // a wide table scrolls by itself, by keyboard too
    <div className="overflow-x-auto rounded-xl border border-border bg-raised px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full min-w-[34rem] border-collapse text-label-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border text-foreground/70">{head.map((h) => <th key={h} scope="col" className={TH}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  )
}

export interface ReleaseStatesProps {
  orgId: string
  releaseId: string
  section: ReleaseStateSection
  client: SpecsClient
  mark?: string | null
  /** The documents of the release, for an open point's own. */
  documents: ReadonlyMap<string, ReleaseDocument>
  documentPath(documentId: string): string
}

export function ReleaseStates({ orgId, releaseId, section, client, mark = null, documents, documentPath }: ReleaseStatesProps) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const [state, setState] = useState<{ items: Entry[]; next: number | null; loading: boolean; error: unknown }>({ items: [], next: 0, loading: true, error: null })
  const live = useRef(true)
  const marked = useRef<HTMLTableRowElement>(null)

  const isMarked = (e: Entry) => mark !== null && (('key' in e && e.key === mark) || ('number' in e && `TC-${e.number}` === mark))

  async function read(part: number, before: Entry[]): Promise<void> {
    setState((s) => ({ ...s, loading: true, error: null }))
    let items = before
    let next: number | null = part
    try {
      // on to the part that holds the marked one, or one part
      do {
        const answer: States = await client.call('specs.releases.states', { params: { orgId, releaseId }, query: { section, part: next } })
        if (!live.current) return
        items = [...items, ...answer.items]
        next = answer.nextPart
      } while (next !== null && mark !== null && !items.some(isMarked))
      setState({ items, next, loading: false, error: null })
    } catch (error) {
      if (live.current) setState({ items, next, loading: false, error })
    }
  }

  useEffect(() => {
    live.current = true
    void read(0, [])
    return () => {
      live.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the page makes a new one for each release, section and mark
  }, [])
  const found = state.items.some(isMarked)
  useEffect(() => {
    if (!found) return
    marked.current?.scrollIntoView?.({ block: 'center' })
    marked.current?.focus({ preventScroll: true })
  }, [found])

  const row = (e: Entry) => (isMarked(e) ? { ref: marked, tabIndex: -1, className: 'bg-accent-tint outline-2 outline-accent', 'aria-current': true as const } : {})
  const specTitle = (specId: string | undefined) => (specId ? ([...documents.values()].find((d) => d.spec?.id === specId)?.spec?.title ?? '') : '')
  const none = <span className="text-foreground/60">{t('specs.releases.view.none')}</span>

  if (state.items.length === 0 && state.loading) return <SkeletonRows rows={5} label={t('specs.releases.view.loading')} />
  return (
    <div className="flex min-w-0 flex-col gap-3" data-release-states={section}>
      {mark !== null && !found && !state.loading && state.error === null && <p role="status" className="text-label-sm font-medium" data-release-mark-missing="">{t('specs.releases.view.notHeld', { name: mark })}</p>}
      {state.items.length === 0 && state.error === null && <p className="text-label-sm text-foreground/70" data-release-states-empty="">{t(EMPTY_KEYS[section])}</p>}
      {state.items.length > 0 && section === 'workItems' && (
        <Table caption={t('specs.releases.view.items')} head={[t('specs.releases.view.key'), t('specs.releases.view.itemTitle'), t('specs.releases.view.type'), t('specs.releases.view.status'), t('specs.releases.view.spec')]}>
          {(state.items as ReleaseWorkItem[]).map((i) => (
            <tr key={i.id} {...row(i)} data-release-item={i.key}>
              <td className={`${TD} font-mono whitespace-nowrap`}>{i.key}</td>
              <td className={`${TD} wrap-anywhere`}>{i.title}</td>
              <td className={TD}>{Object.hasOwn(ITEM_TYPE_KEYS, i.type) ? t(ITEM_TYPE_KEYS[i.type as WorkItemType]) : i.type}</td>
              <td className={TD}>{i.statusName ?? (Object.hasOwn(STATUS_KEYS, i.status) ? t(STATUS_KEYS[i.status as WorkItemStatus]) : i.status)}</td>
              <td className={`${TD} wrap-anywhere`}>{specTitle(i.specId) || none}</td>
            </tr>
          ))}
        </Table>
      )}
      {state.items.length > 0 && section === 'testCases' && (
        <Table caption={t('specs.releases.view.tests')} head={[t('specs.releases.view.key'), t('specs.releases.view.itemTitle'), t('specs.releases.view.status'), t('specs.releases.view.result'), t('specs.releases.view.criteria')]}>
          {(state.items as ReleaseTestCase[]).map((c) => (
            <tr key={c.id} {...row(c)} data-release-case={c.number}>
              <td className={`${TD} font-mono whitespace-nowrap`}>{`TC-${c.number}`}</td>
              <td className={`${TD} wrap-anywhere`}>{c.title}</td>
              <td className={TD}>{Object.hasOwn(CASE_STATUS_KEYS, c.status) ? t(CASE_STATUS_KEYS[c.status as TestCaseStatus]) : c.status}</td>
              <td className={TD}>
                {c.result ? (Object.hasOwn(RESULT_KEYS, c.result) ? t(RESULT_KEYS[c.result as TestResult]) : c.result) : none}
                {c.resultAt && <span className="block text-foreground/70">{dateTime(c.resultAt)}</span>}
              </td>
              <td className={`${TD} wrap-anywhere`}>{c.criteria?.length ? c.criteria.map((k) => `${specTitle(k.specId)} ${k.criterion}`.trim()).join(', ') : none}</td>
            </tr>
          ))}
        </Table>
      )}
      {state.items.length > 0 && section === 'openPoints' && (
        <>
          <p className="text-label-sm text-foreground/70">{t('specs.releases.view.pointsHint')}</p>
          <Table caption={t('specs.releases.view.points')} head={[t('specs.releases.view.document'), t('specs.releases.view.opened')]}>
            {(state.items as ReleaseOpenPoint[]).map((p) => {
              const d = documents.get(p.documentId)
              return (
                <tr key={p.id} data-release-point={p.id}>
                  <td className={`${TD} wrap-anywhere`}>{d ? <ShellLink href={documentPath(d.documentId)} className="underline-offset-2 hover:underline">{d.spec ? `${d.spec.title}: ${d.title}` : d.title}</ShellLink> : none}</td>
                  <td className={`${TD} whitespace-nowrap`}>{dateTime(p.openedAt)}</td>
                </tr>
              )
            })}
          </Table>
        </>
      )}
      {state.error !== null && <SpecsProblemNotice problem={releaseProblem(state.error)} onRetry={() => void read(state.next ?? 0, state.items)} retrying={state.loading} />}
      {state.next !== null && state.error === null && <SecondaryButton className="self-center" disabled={state.loading} onClick={() => void read(state.next!, state.items)} data-release-states-more="">{state.loading ? t('specs.releases.loading') : t('specs.releases.list.more')}</SecondaryButton>}
    </div>
  )
}
