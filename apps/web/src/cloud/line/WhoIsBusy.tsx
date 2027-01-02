/**
 * TIM-4: **Who is busy?**: how many workspaces run and may run, the person's own requests that wait, and what goes on in each workspace. Own work is stopped
 * here; the people of another one are asked, once an hour, and nothing of theirs is stopped.
 *
 * It says what the platform says to this person: the names of projects that they may open, and of nobody's chat whose it is. It stands in a dialog on the
 * pages of the agent (`WhoIsBusyDialog`), and as a part of the page Agents in Cowork.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Hourglass, Moon, UserRound } from 'lucide-react'
import { createIdempotencyKey, type BusyWorkspace, type WaitingWork, type WorkspaceLine, type WorkspaceWork, type WorkspaceWorkRef } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { apart, nameProps } from '../../shell/display'
import { detailString, retryAfterOf, statusOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { useNow } from '../../shell/use-now'
import { agentsProblem, type AgentsProblem } from '../agents/agents-errors'
import { kindWords, sinceWords, startWords, stopWords, waitsOf, workPlace, workspaceWords } from './line-words'
import { useWorkspaceLine, type LineClient } from './line-store'
import { stopWork } from './stop-work'

const SMALL = 'min-h-7 shrink-0 px-2.5 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11'
const ROW = 'flex min-w-0 items-start gap-2.5 py-2.5'

export interface LinePlace {
  client: LineClient
  orgId: string
  /** On a page of a project: people who are only in that project may read it there. */
  projectId: string | null
}

type Done = 'stopped' | 'asked'
interface Acts {
  /** The row whose button was pressed and has no answer yet. */
  under: string | null
  done: Readonly<Record<string, Done>>
  problem: { at: string; problem: AgentsProblem } | null
  stop(at: string, work: WorkspaceWorkRef): void
  ask(workspaceId: string): void
}

function askProblem(error: unknown): AgentsProblem {
  if (statusOf(error) === 429) return { key: 'cloud.line.ask.again', values: { count: Math.max(1, Math.ceil((retryAfterOf(error) ?? 3600) / 60)) } }
  if (statusOf(error) === 404) return { key: 'cloud.line.ask.over' }
  if (statusOf(error) === 409) return { key: detailString(error, 'reason') === 'not_in_line' ? 'cloud.line.ask.notWaiting' : 'cloud.line.ask.over' }
  return agentsProblem(error)
}

function useActs({ client, orgId }: LinePlace, load: () => Promise<void>, onStopped?: () => void): Acts {
  const [state, setState] = useState<Pick<Acts, 'under' | 'done' | 'problem'>>({ under: null, done: {}, problem: null })
  const press = async (at: string, what: Done, act: () => Promise<unknown>, of: (error: unknown) => AgentsProblem) => {
    if (state.under !== null) return
    setState((s) => ({ ...s, under: at, problem: null }))
    try {
      await act()
      setState((s) => ({ ...s, under: null, done: { ...s.done, [at]: what } }))
      if (what === 'stopped') onStopped?.()
    } catch (error) {
      const problem = of(error)
      setState((s) => ({ ...s, under: null, problem: problem.silent ? null : { at, problem } }))
    }
    void load()
  }
  return {
    ...state,
    stop: (at, work) => void press(at, 'stopped', () => stopWork(client, orgId, work), (error) => agentsProblem(error)),
    ask: (workspaceId) => void press(workspaceId, 'asked', () => client.call('workspaces.line.ask', { params: { orgId, workspaceId }, body: {} }, { idempotencyKey: createIdempotencyKey() }), askProblem),
  }
}

function RowProblem({ acts, at }: { acts: Acts; at: string }) {
  const { t } = useTranslation()
  if (acts.problem?.at !== at) return null
  return <p role="alert" className="basis-full wrap-anywhere text-destructive" data-line-row-problem="">{t(acts.problem.problem.key, acts.problem.problem.values)}</p>
}

