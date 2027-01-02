/**
 * NXT-1: one list of what to do in other systems, `/o/:orgSlug/specs/:projectKey/actions/:listId` (docs/specs/outside-actions.md): the
 * entries by system on the left, the one that is open on the right, and below its line where the page is narrow. What can be done is ticked;
 * **Do the 8 that are ticked** shows them whole and asks (`ApproveDialog`). Nothing is written before that yes.
 */
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleSlash, KeyRound, ListChecks, RotateCcw } from 'lucide-react'
import { memberAllows, OUTSIDE_ACTION_LIMITS, type OutsideAction, type OutsideActionAccount, type OutsideList, type SpecProjectDetail } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { PageBar, type PageBarActions } from '../components/PageBar'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import { useSendOf } from '../hooks/use-send'
import { useInAddress } from '../hooks/useInAddress'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { outsideActionsPath, outsideListPath } from '../paths'
import { AccountDialog, AccountsDialog } from './AccountDialogs'
import { ApproveDialog } from './ApproveDialog'
import { EntryCard } from './EntryCard'
import {
  bySystem, canApprove, detailOf, entryOf, factOf, hinderedOf, KIND_KEYS, listProblemKey, listSourceHref, nameOf, NO_TICKS, saidOf, ticksOf, titleOf, withEntry, withTick, type Draft, type Hindered, type OwnTicks, type ProjectPlace,
} from './model'
import { EntryChip } from './parts'
import { outsideProblem, useOutsideList, type OpenList } from './use-outside-list'

/** From this width of the page on, in pixels at the usual text size, the open entry stands beside the list. */
const BESIDE_PX = 800
/** Below it the bar has no room for its main button, which is in its menu then: it stands below the list too, where whoever read all of it is. */
const BAR_PX = 540

