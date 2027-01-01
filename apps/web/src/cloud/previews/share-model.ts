/** SHW-2: what the Share card shows and says, without drawing it. */
import type { TFunction } from 'i18next'
import type { Preview, PreviewApp, PreviewAudience, PreviewList } from '@nexgile/platform-client'
import { dateTimeFormat } from '../../format'
import { codeOf, detailString, serviceWords } from '../../shell/errors'
import { agentsProblem, type AgentsProblem } from '../agents/agents-errors'

/** What one Share is about: the app beside it. */
export interface ShareOf {
  /** Null: no app is on the screen; the person picks one of those that run. */
  port: number | null
  /** The chat whose app it is. */
  sessionId?: string
  /** It is a thread's, which has one app. */
  isThread?: boolean
}

export interface ShareChoice {
  port: number
  sessionId?: string
  title: string | null
  command: string | null
  isRunning: boolean
  /** Its address, when it has one. */
  preview: Preview | null
}

const keyOf = ({ port, sessionId }: { port: number; sessionId?: string | null }): string => `${port}:${sessionId ?? ''}`

/** The address of this app: of its port and chat. A thread has one app, so its address whose port nobody listens on is the app's too: it got another port when it started again. */
export function previewOf(previews: readonly Preview[], app: ShareOf, apps: readonly PreviewApp[]): Preview | null {
  const ofChat = previews.filter((one) => app.sessionId === undefined || one.sessionId === app.sessionId)
  const same = ofChat.find((one) => one.port === app.port) ?? (app.sessionId === undefined ? undefined : previews.find((one) => one.port === app.port && one.sessionId === null))
  if (same || app.port === null || app.sessionId === undefined || !app.isThread) return same ?? null
  const moved = ofChat.filter((one) => !apps.some((other) => other.port === one.port && other.sessionId === one.sessionId))
  return moved.length === 1 ? moved[0]! : null
}

/** What a closed Share says: whether the app beside it has an address, as far as it is known without asking what runs. A thread has one app. */
export function sharedAlready(previews: readonly Preview[], of: ShareOf): Preview | null {
  const ofChat = previews.find((one) => of.sessionId !== undefined && one.sessionId === of.sessionId)
  if (of.isThread) return ofChat ?? null
  return (of.port === null ? (ofChat ?? previews[0]) : (previews.find((one) => one.port === of.port && one.sessionId === of.sessionId) ?? previews.find((one) => one.port === of.port))) ?? null
}

/** The apps that somebody can choose in the card: the one beside it first, then those of its chat, then the others; those that run before those that only have an address. */
export function choicesOf(of: ShareOf, apps: readonly PreviewApp[], previews: readonly Preview[]): ShareChoice[] {
  const found = new Map<string, ShareChoice>()
  const taken = new Set<string>()
  const isOwn = (one: { sessionId?: string | null }) => of.sessionId !== undefined && one.sessionId === of.sessionId
  const add = (app: { port: number; sessionId?: string | null; title: string | null; command: string | null }, isRunning: boolean) => {
    const place = { port: app.port, ...(app.sessionId ? { sessionId: app.sessionId } : {}) }
    if (found.has(keyOf(place))) return
    const preview = previewOf(previews, { ...place, isThread: of.isThread === true && isOwn(place) }, apps)
    if (preview && taken.has(preview.id)) return
    if (preview) taken.add(preview.id)
    found.set(keyOf(place), { ...place, title: app.title, command: app.command, isRunning, preview })
  }
  if (of.port !== null) {
    const here = apps.find((app) => app.port === of.port && (of.sessionId === undefined || app.sessionId === of.sessionId)) ?? apps.find((app) => app.port === of.port)
    add(here ?? { port: of.port, sessionId: of.sessionId ?? null, title: null, command: null }, here !== undefined || apps.length === 0)
  }
  // Those of the same chat stand before the others
  const running = [...apps].sort((a, b) => a.port - b.port)
  for (const own of [true, false]) {
    for (const app of running) if (isOwn(app) === own) add(app, true)
    for (const preview of previews) if (isOwn(preview) === own && !taken.has(preview.id)) add({ port: preview.port, sessionId: preview.sessionId, title: preview.title, command: null }, false)
  }
  return [...found.values()]
}

/** With whom somebody can share here. In a personal space nobody else is there, so named people and the organisation are nobody new. */
export const audiencesFor = (may: PreviewList['may'] | undefined, isPersonal: boolean): PreviewAudience[] =>
  (may?.audiences ?? []).filter((audience) => !isPersonal || audience === 'workspace' || audience === 'public')

/** What a new address begins with: the widest one of the organisation, and never everybody with a password. */
export const usualAudience = (audiences: readonly PreviewAudience[]): PreviewAudience => (audiences.includes('org') ? 'org' : 'workspace')

export const AUDIENCE_KEYS: Record<PreviewAudience, string> = { workspace: 'cloud.share.workspace', people: 'cloud.share.people', org: 'cloud.share.org', public: 'cloud.share.public' }

/** The day and the time when it ends, as the person reads times. */
export function untilWords(preview: Pick<Preview, 'expiresAt'>, locale: string): string {
  return dateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(preview.expiresAt))
}

const FOR_KEYS = { workspace: 'cloud.share.for.workspace', org: 'cloud.share.for.org', public: 'cloud.share.for.public' } as const

export function whoWords(preview: Pick<Preview, 'audience' | 'people'>, orgName: string, t: TFunction): string {
  if (preview.audience === 'people') return t('cloud.share.for.people', { count: preview.people.length })
  return t(FOR_KEYS[preview.audience], { org: orgName })
}

/** Why it did not work, in words. */
export function shareProblem(error: unknown): AgentsProblem {
  const code = codeOf(error)
  const reason = detailString(error, 'reason')
  const known: Record<string, string> = {
    workspace_not_running: 'cloud.share.problem.asleep', workspace_outdated: 'cloud.share.problem.outdated', nothing_listens: 'cloud.share.problem.nothing', already_shared: 'cloud.share.problem.already',
    changed_meanwhile: 'cloud.share.problem.changed', preview_ended: 'cloud.share.problem.ended', preview_rules: 'cloud.share.problem.rules', previews_not_configured: 'web.flags.disabled',
  }
  if (reason !== undefined && Object.hasOwn(known, reason)) return { key: known[reason]! }
  if (code === 'limit_reached') return { key: 'cloud.share.problem.tooMany' }
  if (code === 'not_found') return { key: 'cloud.share.problem.ended' }
  const ofService = serviceWords(error)
  if (ofService) return ofService
  if (code === 'unavailable') return { key: 'cloud.share.problem.noAnswer' }
  return agentsProblem(error)
}