function Mine({ entry, line, acts, locale }: { entry: WaitingWork; line: WorkspaceLine; acts: Acts; locale: string }) {
  const { t } = useTranslation()
  const name = entry.title ?? kindWords(entry.kind, t, entry.work)
  const label = t('cloud.line.row.waits', { place: formatNumber(entry.place, { locale }) })
  return (
    <li className={ROW} data-line-mine={entry.id}>
      <Hourglass aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-48">
          <p className="wrap-anywhere"><span className="font-medium">{kindWords(entry.kind, t, entry.work)}</span>{entry.title && <>{': '}<span {...nameProps(entry.title, 300)} /></>}</p>
          <p className="wrap-anywhere text-foreground/70">{[label, ...(entry.project ? [apart(entry.project.name)] : [])].join(' · ')}</p>
          <p className="wrap-anywhere text-foreground/70">{startWords(waitsOf(line, entry), t, locale)}</p>
        </div>
        {entry.work && (
          <SecondaryButton className={SMALL} disabled={acts.under !== null} aria-busy={acts.under === entry.id || undefined} aria-label={t(entry.work.type === 'recovery' ? 'cloud.line.pauseOf' : 'cloud.line.outOf', { name })} onClick={() => acts.stop(entry.id, entry.work!)} data-line-out="">
            {entry.work.type === 'recovery' ? t('cloud.line.pause') : t('cloud.line.outShort')}
          </SecondaryButton>
        )}
        <RowProblem acts={acts} at={entry.id} />
      </div>
    </li>
  )
}

function Work({ work, acts, now, locale }: { work: WorkspaceWork; acts: Acts; now: number; locale: string }) {
  const { t } = useTranslation()
  const name = work.title ?? kindWords(work.kind, t)
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5" data-line-work={work.kind} data-line-work-mine={work.mine || undefined}>
      <div className="min-w-0 flex-1 basis-48">
        <p className="wrap-anywhere"><span className="font-medium">{kindWords(work.kind, t)}</span>{work.title && <>{': '}<span {...nameProps(work.title, 300)} /></>}</p>
        <p className="wrap-anywhere text-foreground/70">{workPlace(work, now, t, locale).join(' · ')}</p>
      </div>
      {work.work && (
        <SecondaryButton className={SMALL} disabled={acts.under !== null || acts.done[work.id] === 'stopped'} aria-busy={acts.under === work.id || undefined} aria-label={t(work.work.type === 'recovery' ? 'cloud.line.pauseOf' : 'cloud.line.stopOf', { name })} onClick={() => acts.stop(work.id, work.work!)} data-line-stop="">
          {acts.done[work.id] === 'stopped' ? t('cloud.line.stopping') : stopWords(work.work, t)}
        </SecondaryButton>
      )}
      <RowProblem acts={acts} at={work.id} />
    </li>
  )
}

function Busy({ workspace, acts, now, locale }: { workspace: BusyWorkspace; acts: Acts; now: number; locale: string }) {
  const { t } = useTranslation()
  const isPersons = workspace.of === 'person' || workspace.of === 'thread'
  const Icon = workspace.state !== 'works' ? Moon : isPersons ? UserRound : Bot
  const own = isPersons && workspace.mine && !workspace.work.some((w) => w.work)
  const words = workspaceWords(workspace, t)
  const stops: WorkspaceWorkRef | null = workspace.of !== 'thread' ? { type: 'workspace', workspaceId: workspace.workspaceId } : workspace.threadOf ? { type: 'thread_machine', workspaceId: workspace.threadOf, machineId: workspace.workspaceId } : null
  const below = [
    ...(workspace.project && workspace.work.length === 0 ? [apart(workspace.project.name)] : []),
    ...(isPersons ? (own ? [t('cloud.line.you')] : workspace.owner?.displayName ? [apart(workspace.owner.displayName)] : []) : []),
    ...(workspace.state === 'rests' ? [t('cloud.line.busy.rests')] : workspace.state === 'stops' ? [t('cloud.line.busy.stops')] : [sinceWords(workspace.since, now, t, locale)]),
  ]
  const hasHead = isPersons || workspace.work.length === 0
  return (
    <li className={ROW} data-line-busy={workspace.workspaceId} data-line-state={workspace.state} data-line-of={workspace.of}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/65" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
        <div id={`busy-${workspace.workspaceId}`} className="flex min-w-0 flex-1 basis-48 flex-col gap-2">
          {hasHead && (
            <div className="min-w-0">
              <p className="wrap-anywhere"><span className="font-medium" {...(workspace.of === 'person' && workspace.name ? nameProps(workspace.name, 300) : { children: words })} /></p>
              <p className="wrap-anywhere text-foreground/70">{below.join(' · ')}</p>
            </div>
          )}
          {workspace.work.length > 0 && <ul className="flex min-w-0 flex-col gap-2">{workspace.work.map((w) => <Work key={w.id} work={w} acts={acts} now={now} locale={locale} />)}</ul>}
        </div>
        {own && stops && workspace.state === 'works' && (
          <SecondaryButton className={SMALL} disabled={acts.under !== null || acts.done[workspace.workspaceId] === 'stopped'} aria-label={t('cloud.line.stopOf', { name: words })} onClick={() => acts.stop(workspace.workspaceId, stops)} data-line-stop="">
            {acts.done[workspace.workspaceId] === 'stopped' ? t('cloud.line.stopping') : t('cloud.line.stop')}
          </SecondaryButton>
        )}
        {acts.done[workspace.workspaceId] === 'asked' ? (
          <span className="shrink-0 text-foreground/70" data-line-asked="">{t('cloud.line.ask.done')}</span>
        ) : workspace.canAsk ? (
          <SecondaryButton className={SMALL} disabled={acts.under !== null} aria-busy={acts.under === workspace.workspaceId || undefined} aria-describedby={`busy-${workspace.workspaceId}`} onClick={() => acts.ask(workspace.workspaceId)} data-line-ask="">{t('cloud.line.ask.button')}</SecondaryButton>
        ) : null}
        <RowProblem acts={acts} at={workspace.workspaceId} />
      </div>
    </li>
  )
}