/** Whether the element is as wide as that: the agent beside the page takes room without the window changing. */
function useHasRoom(box: RefObject<HTMLElement>, from: number): boolean {
  const [hasRoom, setRoom] = useState(true)
  useEffect(() => {
    const element = box.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () => setRoom(element.clientWidth >= from * (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [box, from])
  return hasRoom
}

const reasked = (list: OutsideList) =>
  list.from === 'meeting' && list.fileId ? { from: 'meeting' as const, fileId: list.fileId }
  : list.from === 'run' && list.run ? { from: 'run' as const, runId: list.run.id }
  : list.from === 'decision' && list.point ? { from: 'decision' as const, pointId: list.point.id }
  : list.from === 'question' && list.ask ? { from: 'question' as const, ask: list.ask }
  : null

interface HindrancesProps {
  hindered: readonly Hindered[]
  org: CurrentOrg
  mayAllow: boolean
  onAccount(connectionId: string): void
}
/** What keeps some of them from being done, said once, with what to do about it. */
function Hindrances({ hindered, org, mayAllow, onAccount }: HindrancesProps) {
  const { t, i18n } = useTranslation()
  if (hindered.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-2" aria-label={t('specs.outsideActions.hindered.label')}>
      {hindered.map((h) => {
        const n = { count: h.count, number: formatNumber(h.count), system: h.system, kinds: formatList(h.kinds.map((kind) => t(KIND_KEYS[kind])), { locale: i18n.language || 'en' }) }
        return (
          <li key={`${h.why}:${h.connectionId}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-outside-hindered={h.why}>
            <p className="min-w-0 flex-1 basis-56 wrap-anywhere">
              {h.why === 'no_account' ? t('specs.outsideActions.hindered.noAccount', n)
                : h.why === 'account_ended' ? t('specs.outsideActions.hindered.accountEnded', n)
                : h.why === 'kind_not_allowed' ? t(mayAllow ? 'specs.outsideActions.hindered.kindOwner' : 'specs.outsideActions.hindered.kind', n)
                : h.why === 'connection_paused' ? t('specs.outsideActions.hindered.paused', n)
                : h.why === 'connection_gone' ? t('specs.outsideActions.hindered.gone', n)
                : t('specs.outsideActions.hindered.noRight', n)}
            </p>
            {(h.why === 'no_account' || h.why === 'account_ended') && h.connectionId && (
              <SecondaryButton className="!px-3 !py-1 !text-label-sm" onClick={() => onAccount(h.connectionId!)} data-outside-connect={h.connectionId}>{t('specs.outsideActions.hindered.connect', n)}</SecondaryButton>
            )}
            {h.why === 'kind_not_allowed' && mayAllow && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/connections#outside-actions`} className={`${SPECS_LINK} text-accent`}>{t('specs.outsideActions.hindered.openSettings')}</ShellLink>}
          </li>
        )
      })}
    </ul>
  )
}

interface LineProps {
  entry: OutsideAction
  isOpen: boolean
  isInline: boolean
  isTicked: boolean
  /** Null: nobody who looks decides about it. */
  onTick: ((isOn: boolean) => void) | null
  onOpen(): void
}
function Line({ entry: e, isOpen, isInline, isTicked, onTick, onOpen }: LineProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const isOut = e.state === 'left_out'
  return (
    <div className={`flex min-w-0 items-start gap-1 rounded-lg pe-2 ${isOpen ? 'bg-accent-tint' : 'hover:bg-foreground/[0.03]'}`}>
      {onTick && canApprove(e) ? (
        <label className="grid size-9 shrink-0 cursor-pointer place-items-center pointer-coarse:size-11">
          <input type="checkbox" className="size-4 accent-accent-solid" checked={isTicked} aria-labelledby={`${id}-name`} aria-describedby={`${id}-detail`} onChange={(event) => onTick(event.target.checked)} data-outside-tick={e.id} />
        </label>
      ) : (
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center text-secondary pointer-coarse:size-11">{e.state === 'done' ? <Check className="size-4 text-accent" /> : isOut ? <CircleSlash className="size-3.5" /> : null}</span>
      )}
      <button
        type="button" onClick={onOpen} aria-expanded={isInline ? isOpen : undefined} aria-current={!isInline && isOpen ? 'true' : undefined} data-outside-open={e.id}
        className="flex min-h-9 min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-sm py-2 text-start text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
      >
        <span className="min-w-0 flex-1 basis-40 wrap-anywhere">
          <bdi id={`${id}-name`} className={isOut ? 'text-secondary line-through' : 'font-medium'}>{nameOf(e, t)}</bdi>{' '}
          <span id={`${id}-detail`} className="text-secondary" dir="auto">{detailOf(e, t, i18n.language || 'en')}</span>
        </span>
        <EntryChip entry={e} />
      </button>
    </div>
  )
}

interface ListViewProps {
  org: CurrentOrg
  list: OutsideList
  open: OpenList
  at: ProjectPlace
  entryId: string | null
  ticked: ReadonlySet<string>
  mayAllow: boolean
  onEntry(id: string | null): void
  onTick(entry: OutsideAction, isOn: boolean): void
  onAccount(connectionId: string): void
}
/** The two cards: the entries by system, and the one that is open. */
export function ListView({ org, list, open, at, entryId, ticked, mayAllow, onEntry, onTick, onAccount }: ListViewProps) {
  const { t } = useTranslation()
  const headingId = useId()
  const box = useRef<HTMLDivElement>(null)
  const hasRoom = useHasRoom(box, BESIDE_PX)
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({})
  const groups = useMemo(() => bySystem(list.entries), [list.entries])
  const mayDecide = list.canLook || list.entries.some((e) => e.allowed.length > 0)
  // beside the list one is always open; below its line only the one that somebody pressed
  const asked = list.entries.find((e) => e.id === entryId) ?? null
  const shown = asked ?? (hasRoom ? (groups[0]?.entries[0] ?? null) : null)
  const card = (e: OutsideAction) => (
    <EntryCard
      key={e.id} entry={e} list={list} at={at} open={open} headingId={headingId} draft={e.allowed.includes('change') ? (drafts[e.id] ?? null) : null}
      onDraft={(draft) => setDrafts(({ [e.id]: _, ...rest }) => (draft ? { ...rest, [e.id]: draft } : rest))}
    />
  )
  const press = (e: OutsideAction) => {
    if (!hasRoom) return onEntry(asked?.id === e.id ? null : e.id)
    onEntry(e.id)
    focusSoon(() => document.getElementById(headingId))
  }
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-3">
      <Hindrances hindered={mayDecide ? hinderedOf(list.entries) : []} org={org} mayAllow={mayAllow} onAccount={onAccount} />
      <div className={hasRoom ? 'grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,27rem)] items-start gap-4' : 'min-w-0'}>
        <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-2 sm:p-4`} data-outside-entries={list.entries.length}>
          {groups.map((g) => (
            <section key={g.connectionId ?? 'here'} aria-labelledby={`${headingId}-${g.connectionId ?? 'here'}`} className="flex min-w-0 flex-col border-b border-border pb-2 last:border-0 last:pb-0" data-outside-system={g.system ?? ''}>
              <h2 id={`${headingId}-${g.connectionId ?? 'here'}`} className="px-2 pb-1 text-label font-semibold">{g.system ?? t('specs.outsideActions.here')} <span className="ms-1 text-label-sm font-normal text-secondary tabular-nums">{formatNumber(g.entries.length)}</span></h2>
              <ul className="flex min-w-0 flex-col">
                {g.entries.map((e) => (
                  <li key={e.id} className="min-w-0" data-outside-entry={e.id} data-kind={e.kind} data-state={e.state}>
                    <Line entry={e} isOpen={shown?.id === e.id} isInline={!hasRoom} isTicked={ticked.has(e.id)} onTick={mayDecide ? (isOn) => onTick(e, isOn) : null} onOpen={() => press(e)} />
                    {!hasRoom && asked?.id === e.id && <div className="border-b border-border px-2 pt-2 pb-4">{card(e)}</div>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        {hasRoom && shown && (
          <section
            aria-labelledby={headingId} className={`${SPECS_PANEL} sticky top-0 max-h-[calc(100dvh-7.5rem)] min-w-0 overflow-y-auto p-4`}
            onKeyDown={(event) => {
              // back to the line that was pressed; in a field Escape is the field's
              if (event.key !== 'Escape' || event.defaultPrevented || (event.target as Element).closest('input, textarea, select')) return
              focusSoon(() => box.current?.querySelector<HTMLElement>(`[data-outside-open="${CSS.escape(shown.id)}"]`) ?? null)
            }}
          >
            {card(shown)}
          </section>
        )}
      </div>
    </div>
  )
}

/** What follows and cannot be done from here. */
function Rest({ rest }: { rest: OutsideList['rest'] }) {
  const { t } = useTranslation()
  const id = useId()
  if (rest.length === 0) return null
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 text-label-sm`} data-outside-rest={rest.length}>
      <h2 id={id} className="text-label font-semibold">{t('specs.outsideActions.rest.title')}</h2>
      <p className="text-secondary">{t('specs.outsideActions.rest.about')}</p>
      <ul className="flex list-disc flex-col gap-1.5 ps-5">{rest.map((r, i) => <li key={i} className="wrap-anywhere"><bdi>{r.words}</bdi> {r.why && <span className="text-secondary" dir="auto">{r.why}</span>}</li>)}</ul>
    </section>
  )
}

