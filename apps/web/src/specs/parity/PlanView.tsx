/**
 * One parity plan (RPL-1.2): its two sides and its numbers, how far the agent came, the list with its filters, and the
 * feature or rule that is open (`?item=`). A person accepts, changes or refuses what the agent proposed here, for up to
 * 100 features at once, and takes back in one step what they just did.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Bot, Download, Pencil, Trash2, Undo2 } from 'lucide-react'
import type { ParityChanged, ParityItem, ParityItemDetail, ParityPlan, ParityShow, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import type { PageAnswer } from '../../settings/components/paged-list'
import { usePagedList } from '../../settings/components/use-paged-list'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { useTypedSearch } from '../../shell/use-typed-search'
import { addSomebodyHref } from '../components/AddSomebody'
import { AtFoot, RefusedAtFoot, SaidAtFoot } from '../components/AtFoot'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { fileNameOf } from '../demands/model'
import { DocumentFileButton } from '../doc-files'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { spreadsheetQuery } from '../spreadsheet'
import type { ExportClient } from '../views/ExportCsv'
import { askToPair, PARITY_AGENT_FLAGS } from './ask-agent'
import { DeletePlanDialog, PairDialog, PlanDialog, ProofDialog, ReasonDialog, type DecideKind } from './dialogs'
import { ItemDetailView } from './ItemDetail'
import { ItemsTable, useTicked, type ParityAct } from './ItemsTable'
import { decidedNothing, entityLabel, parityProblem, paritySearch, refOf, SEARCH_CHARS, SHOW_GROUPS, SHOW_KEYS, suggestedReason, type ParityProblem, type ParityQuery } from './model'
import { Numbers, useAction } from './parts'

const PAGE = 50

/** The two sides, what is wrong with one, and what the person may do with the plan itself. */
export function PlanHead({ orgId, projectId, plan, enabled, busy, exporting, onShow, onExport, onChange, onDelete }: { orgId: string; projectId: string; plan: ParityPlan; enabled: boolean; busy: boolean; exporting: boolean; onShow(level: 'feature' | 'rule', show: ParityShow): void; onExport(): void; onChange(): void; onDelete(): void }) {
  const { t } = useTranslation()
  const notes = [
    ...(enabled ? [] : ['specs.parity.note.off' as const]),
    ...(plan.old.mayRead ? [] : ['specs.parity.note.oldHidden' as const]),
    ...(plan.old.state === 'project_gone' ? ['specs.parity.note.projectGone' as const] : []),
    ...(plan.old.state === 'folder_gone' ? ['specs.parity.note.oldFolderGone' as const] : []),
    ...(plan.new.state === 'folder_gone' ? ['specs.parity.note.newFolderGone' as const] : []),
    ...(plan.full ? ['specs.parity.note.full' as const] : []),
  ]
  const side = (s: ParityPlan['old']) => (s.folder ? t('specs.parity.head.sideFolder', { project: s.projectName, folder: s.folder.title }) : s.projectName)
  return (
    <section aria-label={plan.name} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-parity-plan={plan.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-label-lg font-semibold" {...nameProps(plan.name, 200)} />
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-foreground/80">
            <span className="min-w-0 wrap-anywhere">{t('specs.parity.head.old', { name: side(plan.old) })}</span>
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{t('specs.parity.head.new', { name: side(plan.new) })}</span>
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
          <SecondaryButton className="gap-2" onClick={onExport} disabled={exporting} aria-disabled={exporting} data-parity-export=""><Download aria-hidden="true" className="size-4 shrink-0" />{exporting ? t('specs.views.export.running') : t('specs.views.export.button')}</SecondaryButton>
          <DocumentFileButton orgId={orgId} target={{ of: 'parity', projectId, planId: plan.id }} />
          {plan.mayDecide && <SecondaryButton className="gap-2" onClick={onChange} disabled={busy} aria-disabled={busy} data-parity-change=""><Pencil aria-hidden="true" className="size-4 shrink-0" />{t('specs.parity.head.change')}</SecondaryButton>}
          {plan.mayDelete && <SecondaryButton className="gap-2" onClick={onDelete} disabled={busy} aria-disabled={busy} data-parity-delete=""><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.parity.head.delete')}</SecondaryButton>}
        </div>
      </div>
      <Numbers level="feature" counts={plan.features} onShow={onShow} />
      <Numbers level="rule" counts={plan.rules} onShow={onShow} />
      {notes.map((key) => <p key={key} className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-parity-note-of={key.slice(key.lastIndexOf('.') + 1)}>{t(key, { name: plan.old.projectName })}</p>)}
    </section>
  )
}

/** How many features the agent looked at, what of it waits for a person, and the folder it goes on with. */
export function AgentBar({ plan, mayAsk, onAsk, onShow }: { plan: Pick<ParityPlan, 'agent' | 'mayDecide'>; mayAsk: boolean; onAsk(): void; onShow(level: 'feature', show: ParityShow): void }) {
  const { t } = useTranslation()
  const { looked, left, proposed, noPartner, next } = plan.agent
  const all = looked + left
  if (all === 0) return null
  const link = 'rounded text-left underline underline-offset-2 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
  return (
    <section aria-label={t('specs.parity.agent.title')} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border border-border px-4 py-3" data-parity-agent={left} data-parity-next-folder={next?.title ?? undefined}>
      <div className="flex min-w-0 flex-col gap-1 text-label-sm">
        <p>{left === 0 ? t('specs.parity.agent.all', { count: all, formatted: formatNumber(all) }) : t('specs.parity.agent.looked', { count: all, formatted: formatNumber(all), looked: formatNumber(looked) })}</p>
        {(proposed > 0 || noPartner > 0) && (
          <p className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
            {proposed > 0 && <button type="button" className={link} onClick={() => onShow('feature', 'proposed')} data-parity-proposed={proposed}>{t(plan.mayDecide ? 'specs.parity.agent.proposed' : 'specs.parity.agent.proposedFor', { count: proposed, formatted: formatNumber(proposed) })}</button>}
            {noPartner > 0 && <button type="button" className={link} onClick={() => onShow('feature', 'no_partner')} data-parity-no-partner={noPartner}>{t('specs.parity.agent.noPartner', { count: noPartner, formatted: formatNumber(noPartner) })}</button>}
          </p>
        )}
        {left > 0 && plan.mayDecide && <p className="text-foreground/70">{next?.title ? t('specs.parity.agent.next', { name: next.title }) : t('specs.parity.agent.hint')}</p>}
      </div>
      {mayAsk && left > 0 && plan.mayDecide && <SecondaryButton className="gap-2" onClick={onAsk} data-parity-ask=""><Bot aria-hidden="true" className="size-4 shrink-0" />{t(looked > 0 ? 'specs.parity.agent.goOn' : 'specs.parity.agent.ask')}</SecondaryButton>}
    </section>
  )
}

export function Filters({ query, words, onLevel, onShow, onWords }: { query: Pick<ParityQuery, 'level' | 'show'>; words: string; onLevel(level: 'feature' | 'rule'): void; onShow(show: ParityShow | null): void; onWords(words: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const rule = query.level === 'rule'
  const label = 'text-label-sm font-medium'
  return (
    <div role="search" aria-label={t('specs.parity.filter.label')} className="flex min-w-0 flex-wrap items-end gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-level`} className={label}>{t('specs.parity.filter.level')}</label>
        <select id={`${id}-level`} className={SPECS_FIELD} value={query.level} onChange={(event) => onLevel(event.target.value as 'feature' | 'rule')} data-parity-level="">
          <option value="feature">{t('specs.parity.filter.features')}</option>
          <option value="rule">{t('specs.parity.filter.rules')}</option>
        </select>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-show`} className={label}>{t('specs.parity.filter.show')}</label>
        <select id={`${id}-show`} className={SPECS_FIELD} value={query.show ?? ''} onChange={(event) => onShow((event.target.value || null) as ParityShow | null)} data-parity-show="">
          <option value="">{t(rule ? 'specs.parity.filter.allRules' : 'specs.parity.filter.allFeatures')}</option>
          {SHOW_GROUPS.map(({ key, shows }) => <optgroup key={key} label={t(key)}>{shows.map((s) => <option key={s} value={s}>{t(SHOW_KEYS[s])}</option>)}</optgroup>)}
        </select>
      </div>
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
        <label htmlFor={`${id}-q`} className={label}>{t('specs.parity.filter.search')}</label>
        <input id={`${id}-q`} type="search" className={SPECS_FIELD} value={words} maxLength={SEARCH_CHARS} onChange={(event) => onWords(event.target.value)} data-parity-search="" />
      </div>
    </div>
  )
}

type Dialog = { kind: 'change' } | { kind: 'delete' } | { kind: DecideKind; items: readonly ParityItem[]; reason: string } | { kind: 'pair' | 'proof'; item: ParityItem }
const DONE_KEYS = {
  accept: 'specs.parity.done.accepted',
  acceptAndDecide: 'specs.parity.done.acceptedAndDecided',
  refuse: 'specs.parity.done.refused',
  lookAgain: 'specs.parity.done.lookAgain',
  keep: 'specs.parity.done.kept',
  change: 'specs.parity.done.changed',
  drop: 'specs.parity.done.dropAsked',
  reopen: 'specs.parity.done.reopened',
  agree: 'specs.parity.done.agreed',
  refuseDrop: 'specs.parity.done.dropRefused',
  pair: 'specs.parity.done.paired',
  proof: 'specs.parity.done.proof',
  undo: 'specs.parity.done.undone',
} as const
type Done = { what: keyof typeof DONE_KEYS; count: number; batchId: string | null }

export interface PlanViewProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  exportClient: ExportClient
  plan: ParityPlan
  enabled: boolean
  query: ParityQuery
  /** Goes up when somebody changed something in the project. */
  seq: number
  onPlan(plan: ParityPlan): void
  onDeleted(): void
  onReload(): void
}

export function PlanView({ org, project, client, exportClient, plan, enabled, query, seq, onPlan, onDeleted, onReload }: PlanViewProps) {
  const { t } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id ?? null
  const chat = useFlag(PARITY_AGENT_FLAGS[0], org.orgId)
  const writes = useFlag(PARITY_AGENT_FLAGS[1], org.orgId)
  const skills = useFlag(PARITY_AGENT_FLAGS[2], org.orgId)
  const testsOn = useFlag('specs.tests', org.orgId)
  const params = { orgId: org.orgId, projectId: project.id, planId: plan.id }
  const { busy, problem, run, clear } = useAction()
  const exporting = useAction()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const statusLine = useRef<HTMLDivElement>(null)
  const listTop = useRef<HTMLDivElement>(null)

  // ---- the address ----
  const hrefWith = (patch: Partial<ParityQuery>) => `${window.location.pathname}${paritySearch({ ...query, ...patch }, window.location.search)}`
  const go = (patch: Partial<ParityQuery>, replace = true) => navigateShell(hrefWith(patch), { replace })
  const show = (level: 'feature' | 'rule', which: ParityShow | null) => go({ level, show: which, item: null }, false)
  const [words, setWords] = useTypedSearch(query.q, (q) => go({ q }))

  // ---- the list ----
  const listKey = `parity:${plan.id}:${query.level}:${query.show ?? ''}:${query.q}`
  const [list, pages] = usePagedList<ParityItem, PageAnswer<ParityItem> & { total: number }>(listKey, async (cursor) =>
    client.call('specs.parity.items', { params, query: { limit: PAGE, level: query.level, ...(query.show ? { show: query.show } : {}), ...(query.q ? { q: query.q } : {}), ...(cursor ? { cursor } : {}) } }),
  )
  const total = list.page?.total ?? null
  const ticked = useTicked(listKey, list.items)

  // ---- the one that is open ----
  const [open, setOpen] = useState<{ id: string; item: ParityItemDetail | null; problem: ParityProblem | null } | null>(null)
  const round = useRef(0)
  const itemId = query.item
  const readItem = useCallback(async () => {
    const mine = ++round.current
    if (!itemId) return setOpen(null)
    setOpen((now) => (now?.id === itemId ? now : { id: itemId, item: null, problem: null }))
    try {
      const item = await client.call('specs.parity.item', { params: { orgId: org.orgId, projectId: project.id, planId: plan.id, itemId } })
      if (mine === round.current) setOpen({ id: itemId, item, problem: null })
    } catch (error) {
      if (mine === round.current) setOpen((now) => ({ id: itemId, item: now?.id === itemId ? now.item : null, problem: parityProblem(error) }))
    }
  }, [client, org.orgId, project.id, plan.id, itemId])
  useEffect(() => void readItem(), [readItem])
  const featureId = open?.item?.level === 'feature' && open.item.old ? open.item.id : null
  const [rules, rulePages] = usePagedList<ParityItem>(`parity-rules:${featureId ?? ''}`, async (cursor) =>
    featureId ? client.call('specs.parity.items', { params, query: { limit: PAGE, level: 'rule', parent: featureId, ...(cursor ? { cursor } : {}) } }) : { items: [], nextCursor: null },
  )
  const tickedRules = useTicked(`rules:${featureId ?? ''}`, rules.items)
  const [parentOf, setParentOf] = useState<{ id: string; name: string } | null>(null)
  const parentId = open?.item?.parentId ?? null
  const parentName = open?.item ? (open.item.old ?? open.item.new[0]!).name : ''
  useEffect(() => setParentOf(parentId ? { id: parentId, name: parentName } : null), [parentId, parentName])

  // the names of the documents, for links to the features of both sides
  const [documents, setDocuments] = useState<ReadonlyMap<string, string>>(() => new Map())
  const oldProjectId = plan.old.mayRead && plan.old.state !== 'project_gone' ? (plan.old.project?.id ?? null) : null
  const wantsNames = itemId !== null
  useEffect(() => {
    if (!wantsNames) return
    let live = true
    const sides = [...new Set([project.id, ...(oldProjectId ? [oldProjectId] : [])])]
    // without them the names are no links, which is all that is lost
    void Promise.allSettled(sides.map((projectId) => client.call('specs.features.tree', { params: { orgId: org.orgId, projectId } }))).then((trees) => {
      if (live) setDocuments(new Map(trees.flatMap((tree) => (tree.status === 'fulfilled' ? tree.value.items.map((n) => [n.id, n.name] as const) : []))))
    })
    return () => {
      live = false
    }
  }, [client, org.orgId, project.id, oldProjectId, wantsNames])

  const refresh = () => {
    void pages.refresh()
    void readItem()
    if (featureId) void rulePages.refresh()
  }
  const again = useRef(refresh)
  again.current = refresh
  const seen = useRef(seq)
  useEffect(() => {
    if (seen.current === seq) return
    seen.current = seq
    again.current()
  }, [seq])

  // ---- what a person does ----
  const settle = (what: Done['what'], answer: ParityChanged, count = answer.items.length) => {
    setDialog(null)
    // in a personal space nobody has to agree: what was asked to drop is dropped
    setDone({ what: what === 'drop' && answer.items.every((i) => i.state === 'dropped') ? 'agree' : what, count, batchId: answer.batchId })
    onPlan(answer.plan)
    const now = new Map(answer.items.map((i) => [i.id, i]))
    const swap = (items: readonly ParityItem[]) => items.map((i) => now.get(i.id) ?? i)
    pages.update(swap)
    rulePages.update(swap)
    ticked.clear()
    tickedRules.clear()
    refresh()
  }
  // The buttons that were pressed are gone with the ticks: the line that says what happened, with Undo beside it, takes the
  // focus. An effect: a dialog that closes with the same change has given the focus back by then
  useEffect(() => {
    if (done) statusLine.current?.focus()
  }, [done])
  const attempt = async (action: () => Promise<void>) => {
    setDone(null)
    const failed = await run(action)
    if (failed?.stale) {
      refresh()
      onReload()
    }
  }
  const act = (what: ParityAct, items: readonly ParityItem[]) => {
    clear()
    if (what === 'change' || what === 'drop') {
      setDone(null)
      setDialog({ kind: what === 'change' ? 'changed' : 'dropped', items, reason: what === 'change' && items.length === 1 ? suggestedReason(items[0]!) : '' })
      return
    }
    const refs = items.map(refOf)
    void attempt(async () => {
      const answer =
        what === 'accept' || what === 'acceptAndDecide'
          ? await client.call('specs.parity.proposals', { params, body: { items: refs, answer: 'accept', ...(what === 'acceptAndDecide' ? { decide: true } : {}) } })
          : what === 'refuse' || what === 'lookAgain'
            ? await client.call('specs.parity.proposals', { params, body: { items: refs, answer: what === 'refuse' ? 'reject' : 'look_again' } })
            : what === 'agree'
              ? await client.call('specs.parity.second', { params, body: { items: refs, agree: true } })
              : await client.call('specs.parity.decide', { params, body: { items: refs, decision: what === 'keep' ? 'kept' : 'open' } })
      settle(what, answer)
    })
  }
  const refuseDrop = (items: readonly ParityItem[]) => {
    clear()
    setDone(null)
    setDialog({ kind: 'refuse', items, reason: '' })
  }
  const undo = (batchId: string) => void attempt(async () => settle('undo', await client.call('specs.parity.undo', { params, body: { batchId } })))
  const refused = problem ?? exporting.problem
  const refusedRead = () => {
    clear()
    exporting.clear()
  }
  const doExport = () =>
    void exporting.run(async () => {
      const res = await exportClient.download('specs.parity.export', { params, query: spreadsheetQuery() })
      saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), `${project.key}-parity.csv`))
    })

  // Back from the open one: to the row it was opened from
  const cameFrom = useRef<string | null>(null)
  useEffect(() => {
    if (itemId) {
      cameFrom.current = itemId
      setDone(null)
      return
    }
    const id = cameFrom.current
    cameFrom.current = null
    if (id) (document.querySelector<HTMLElement>(`[data-parity-open="${CSS.escape(id)}"]`) ?? listTop.current)?.focus()
  }, [itemId])

  const at = itemId ? list.items.findIndex((i) => i.id === itemId) : -1
  const neighbour = (i: ParityItem | undefined) => (i ? { href: hrefWith({ item: i.id }), name: entityLabel(i.old ?? i.new[0]!) } : null)
  const neighbours = useMemo(() => ({ previous: at > 0 ? list.items[at - 1] : undefined, next: at >= 0 ? list.items[at + 1] : undefined }), [at, list.items])
  const filtered = query.show !== null || query.q !== ''
  const detail = open?.item ?? null

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {!itemId && (
        <>
          <PlanHead orgId={org.orgId} projectId={project.id} plan={plan} enabled={enabled} busy={busy} exporting={exporting.busy} onShow={show} onExport={doExport} onChange={() => setDialog({ kind: 'change' })} onDelete={() => setDialog({ kind: 'delete' })} />
          <AgentBar plan={plan} mayAsk={enabled && chat && writes && skills} onAsk={() => askToPair(org.orgId, project.id, plan)} onShow={show} />
          <Filters query={query} words={words} onLevel={(level) => go({ level })} onShow={(which) => go({ show: which })} onWords={setWords} />
          <div ref={listTop} tabIndex={-1} className="flex min-w-0 flex-col gap-3 focus-visible:outline-none">
            {total !== null && list.status === 'ready' && filtered && <p className="text-label-sm text-foreground/70" data-parity-total={total}>{t(query.level === 'rule' ? 'specs.parity.filter.foundRules' : 'specs.parity.filter.found', { count: total, formatted: formatNumber(total) })}</p>}
            {list.status === 'loading' && <SkeletonRows rows={4} label={t('specs.parity.loading')} />}
            {list.status === 'error' && <SpecsProblemNotice problem={parityProblem(list.error)} onRetry={() => void pages.load()} />}
            {list.status === 'ready' && list.items.length === 0 && (
              <ProjectEmpty icon={ArrowRight} data-parity-empty={filtered ? 'filter' : ''}>
                <p className="text-label-sm text-muted-foreground">{t(filtered ? 'specs.parity.filter.noMatch' : query.level === 'rule' ? 'specs.parity.noRules' : 'specs.parity.noFeatures')}</p>
              </ProjectEmpty>
            )}
            {list.items.length > 0 && <ItemsTable level={query.level} list={list} plan={plan} caption={plan.name} indent={!filtered} ticked={ticked.ticked} busy={busy} hrefOf={(i) => hrefWith({ item: i.id })} onTick={ticked.set} onAct={act} onRefuseDrop={refuseDrop} />}
            {list.status === 'ready' && list.error !== null && <SpecsProblemNotice problem={parityProblem(list.error)} />}
            {list.hasMore && <div><SecondaryButton onClick={() => void pages.loadMore()} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-parity-more="">{list.loadingMore ? t('specs.parity.loading') : t('specs.parity.more')}</SecondaryButton></div>}
          </div>
        </>
      )}
      {itemId && !detail && (open?.problem ? (
        <div className="flex flex-col items-start gap-3">
          <SpecsProblemNotice problem={open.problem} onRetry={() => void readItem()} />
          <PrimaryButton onClick={() => go({ item: null })} data-parity-back-problem="">{t('specs.parity.detail.back')}</PrimaryButton>
        </div>
      ) : <SkeletonRows rows={4} label={t('specs.parity.loading')} />)}
      {itemId && detail && detail.id === itemId && (
        <ItemDetailView
          orgSlug={org.slug}
          projectKey={project.key}
          plan={plan}
          item={detail}
          documents={documents}
          busy={busy}
          testsOn={testsOn}
          backHref={hrefWith({ item: null })}
          membersHref={addSomebodyHref(org.slug, project)}
          previous={neighbour(neighbours.previous)}
          next={neighbour(neighbours.next)}
          parent={parentOf ? { href: hrefWith({ item: parentOf.id }), name: parentOf.name } : null}
          onAct={act}
          onRefuseDrop={refuseDrop}
          onPair={() => setDialog({ kind: 'pair', item: detail })}
          onProof={() => setDialog({ kind: 'proof', item: detail })}
          status={open?.problem ? <SpecsProblemNotice problem={open.problem} /> : null}
        >
          {featureId && (rules.status !== 'ready' || rules.items.length > 0 || rules.error !== null) && (
            <section className="flex min-w-0 flex-col gap-3" aria-labelledby="parity-rules" data-parity-rules={detail.rules?.total ?? 0}>
              <h3 id="parity-rules" className="text-label-sm font-semibold">{t('specs.parity.detail.rules')}</h3>
              {rules.status === 'loading' && <SkeletonRows rows={3} label={t('specs.parity.loading')} />}
              {rules.error !== null && <SpecsProblemNotice problem={parityProblem(rules.error)} onRetry={rules.status === 'error' ? () => void rulePages.load() : undefined} />}
              {rules.items.length > 0 && <ItemsTable level="rule" oneFeature list={rules} plan={plan} caption={t('specs.parity.detail.rules')} ticked={tickedRules.ticked} busy={busy} hrefOf={(i) => hrefWith({ item: i.id })} onTick={tickedRules.set} onAct={act} onRefuseDrop={refuseDrop} />}
              {rules.hasMore && <div><SecondaryButton onClick={() => void rulePages.loadMore()} disabled={rules.loadingMore} aria-disabled={rules.loadingMore} data-parity-more-rules="">{rules.loadingMore ? t('specs.parity.loading') : t('specs.parity.more')}</SecondaryButton></div>}
            </section>
          )}
        </ItemDetailView>
      )}

      <AtFoot>
        <SaidAtFoot
          boxRef={statusLine}
          onDismiss={() => setDone(null)}
          {...(done ? { 'data-parity-done': done.what } : {})}
          actions={done?.batchId && done.what !== 'undo' && <SecondaryButton className="h-7 shrink-0 gap-1.5 px-2 pointer-coarse:h-11" onClick={() => undo(done.batchId!)} disabled={busy} aria-disabled={busy} data-parity-undo=""><Undo2 aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.parity.undo')}</SecondaryButton>}
        >
          {done && (decidedNothing(done) ? t('specs.parity.done.nothingDecided') : t(DONE_KEYS[done.what], { count: done.count, formatted: formatNumber(done.count) }))}
        </SaidAtFoot>
        {refused && <RefusedAtFoot onDismiss={refusedRead}><SpecsProblemNotice problem={refused} /></RefusedAtFoot>}
      </AtFoot>
      {dialog?.kind === 'change' && <PlanDialog orgId={org.orgId} project={project} client={client} plan={plan} onClose={() => setDialog(null)} onSaved={(saved) => { setDialog(null); onPlan(saved); refresh() }} />}
      {dialog?.kind === 'delete' && <DeletePlanDialog orgId={org.orgId} projectId={project.id} client={client} plan={plan} onClose={() => setDialog(null)} onDeleted={onDeleted} />}
      {(dialog?.kind === 'changed' || dialog?.kind === 'dropped' || dialog?.kind === 'refuse') && (
        <ReasonDialog orgId={org.orgId} projectId={project.id} planId={plan.id} client={client} kind={dialog.kind} items={dialog.items} reason={dialog.reason} me={me} personal={org.personal} agrees={plan.othersAgree} membersHref={addSomebodyHref(org.slug, project)} onClose={() => { setDialog(null); refresh() }} onDone={(answer) => settle(dialog.kind === 'changed' ? 'change' : dialog.kind === 'dropped' ? 'drop' : 'refuseDrop', answer)} />
      )}
      {dialog?.kind === 'pair' && <PairDialog orgId={org.orgId} projectId={project.id} client={client} plan={plan} item={dialog.item} onClose={() => { setDialog(null); refresh() }} onDone={(answer) => settle('pair', answer)} />}
      {dialog?.kind === 'proof' && <ProofDialog orgId={org.orgId} projectId={project.id} client={client} planId={plan.id} item={dialog.item} onClose={() => { setDialog(null); refresh() }} onDone={(answer) => settle('proof', answer)} />}
    </div>
  )
}