const Heading = ({ id, children }: { id: string; children: ReactNode }) => <h3 id={id} className="text-label font-semibold">{children}</h3>

export interface WhoIsBusyListProps {
  place: LinePlace
  /** Something of the person was stopped, or taken out of the line. */
  onStopped?: () => void
}

/** How many run, what of the person waits, and what goes on. Reads the line every few seconds while it is on the page. */
export function WhoIsBusyList({ place, onStopped }: WhoIsBusyListProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language
  const [now] = useNow()
  const { line, problem, isReading, load } = useWorkspaceLine(place.client, place.orgId, place.projectId, 'now')
  const acts = useActs(place, load, onStopped)
  const failed = problem && !problem.silent && (
    <div className="flex flex-wrap items-center gap-2" role="alert" data-line-problem="">
      <span className="min-w-0 wrap-anywhere text-destructive">{t(problem.key, problem.values)}</span>
      <SecondaryButton className={SMALL} disabled={isReading} onClick={() => void load()}>{t('cloud.common.tryAgain')}</SecondaryButton>
    </div>
  )
  if (!line) return failed || <LoadingRows rows={3} label={t('cloud.line.loading')} />
  return (
    <div className="flex min-w-0 flex-col gap-4 text-label-sm" data-line-list="">
      <p className="wrap-anywhere" data-line-numbers="">
        {line.max === null
          ? t('cloud.line.runsNoLimit', { count: line.running, n: formatNumber(line.running, { locale }) })
          : t('cloud.line.runs', { count: line.max, running: formatNumber(line.running, { locale }), max: formatNumber(line.max, { locale }) })}
        {' '}
        {line.waiting === 0 ? t('cloud.line.nobodyWaits') : t('cloud.line.waiting', { count: line.waiting, n: formatNumber(line.waiting, { locale }) })}
      </p>
      {failed}
      {line.mine.length > 0 && (
        <section aria-labelledby={`${id}-mine`} className="flex min-w-0 flex-col">
          <Heading id={`${id}-mine`}>{t('cloud.line.mine')}</Heading>
          <ul className="divide-y divide-border">{line.mine.map((entry) => <Mine key={entry.id} entry={entry} line={line} acts={acts} locale={locale} />)}</ul>
          {line.mineMore > 0 && <p className="pt-1 text-foreground/70">{t('cloud.line.more', { count: line.mineMore, n: formatNumber(line.mineMore, { locale }) })}</p>}
        </section>
      )}
      {line.busy === null ? (
        <p className="text-foreground/70" data-line-guest="">{t('cloud.line.guest')}</p>
      ) : (
        <section aria-labelledby={`${id}-busy`} className="flex min-w-0 flex-col">
          <Heading id={`${id}-busy`}>{t('cloud.line.busy.heading')}</Heading>
          {line.busy.length === 0 ? (
            <p className="pt-1 text-foreground/70" data-line-none="">{t('cloud.line.busy.none')}</p>
          ) : (
            <ul className="divide-y divide-border">{line.busy.map((w) => <Busy key={w.workspaceId} workspace={w} acts={acts} now={now} locale={locale} />)}</ul>
          )}
          {line.busyMore > 0 && <p className="pt-1 text-foreground/70">{t('cloud.line.more', { count: line.busyMore, n: formatNumber(line.busyMore, { locale }) })}</p>}
          {line.busy.some((w) => w.canAsk) && <p className="pt-1 text-foreground/70">{t('cloud.line.ask.hint')}</p>}
        </section>
      )}
    </div>
  )
}

export function WhoIsBusyDialog({ onClose, ...props }: WhoIsBusyListProps & { onClose(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="who-is-busy"
      title={t('cloud.line.who')}
      wide
      scrollBody
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} data-line-close="">{t('cloud.line.close')}</SecondaryButton>}
    >
      <WhoIsBusyList {...props} />
    </SettingsDialog>
  )
}