export interface OutsideListPageViewProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  listId: string
}
export function OutsideListOf({ org, project, client, listId }: OutsideListPageViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const heading = usePageHeadingFocus()
  const place = { orgId: org.orgId, projectId: project.id }
  const at: ProjectPlace = { orgSlug: org.slug, projectKey: project.key }
  const open = useOutsideList(client, place, listId)
  const [entryId, setEntry] = useInAddress(entryOf, withEntry)
  const [own, setOwn] = useState<OwnTicks>(NO_TICKS)
  const [isAsking, setAsking] = useState(false)
  const [accounts, setAccounts] = useState<OutsideActionAccount | 'all' | null>(null)
  /** What was just done to the whole list, in words, and the entries that one press brings back. */
  const [said, setSaid] = useState<{ words: string; left: readonly string[] } | { yes: readonly string[] } | null>(null)
  const status = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLElement>(null)
  const hasBar = useHasRoom(box, BAR_PX)
  const look = useSendOf(outsideProblem, open.reload)
  const list = open.state.status === 'ready' ? open.state.list : null
  const title = list ? titleOf(list, t) : t('specs.outsideActions.lists.title')
  const ticked = useMemo(() => ticksOf(list?.entries ?? [], own), [list, own])
  const toDo = useMemo(() => (list?.entries ?? []).filter((e) => ticked.has(e.id)), [list, ticked])
  if (open.state.status === 'error' && open.state.problem.gone) return <NotFoundPage />

  const waiting = list?.entries.filter((e) => e.allowed.includes('leave_out')) ?? []
  const mayDecide = waiting.length > 0
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const tooMany = toDo.length - OUTSIDE_ACTION_LIMITS.together
  const doIt = {
    label: toDo.length === 0 ? t('specs.outsideActions.act.doNone') : t('specs.outsideActions.act.do', n(toDo.length)),
    notNow: toDo.length === 0 ? t('specs.outsideActions.act.tickFirst') : tooMany > 0 ? t('specs.outsideActions.act.tooMany', { ...n(tooMany), max: OUTSIDE_ACTION_LIMITS.together }) : undefined,
    onSelect: () => {
      open.clear()
      setAsking(true)
    },
  }
  const actions: PageBarActions = [
    mayDecide && {
      id: 'discard', label: t('specs.outsideActions.act.discard'), icon: CircleSlash, busy: open.busy?.action === 'leave_out', data: { 'data-outside-discard': '' },
      onSelect: () => {
        const ids = waiting.map((e) => e.id)
        void open.leaveOut(ids, true).then((isDone) => {
          if (!isDone) return
          setSaid({ words: t('specs.outsideActions.said.discarded', n(ids.length)), left: ids })
          focusSoon(() => status.current)
        })
      },
    },
    mayDecide && { id: 'approve', ...doIt, icon: Check, primary: true, data: { 'data-outside-do': String(toDo.length) } },
  ]
  const again = list && list.canLook && list.state !== 'looking' ? reasked(list) : null
  const lookAgain = () => void look.send(async () => {
    const leadOn = wayFromHere()
    const made = await client.call('specs.outsideActions.look', { params: place, body: again! })
    leadOn(outsideListPath(org.slug, project.key, made.id))
  })
  const connect = (connectionId: string) => void look.send(async () => {
    const { accounts: all } = await client.call('specs.outsideActionAccounts.list', { params: { orgId: org.orgId } })
    setAccounts(all.find((a) => a.connectionId === connectionId) ?? 'all')
  })
  const source = list && listSourceHref(list, at)
  const mayAllow = memberAllows(org, 'knowledge.connect')
  return (
    <ProjectFrame
      orgSlug={org.slug} project={project} current="outsideActions" title={title}
      bar={
        <PageBar
          title={title} headingRef={heading} fact={list && factOf(list, t)} actions={actions}
          menu={[
            { id: 'list', entries: [
              again && { id: 'again', label: t('specs.outsideActions.act.lookAgain'), icon: RotateCcw, busy: look.busy, onSelect: lookAgain },
              { id: 'accounts', label: t('specs.outsideActions.accounts.title'), icon: KeyRound, onSelect: () => setAccounts('all') },
              { id: 'all', label: t('specs.outsideActions.lists.all'), icon: ListChecks, href: outsideActionsPath(org.slug, project.key) },
            ] },
          ]}
        />
      }
    >
      <section ref={box} aria-label={title} aria-busy={open.state.status === 'loading' || list?.state === 'looking'} className="flex min-w-0 flex-col gap-4" data-outside-list={list?.state ?? open.state.status}>
        {open.state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.outsideActions.loading')} />}
        {open.state.status === 'error' && <SpecsProblemNotice problem={open.state.problem} onRetry={open.retry} />}
        {list && (
          <>
            <p className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-outside-about="">
              {source ? <ShellLink href={source} className={`${SPECS_LINK} text-accent`}><bdi>{list.title}</bdi></ShellLink> : <bdi>{list.ask ?? list.title}</bdi>}{' '}
              {list.askedBy ? t('specs.outsideActions.askedBy', { name: list.askedBy.name || t('specs.outsideActions.somebody'), when: formatDateTime(list.createdAt, { locale }) }) : formatDateTime(list.createdAt, { locale })}{' '}
              {mayDecide && <strong className="font-medium text-foreground">{t('specs.outsideActions.nothingYet')}</strong>}
            </p>
            <div ref={status} role="status" data-press-result="" tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-label-sm font-medium outline-none empty:hidden" data-outside-said="">
              {said && <span>{'yes' in said ? saidOf(list.entries, said.yes, t) : said.words}</span>}
              {said && 'left' in said && said.left.length > 0 && (
                <SecondaryButton className="!px-3 !py-1 !text-label-sm" disabled={open.busy !== null} data-outside-bring-back="" onClick={() => void open.leaveOut(said.left, false).then((isDone) => {
                  if (!isDone) return
                  setSaid({ words: t('specs.outsideActions.said.broughtBack', n(said.left.length)), left: [] })
                  focusSoon(() => status.current)
                })}>{t('specs.outsideActions.act.bringAllBack', n(said.left.length))}</SecondaryButton>
              )}
            </div>
            {list.state === 'looking' && (
              <div role="status" className="flex min-w-0 flex-col gap-3 text-label-sm" data-outside-looking="">
                <p>{t('specs.outsideActions.looking')}</p>
                {list.entries.length === 0 && <SkeletonRows rows={5} label={t('specs.outsideActions.looking')} />}
              </div>
            )}
            {list.state === 'failed' && (
              <div role="alert" className="flex min-w-0 flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm" data-outside-failed={list.problem ?? ''}>
                <p>{t(listProblemKey(list.problem))}</p>
                {again && <SecondaryButton disabled={look.busy} onClick={lookAgain}>{t('specs.outsideActions.act.lookAgain')}</SecondaryButton>}
              </div>
            )}
            <SpecsProblemNotice problem={look.problem} />
            {!isAsking && open.problem && entryId === null && <SpecsProblemNotice problem={open.problem} />}
            {list.state === 'ready' && list.entries.length === 0 && (
              <ProjectEmpty icon={ListChecks} data-outside-empty=""><p className="text-label-sm text-muted-foreground">{t(list.rest.length > 0 ? 'specs.outsideActions.emptyButRest' : 'specs.outsideActions.empty')}</p></ProjectEmpty>
            )}
            {list.entries.length > 0 && (
              <ListView org={org} list={list} open={open} at={at} entryId={entryId} ticked={ticked} mayAllow={mayAllow} onEntry={setEntry} onTick={(e, isOn) => setOwn((was) => withTick(was, [e], isOn))} onAccount={connect} />
            )}
            {!hasBar && mayDecide && (
              <div className="flex min-w-0 flex-col gap-1.5">
                <PrimaryButton className="w-full" disabled={doIt.notNow !== undefined} onClick={doIt.onSelect} data-outside-do-below="">{doIt.label}</PrimaryButton>
                {doIt.notNow && <p className="text-label-sm text-secondary">{doIt.notNow}</p>}
              </div>
            )}
            <Rest rest={list.rest} />
          </>
        )}
      </section>
      {isAsking && (
        <ApproveDialog
          entries={toDo} open={open}
          onClose={() => {
            open.clear()
            setAsking(false)
          }}
          onDone={(ids) => {
            setAsking(false)
            setSaid({ yes: ids })
            focusSoon(() => status.current)
          }}
        />
      )}
      {accounts === 'all' && <AccountsDialog client={client} orgId={org.orgId} onClose={() => setAccounts(null)} onChanged={open.reload} />}
      {accounts !== null && accounts !== 'all' && (
        <AccountDialog
          client={client} orgId={org.orgId} account={accounts} onClose={() => setAccounts(null)}
          onSaved={(saved) => {
            setAccounts(null)
            setSaid({ words: t('specs.outsideActions.said.account', { name: saved.account ?? '', system: saved.name }), left: [] })
            open.reload()
            focusSoon(() => status.current)
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function OutsideListPage({ projectKey, listId, client = platform }: { projectKey: string; listId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <OutsideListOf key={`${org.orgId}:${project.id}:${listId}`} org={org} project={project} client={client} listId={listId} />} />
}
