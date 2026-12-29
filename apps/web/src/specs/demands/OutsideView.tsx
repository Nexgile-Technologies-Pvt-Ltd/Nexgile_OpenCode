/**
 * What stands outside the contract (SCP-2): the specs, features and work items of a project that no clause of its contracts
 * asks for, until a person says why they are done: as goodwill, for a change request, or as own work. **Undo** takes the
 * last mark back. Everybody who reads the project reads it, also when a contract is for named people alone: the list says
 * what no clause asks for, never what a clause says.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CHANGE_REQUEST_LIMITS, CONTRACT_SCOPE_MARKS, CONTRACT_SCOPE_TYPES, DEMAND_LIMITS, type ChangeRequestSummary, type ContractScope, type ContractScopeItem, type ContractScopeMark, type ContractScopeType, type MarkContractScopeBody, type SpecProjectDetail } from '@nexgile/platform-client'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { FileCheck2 } from 'lucide-react'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePagedList } from '../../settings/components/use-paged-list'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { AtFoot, ChosenBar, CLEAR_OF_FOOT, LetGoButton, RefusedAtFoot, SaidAtFoot } from '../components/AtFoot'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { everyPage, pageAt } from '../every-page'
import { useNewScreens } from '../hooks/useNewScreens'
import { useOneAction } from '../hooks/useOneAction'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { changePath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { demandsHref, demandsProblem, MARK_KEYS, outsideHref, outsideKey, OUTSIDE_VIEWS, SCOPE_TYPE_KEYS, type OutsideView as View } from './model'
import { describedBy, Labelled, SELECT, type DemandsClient } from './parts'

const ROWS_SETTLE_MS = 1_000
const EMPTY_KEYS: Readonly<Record<View, string>> = {
  open: 'specs.demands.outside.none.open',
  goodwill: 'specs.demands.outside.none.marked',
  change_request: 'specs.demands.outside.none.marked',
  internal: 'specs.demands.outside.none.marked',
}

export function OutsideCounts({ counts, view, hrefOf }: { counts: ContractScope['counts'] | null; view: View; hrefOf(view: View): string }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('specs.demands.outside.show')}>
      <ul className="flex min-w-0 flex-wrap gap-2">
        {OUTSIDE_VIEWS.map((v) => (
          <li key={v}>
            <ShellLink href={hrefOf(v)} aria-current={v === view ? 'page' : undefined} className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-label-sm no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${v === view ? 'border-accent/40 bg-accent-tint text-accent' : 'border-border bg-raised hover:bg-fill-hover'}`} data-outside-view={v}>
              {t(v === 'open' ? 'specs.demands.outside.open' : MARK_KEYS[v])}
              {counts && <span className="font-semibold tabular-nums" data-count={counts[v]}>{counts[v]}</span>}
            </ShellLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export function OutsideRow({ item, orgSlug, projectKey, ticked, onTick }: { item: ContractScopeItem; orgSlug: string; projectKey: string; ticked: boolean; onTick: ((on: boolean) => void) | null }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const { mark } = item
  return (
    <li className="flex min-w-0 gap-3 px-3 py-3 sm:px-4" data-outside={item.id} data-outside-type={item.type}>
      {onTick && <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={ticked} onChange={(event) => onTick(event.target.checked)} aria-label={t('specs.demands.bulk.tick', { name: item.title })} data-outside-tick="" />}
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-label-sm">
        <p className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5">{t(SCOPE_TYPE_KEYS[item.type])}</span>
          <ShellLink href={outsideHref(orgSlug, projectKey, item)} className="min-w-0 font-medium wrap-anywhere underline-offset-2 hover:underline" data-outside-open="">
            {item.type === 'work_item' && <><span className="mr-0.5 font-mono">{item.ref}</span>{' '}</>}
            <span dir="auto" {...nameProps(item.title, 300)} />
          </ShellLink>
        </p>
        {item.openItems > 0 && <p className="text-foreground/70">{t('specs.demands.outside.openItems', { count: item.openItems })}</p>}
        {mark && (
          <p className="min-w-0 wrap-anywhere text-foreground/70" data-outside-mark={mark.kind}>
            {mark.byName === null ? t('specs.demands.outside.markedAt', { when: dateTime(mark.at) }) : t('specs.demands.outside.markedBy', { name: mark.byName, when: dateTime(mark.at) })}
            {mark.changeRequest && <> · <ShellLink href={changePath(orgSlug, projectKey, mark.changeRequest.number)} className="underline underline-offset-2" data-outside-request={mark.changeRequest.number}><span dir="auto">{`CR-${mark.changeRequest.number} ${mark.changeRequest.title}`}</span></ShellLink></>}
          </p>
        )}
      </div>
    </li>
  )
}

type Requests = ReadonlyArray<Pick<ChangeRequestSummary, 'number' | 'title'>>
type Marking = Pick<MarkContractScopeBody, 'mark' | 'changeRequest'>

/** Why the ticked ones are done: one choice, and for a change request which. */
export function MarkBar({ count, view, requests, busy, onMark, onClear }: { count: number; view: View; requests: Requests | null; busy: boolean; onMark(next: Marking): void; onClear(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [mark, setMark] = useState<ContractScopeMark | ''>('')
  const [request, setRequest] = useState('')
  const [tried, setTried] = useState(false)
  const fault = tried && mark === '' ? t('specs.demands.outside.choose') : null
  return (
    <ChosenBar
      label={t('specs.demands.outside.why')}
      title={<p className="basis-full text-label-sm font-medium" aria-live="polite">{t('specs.demands.outside.ticked', { count })}</p>}
      className="flex flex-wrap items-end gap-3" data-outside-bar={count}
    >
      <Labelled id={`${id}-mark`} label={t('specs.demands.outside.why')} fault={fault}>
        <select id={`${id}-mark`} className={SELECT} value={mark} disabled={busy} onChange={(event) => setMark(event.target.value as ContractScopeMark | '')} {...describedBy(`${id}-mark`, { fault })} data-outside-mark-choice="">
          <option value="">{t('specs.demands.outside.pick')}</option>
          {CONTRACT_SCOPE_MARKS.map((m) => <option key={m} value={m}>{t(MARK_KEYS[m])}</option>)}
        </select>
      </Labelled>
      {mark === 'change_request' && (
        <Labelled id={`${id}-request`} label={t('specs.demands.outside.request')} className="min-w-0 flex-1 basis-48">
          <select id={`${id}-request`} className={`${SELECT} w-full`} value={request} disabled={busy} onChange={(event) => setRequest(event.target.value)} data-outside-request-choice={requests?.length ?? ''}>
            <option value="">{t('specs.demands.outside.requestNone')}</option>
            {(requests ?? []).map((r) => <option key={r.number} value={r.number}>{`CR-${r.number} ${r.title}`}</option>)}
          </select>
        </Labelled>
      )}
      <PrimaryButton
        disabled={busy}
        onClick={() => {
          setTried(true)
          if (mark === '') return document.getElementById(`${id}-mark`)?.focus()
          onMark({ mark, changeRequest: mark === 'change_request' && request ? Number(request) : null })
        }}
        data-outside-mark-apply=""
      >
        {busy ? t('specs.demands.saving') : t('specs.demands.outside.apply', { count })}
      </PrimaryButton>
      {view !== 'open' && <SecondaryButton disabled={busy} onClick={() => onMark({ mark: null, changeRequest: null })} data-outside-mark-clear="">{t('specs.demands.outside.clear')}</SecondaryButton>}
      <LetGoButton onClear={onClear} disabled={busy} backTo="[data-outside-tick-all]" />
    </ChosenBar>
  )
}

interface Said {
  words: string
  /** What takes it back. */
  undo: MarkContractScopeBody[] | null
}

export interface OutsideProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: DemandsClient
  view: View
  type: ContractScopeType | null
}

export function OutsideView({ org, project, client, view, type }: OutsideProps) {
  const { t } = useTranslation()
  const id = useId()
  const isNew = useNewScreens()
  const params = { orgId: org.orgId, projectId: project.id }
  const scope = useRef<ContractScope | null>(null)
  const [rows, rowsList] = usePagedList<ContractScopeItem>(`${view} ${type ?? ''}`, async (cursor) => {
    const page = await client.call('specs.contractScope.list', { params, query: { view, ...(type ? { type } : {}), ...(cursor ? { cursor } : {}) } })
    scope.current = page
    return page
  })
  const latest = useRef(rowsList)
  latest.current = rowsList
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useProjectEvents(org.orgId, project.id, () => {
    timer.current ??= setTimeout(() => {
      timer.current = null
      void latest.current.refresh()
    }, ROWS_SETTLE_MS)
  })
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [said, setSaid] = useState<Said | null>(null)
  const status = useRef<HTMLDivElement>(null)
  const { busy, problem, setProblem, run } = useOneAction(demandsProblem)
  useEffect(() => {
    setTicked(new Set())
    setProblem(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- another view shows other rows
  }, [view, type])
  const at = scope.current
  const isOn = useFlag('specs.contract_scope', org.orgId)
  const mayMark = isOn && project.allowed.includes('document.edit')
  const requestsOn = useFlag('specs.change_requests', org.orgId)
  const [requests, setRequests] = useState<Requests | null>(null)
  const isChoosing = ticked.size > 0 && mayMark && requestsOn
  useEffect(() => {
    if (!isChoosing || requests !== null) return
    let live = true
    // without them the mark is made without its request
    everyPage((cursor) => client.call('specs.changeRequests.list', { params: { orgId: org.orgId, projectId: project.id }, query: pageAt(cursor, CHANGE_REQUEST_LIMITS.page) }), 40).then(
      (items) => live && setRequests(items.map((r) => ({ number: r.number, title: r.title }))),
      () => live && setRequests([]),
    )
    return () => {
      live = false
    }
  }, [isChoosing, requests, client, org.orgId, project.id])

  const chosen = rows.items.filter((i) => ticked.has(outsideKey(i)))
  const refsOf = (items: readonly ContractScopeItem[]) => items.map((i) => ({ type: i.type, id: i.id }))
  /** What gives these items the marks they have on the page, as long as they have the one of `now`: what a colleague marked meanwhile stays. */
  const undoOf = (items: readonly ContractScopeItem[], now: Marking): MarkContractScopeBody[] => {
    const groups = new Map<string, ContractScopeItem[]>()
    for (const i of items) {
      const key = `${i.mark?.kind ?? ''} ${i.mark?.changeRequest?.number ?? ''}`
      groups.set(key, [...(groups.get(key) ?? []), i])
    }
    return [...groups.values()].flatMap((same) => batches(refsOf(same)).map((part) => ({ items: part, mark: same[0]!.mark?.kind ?? null, changeRequest: same[0]!.mark?.changeRequest?.number ?? null, onlyIf: now })))
  }
  const send = (bodies: MarkContractScopeBody[], undoFor: ((changed: ReadonlySet<string>) => MarkContractScopeBody[]) | null) =>
    void run(async () => {
      setSaid(null)
      let [marked, skipped] = [0, 0]
      const changed = new Set<string>()
      for (const body of bodies) {
        const answer = await client.call('specs.contractScope.mark', { params, body })
        marked += answer.marked
        skipped += answer.skipped
        for (const item of answer.changed ?? []) changed.add(outsideKey(item))
      }
      setTicked(new Set())
      const words = [marked === 0 && skipped > 0 && undoFor === null ? null : t(undoFor === null ? 'specs.demands.outside.undone' : bodies[0]!.mark === null ? 'specs.demands.outside.cleared' : 'specs.demands.outside.marked', { count: marked }), skipped > 0 ? t(undoFor === null ? 'specs.demands.outside.kept' : 'specs.demands.outside.skipped', { count: skipped }) : null]
      setSaid({ words: words.filter(Boolean).join(' '), undo: undoFor && changed.size > 0 ? undoFor(changed) : null })
      await rowsList.refresh()
      // once Undo can be pressed: it is what the next Tab goes to
      focusSoon(() => (isFocusLost() && !status.current?.querySelector(':disabled') ? status.current : null))
    })
  const mark = (next: Marking) => send(batches(refsOf(chosen)).map((items) => ({ items, ...next })), (changed) => undoOf(chosen.filter((i) => changed.has(outsideKey(i))), next))
  const listProblem = rows.error === null || rows.error === undefined ? null : demandsProblem(rows.error)
  const hrefOf = (to: { view?: View; type?: ContractScopeType | null }) => demandsHref(org.slug, project.key, { list: null, outside: to.view ?? view, type: to.type === undefined ? type : to.type })

  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby={`${id}-title`} data-outside-page="">
      <div className="flex min-w-0 flex-col gap-1">
        {/* on the new screens the tab above says it */}
        <h2 id={`${id}-title`} className={isNew ? 'sr-only' : 'text-xl font-semibold tracking-tight'}>{t('specs.demands.outside.title')}</h2>
        <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.demands.outside.intro')}</p>
      </div>
      {at !== null && !at.enabled && <Notice tone="info">{t('specs.demands.outside.turnedOff')}</Notice>}
      {at !== null && !at.hasContract ? (
        <ProjectEmpty icon={FileCheck2} data-outside-no-contract="">
          <p className="text-label-sm text-muted-foreground">{t('specs.demands.outside.noContract')}</p>
        </ProjectEmpty>
      ) : (
        <>
          <OutsideCounts counts={at?.counts ?? null} view={view} hrefOf={(v) => hrefOf({ view: v })} />
          <Labelled id={`${id}-type`} label={t('specs.demands.outside.only')} className="w-fit">
            <select id={`${id}-type`} className={SELECT} value={type ?? ''} onChange={(event) => navigateShell(hrefOf({ type: (event.target.value || null) as ContractScopeType | null }), { replace: true })} data-outside-type-filter="">
              <option value="">{t('specs.demands.filter.any')}</option>
              {CONTRACT_SCOPE_TYPES.map((x) => <option key={x} value={x}>{t(SCOPE_TYPE_KEYS[x])}</option>)}
            </select>
          </Labelled>
          {rows.status === 'loading' && <SkeletonRows rows={4} label={t('specs.demands.loading')} />}
          {rows.status === 'error' && <SpecsProblemNotice problem={listProblem} onRetry={() => void rowsList.load()} />}
          {rows.status === 'ready' && rows.items.length === 0 && <p role="status" className="text-label-sm text-foreground/70" data-outside-none="">{t(type ? 'specs.demands.outside.none.type' : EMPTY_KEYS[view])}</p>}
          {rows.items.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-3 text-label-sm">
              <p className="text-foreground/70" data-outside-total={at?.total}>{t('specs.demands.rows.shown', { shown: rows.items.length, total: at?.total ?? rows.items.length })}</p>
              {mayMark && (
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" className="size-4" checked={chosen.length === rows.items.length} onChange={(event) => setTicked(event.target.checked ? new Set(rows.items.map(outsideKey)) : new Set())} data-outside-tick-all="" />
                  {t('specs.demands.bulk.all')}
                </label>
              )}
            </div>
          )}
          <AtFoot>
            <SaidAtFoot
              boxRef={status}
              onDismiss={() => setSaid(null)}
              actions={said?.undo && <SecondaryButton className="shrink-0" disabled={busy} onClick={() => send(said.undo!, null)} data-outside-undo="">{t('specs.demands.bulk.undo')}</SecondaryButton>}
              data-outside-said=""
            >
              {said?.words}
            </SaidAtFoot>
            {problem && <RefusedAtFoot onDismiss={() => setProblem(null)}><SpecsProblemNotice problem={problem} /></RefusedAtFoot>}
            {chosen.length > 0 && mayMark && <MarkBar count={chosen.length} view={view} requests={requests} busy={busy} onMark={mark} onClear={() => setTicked(new Set())} />}
          </AtFoot>
          {rows.items.length > 0 && (
            <>
              <ul className={`${SPECS_PANEL} divide-y divide-border ${chosen.length > 0 ? CLEAR_OF_FOOT : ''}`} aria-labelledby={`${id}-title`} data-outside-rows={rows.items.length}>
                {rows.items.map((item) => (
                  <OutsideRow
                    key={outsideKey(item)}
                    item={item}
                    orgSlug={org.slug}
                    projectKey={project.key}
                    ticked={ticked.has(outsideKey(item))}
                    onTick={
                      mayMark
                        ? (on) =>
                            setTicked((now) => {
                              const next = new Set(now)
                              if (on) next.add(outsideKey(item))
                              else next.delete(outsideKey(item))
                              return next
                            })
                        : null
                    }
                  />
                ))}
              </ul>
              {rows.status === 'ready' && listProblem && <SpecsProblemNotice problem={listProblem} />}
              {rows.hasMore && <SecondaryButton className="self-center" disabled={rows.loadingMore} onClick={() => void rowsList.loadMore()} data-outside-more="">{t(rows.loadingMore ? 'specs.demands.loading' : 'specs.demands.rows.more')}</SecondaryButton>}
            </>
          )}
        </>
      )}
    </section>
  )
}

/** One call marks so many. */
function batches<T>(items: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += DEMAND_LIMITS.scopeMarks) out.push(items.slice(i, i + DEMAND_LIMITS.scopeMarks))
  return out
}
