/** TIM-4: the words of the line for a free workspace, without React. */
import type { BusyWorkspace, WaitingWork, WorkspaceLine, WorkspacePlace, WorkspaceWork, WorkspaceWorkKind, WorkspaceWorkRef } from '@nexgile/platform-client'
import { formatNumber, numberFormat } from '../../format'
import { apart } from '../../shell/display'

export type Translate = (key: string, values?: Record<string, unknown>) => string

/** What a card says of one request. A page that only has the place (a workspace) knows no numbers of the plan. */
export interface Waits {
  place: number
  waiting: number
  aboutSeconds: number | null
  reason: WaitingWork['reason'] | null
  running: number | null
  max: number | null
}

export const waitsOf = (line: WorkspaceLine, entry: WaitingWork): Waits => ({
  place: entry.place,
  waiting: Math.max(line.waiting, entry.place),
  aboutSeconds: entry.aboutSeconds,
  reason: entry.reason,
  running: line.running,
  max: line.max,
})
export const waitsAt = (place: WorkspacePlace): Waits => ({ place: place.place, waiting: place.waiting, aboutSeconds: place.aboutSeconds, reason: place.aboutSeconds === null ? 'machine' : null, running: null, max: null })

/** `request`: a question of the person. `other`: something that they asked for elsewhere. `work`: what the page is about. `workspace`: a workspace in Cowork. */
export type WaitingOf = 'request' | 'other' | 'work' | 'workspace'

const TITLES: Readonly<Record<WaitingOf, { place: string; none: string }>> = {
  request: { place: 'cloud.line.title.request', none: 'cloud.line.title.requestOnly' },
  other: { place: 'cloud.line.title.other', none: 'cloud.line.title.otherOnly' },
  work: { place: 'cloud.line.title.work', none: 'cloud.line.title.workOnly' },
  workspace: { place: 'cloud.line.title.workspace', none: 'cloud.line.title.workspaceOnly' },
}

export function titleWords(of: WaitingOf, waits: Waits | null, t: Translate, locale: string): string {
  return waits ? t(TITLES[of].place, { place: formatNumber(waits.place, { locale }) }) : t(TITLES[of].none)
}

/** Why it waits: how many workspaces are busy, that no machine is free, or that somebody else is next. */
export function whyWords(waits: Waits | null, t: Translate, locale: string): string {
  if (waits?.reason === 'capacity') return t('cloud.line.why.machines')
  if (waits?.reason === 'turn') return t('cloud.line.why.turn')
  if (waits?.reason === 'machine') return t('cloud.line.why.ownMachine')
  if (waits === null || waits.running === null || waits.max === null) return t('cloud.line.why.all')
  const n = { running: formatNumber(waits.running, { locale }), max: formatNumber(waits.max, { locale }) }
  // the plan was lowered while they ran
  if (waits.running > waits.max) return t('cloud.line.why.more', { ...n, count: waits.running })
  return t('cloud.line.why.plan', { ...n, count: waits.max })
}

const MINUTE = 60
/** "6 minutes", "2 hours": an estimate has no seconds, and no minutes after an hour and a half. */
export function aboutWords(seconds: number, locale: string): string {
  const minutes = Math.max(1, Math.round(seconds / MINUTE))
  const [n, unit] = minutes < 90 ? [minutes, 'minute'] as const : [Math.round(minutes / 60), 'hour'] as const
  return numberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(n)
}

export function startWords(waits: Waits | null, t: Translate, locale: string): string {
  if (!waits || waits.aboutSeconds === null) return t('cloud.line.starts.bySelf')
  if (waits.aboutSeconds < MINUTE) return t('cloud.line.starts.soon')
  return t('cloud.line.starts.about', { time: aboutWords(waits.aboutSeconds, locale) })
}

/** What a screen reader hears when the place changes. */
export const placeWords = (waits: Waits, t: Translate, locale: string): string => t('cloud.line.place', { place: formatNumber(waits.place, { locale }), waiting: formatNumber(waits.waiting, { locale }) })

const KINDS: Readonly<Record<WorkspaceWorkKind, string>> = {
  chat: 'cloud.line.kind.chat',
  draft: 'cloud.line.kind.draft',
  review: 'cloud.line.kind.review',
  run: 'cloud.line.kind.run',
  test: 'cloud.line.kind.test',
  automation: 'cloud.line.kind.automation',
  session: 'cloud.line.kind.session',
  studio: 'cloud.line.kind.studio',
  cloud: 'cloud.line.kind.cloud',
  cowork: 'cloud.line.kind.cowork',
  reading: 'cloud.line.kind.reading',
  pull_request: 'cloud.line.kind.pullRequest',
  search: 'cloud.line.kind.search',
}
/** What a newer platform names and this page has no words for is work of an agent. A thread that wants a machine of its own asks as a workspace in Cowork does. */
export const kindWords = (kind: WorkspaceWorkKind, t: Translate, work: WorkspaceWorkRef | null = null): string => t(work?.type === 'thread_machine' ? 'cloud.line.kind.thread' : (KINDS[kind] ?? 'cloud.line.kind.other'))

/** How long something runs already. */
export function sinceWords(since: string, now: number, t: Translate, locale: string): string {
  const seconds = Math.max(0, (now - Date.parse(since)) / 1000)
  return seconds < MINUTE ? t('cloud.line.sinceNow') : t('cloud.line.since', { time: aboutWords(seconds, locale) })
}

/** The line under a piece of work: the project, whose it is, and how long it runs. */
export function workPlace(work: Pick<WorkspaceWork, 'project' | 'person' | 'mine' | 'since'>, now: number, t: Translate, locale: string): string[] {
  const who = work.mine ? t('cloud.line.you') : work.person ? apart(work.person.displayName ?? t('cloud.agents.ownerUnknown')) : null
  return [...(work.project ? [apart(work.project.name)] : []), ...(who ? [who] : []), sinceWords(work.since, now, t, locale)]
}

/** What a workspace is, when no work of it is told: its name in Cowork, that an agent works there, or that an environment is built there. */
export function workspaceWords(workspace: Pick<BusyWorkspace, 'of' | 'state' | 'name' | 'project'>, t: Translate): string {
  if (workspace.of === 'person') return workspace.name ?? t('cloud.line.busy.somebodys')
  if (workspace.of === 'build') return t('cloud.line.busy.build')
  if (workspace.of === 'code_index') return t('cloud.line.busy.codeIndex')
  if (workspace.of === 'thread') return workspace.name ? t('cloud.line.busy.threadIn', { name: apart(workspace.name) }) : t('cloud.line.busy.thread')
  if (workspace.state !== 'works') return t(workspace.of === 'studio' ? 'cloud.line.busy.studioAgent' : 'cloud.line.busy.agent')
  return t(workspace.of === 'studio' ? 'cloud.line.busy.studioWorks' : 'cloud.line.busy.agentWorks')
}

/** A long run is paused, and goes on with a press; everything else is stopped. */
export const stopWords = (work: WorkspaceWorkRef, t: Translate): string => t(work.type === 'recovery' ? 'cloud.line.pause' : 'cloud.line.stop')
