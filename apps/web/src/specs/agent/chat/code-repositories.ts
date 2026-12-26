/**
 * RPO-5.1: which of the project's repositories its agent reads for the person, as the chat panel shows it before a
 * question, and what an answer opened, a release's code too (RPO-10), without React (`useCodeRepositories` alone uses it).
 *
 * One source per project (the drawer and the Agent page share it). It reads `specs.codeRepositories.get` when a panel
 * shows, when an answer starts, opens a repository or ends, and every 5 s while a repository is being opened or
 * indexed (or waits for that while an answer is written), as long as the page is in front. The server allows 60 reads a minute per person.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AgentChatCodeRead, AgentChatMessage, AgentChatOpenedRelease, AgentChatOpenedRepository, CodeReleaseError, CodeRepositories, CodeRepositoryView, PlatformClient } from '@nexgile/platform-client'
import { formatList, formatNumber, formatPercent } from '../../../format'
import { statusOf } from '../../../shell/errors'

export type CodeRepositoriesClient = Pick<PlatformClient, 'call'>

export interface CodeRepositoriesState {
  status: 'idle' | 'loading' | 'ready' | 'failed'
  /** The last answer (kept while it is read again, and after a later read failed). */
  code: CodeRepositories | null
}

export interface CodeRepositoriesSource {
  snapshot(): CodeRepositoriesState
  subscribe(listener: () => void): () => void
  /** Reads the states: one read at a time, and once more when it was asked for meanwhile. */
  refresh(): Promise<void>
}

const IDLE: CodeRepositoriesState = Object.freeze({ status: 'idle', code: null })

export function createCodeRepositoriesSource(client: CodeRepositoriesClient, orgId: string, projectId: string): CodeRepositoriesSource {
  let state = IDLE
  let reading: Promise<void> | null = null
  let again = false
  const listeners = new Set<() => void>()
  const set = (next: CodeRepositoriesState) => {
    state = next
    for (const l of [...listeners]) l()
  }
  const read = async () => {
    if (state.code === null) set({ status: 'loading', code: null })
    try {
      set({ status: 'ready', code: await client.call('specs.codeRepositories.get', { params: { orgId, projectId } }) })
    } catch (error) {
      const status = statusOf(error)
      // the project is gone or not the person's any more: nothing of it stays; another failure keeps what is shown
      const gone = status === 401 || status === 403 || status === 404
      set({ status: 'failed', code: gone ? null : state.code })
    }
  }
  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh() {
      if (reading) {
        again = true
        return reading
      }
      reading = (async () => {
        do {
          again = false
          await read()
        } while (again)
      })().finally(() => {
        reading = null
      })
      return reading
    },
  }
}

const sources = new Map<string, CodeRepositoriesSource>()

/** The project's one source. */
export function codeRepositoriesSourceFor(client: CodeRepositoriesClient, orgId: string, projectId: string): CodeRepositoriesSource {
  const key = `${orgId}:${projectId}`
  let s = sources.get(key)
  if (!s) {
    s = createCodeRepositoriesSource(client, orgId, projectId)
    sources.set(key, s)
  }
  return s
}

/** Forgets the sources (tests). */
export function resetCodeRepositories(): void {
  sources.clear()
}

/** How often the states are read again while one of them is on its way. */
export const CODE_MOVING_MS = 5000

/**
 * Whether some repository's state is about to change by itself. While an answer is written, that is so for one that is
 * not indexed yet too: the workspace the answer wakes checks it out and indexes it.
 */
export const codeMoves = (code: CodeRepositories | null, answering = false): boolean =>
  code?.repositories.some((r) => r.state === 'opening' || r.state === 'indexing' || (answering && r.state === 'not_indexed')) ?? false

/** What of the chat changes the states: its last answer's start, end and openings (not each per cent). */
export function codeReadKey(messages: readonly AgentChatMessage[]): string {
  const last = messages.findLast((m) => m.role === 'agent')
  return last ? [last.id, last.status, ...(last.codeRead?.opened ?? []).map((r) => `${r.id}=${r.state}`)].join(' ') : ''
}

export interface CodeRepositoriesPlace {
  client: CodeRepositoriesClient
  orgId: string
  projectId: string
}

/** The project's states, read when the view mounts and each time `readKey` changes; without a project, none. `answering`: the chat's answer is being written. */
export function useCodeRepositories(place: CodeRepositoriesPlace | null, readKey: string, answering: boolean): { state: CodeRepositoriesState; refresh: (() => Promise<void>) | null } {
  const client = place?.client
  const orgId = place?.orgId
  const projectId = place?.projectId
  const source = useMemo(() => (client && orgId && projectId ? codeRepositoriesSourceFor(client, orgId, projectId) : null), [client, orgId, projectId])
  const state = useSyncExternalStore(source?.subscribe ?? NEVER, source?.snapshot ?? NONE, source?.snapshot ?? NONE)
  useEffect(() => {
    void source?.refresh()
  }, [source, readKey])
  const moves = codeMoves(state.code, answering)
  useEffect(() => {
    if (!source || !moves) return
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void source.refresh()
    }, CODE_MOVING_MS)
    return () => clearInterval(timer)
  }, [source, moves])
  return { state, refresh: source ? source.refresh : null }
}

const NEVER = () => () => {}
const NONE = () => IDLE

type T = (key: string, values?: Record<string, unknown>) => string

/** The groups of the panel's line, in its order: a string's key and the states in it. */
const GROUPS = {
  ready: { key: 'specs.agent.chat.code.count.ready', states: ['ready'] },
  open: { key: 'specs.agent.chat.code.count.open', states: ['open'] },
  opening: { key: 'specs.agent.chat.code.count.opening', states: ['opening'] },
  indexing: { key: 'specs.agent.chat.code.count.indexing', states: ['indexing'] },
  notIndexed: { key: 'specs.agent.chat.code.count.notIndexed', states: ['not_indexed'] },
  onDemand: { key: 'specs.agent.chat.code.count.onDemand', states: ['on_demand', 'kept'] },
  failed: { key: 'specs.agent.chat.code.count.failed', states: ['failed'] },
  notRead: { key: 'specs.agent.chat.code.count.notRead', states: ['not_read'] },
} as const satisfies Record<string, { key: string; states: readonly CodeRepositoryView['state'][] }>

export type CodeGroup = keyof typeof GROUPS

/** How many repositories are in each group that has one. */
export function codeCounts(repositories: readonly CodeRepositoryView[]): Array<{ group: CodeGroup; count: number }> {
  return (Object.keys(GROUPS) as CodeGroup[]).map((group) => ({ group, count: repositories.filter((r) => (GROUPS[group].states as readonly string[]).includes(r.state)).length })).filter((g) => g.count > 0)
}

/** The panel's line: "Code the agent reads: 5 ready, 6 opened when needed, and 1 failed". */
export function codeLine(repositories: readonly CodeRepositoryView[], t: T, locale: string): string {
  const parts = codeCounts(repositories).map((g) => t(GROUPS[g.group].key, { count: g.count }))
  return t('specs.agent.chat.code.line', { parts: formatList(parts, { locale }) })
}

const ERROR_KEYS: Record<CodeReleaseError, string> = {
  not_connected: 'specs.agent.chat.code.error.notConnected',
  invalid_repository: 'specs.agent.chat.code.error.invalidRepository',
  auth_failed: 'specs.agent.chat.code.error.authFailed',
  clone_timeout: 'specs.agent.chat.code.error.cloneTimeout',
  platform_unavailable: 'specs.agent.chat.code.error.platformUnavailable',
  git_error: 'specs.agent.chat.code.error.gitError',
  low_disk: 'specs.agent.chat.code.error.lowDisk',
  too_large: 'specs.agent.chat.code.error.tooLarge',
  cache_full: 'specs.agent.chat.code.error.cacheFull',
  release_not_found: 'specs.agent.chat.code.error.releaseNotFound',
}

/** Why a repository could not be opened: a string's key (a code this page does not know reads as Git's failure). */
export const codeErrorKey = (error: string | null): string => (error !== null && Object.hasOwn(ERROR_KEYS, error) ? ERROR_KEYS[error as CodeReleaseError] : ERROR_KEYS.git_error)

const NOT_READ_KEYS: Record<NonNullable<CodeRepositoryView['reason']>, string> = {
  removed: 'specs.agent.chat.code.notRead.removed',
  turned_off: 'specs.agent.chat.code.notRead.turnedOff',
  not_linked: 'specs.agent.chat.code.notRead.notLinked',
  no_access: 'specs.agent.chat.code.notRead.noAccess',
  not_github: 'specs.agent.chat.code.notRead.notGithub',
  github_unavailable: 'specs.agent.chat.code.notRead.githubUnavailable',
}

/** How far an opening is: "copying it from the Git host, 45%". */
function stepWords(step: CodeRepositoryView['step'], percent: number | null, t: T, locale: string): string {
  if (step === 'cloning') return percent === null ? t('specs.agent.chat.code.step.cloning') : t('specs.agent.chat.code.step.cloningPercent', { percent: formatPercent(percent, { locale }) })
  return t(step === 'indexing' ? 'specs.agent.chat.code.step.indexing' : 'specs.agent.chat.code.step.waiting')
}

/** What the panel's list says of one repository. */
export function repositoryStateWords(r: CodeRepositoryView, t: T, locale: string): string {
  const files = r.files !== null ? t('specs.agent.chat.code.files', { count: r.files, n: formatNumber(r.files, { locale }) }) : null
  switch (r.state) {
    case 'ready':
      return files ? t('specs.agent.chat.code.state.readyFiles', { files }) : t('specs.agent.chat.code.state.ready')
    case 'indexing':
      return t('specs.agent.chat.code.state.indexing')
    case 'not_indexed':
      return t('specs.agent.chat.code.state.notIndexed')
    case 'on_demand':
      return t('specs.agent.chat.code.state.onDemand')
    case 'kept':
      return t('specs.agent.chat.code.state.kept')
    case 'opening':
      return t('specs.agent.chat.code.state.opening', { step: stepWords(r.step, r.percent, t, locale) })
    case 'open':
      return files ? t('specs.agent.chat.code.state.openFiles', { files }) : t('specs.agent.chat.code.state.open')
    case 'failed':
      return r.place === 'main' ? t('specs.agent.chat.code.state.indexFailed') : t('specs.agent.chat.code.state.openFailed', { reason: t(codeErrorKey(r.error)) })
    case 'not_read':
      return t(NOT_READ_KEYS[r.reason ?? 'turned_off'])
  }
}

/** The list's parts, in its order; within one the repositories on their way or failed come first. */
export function codeSections(repositories: readonly CodeRepositoryView[]): Array<{ place: CodeRepositoryView['place']; repositories: CodeRepositoryView[] }> {
  const rank = (r: CodeRepositoryView) => (r.state === 'failed' ? 0 : r.state === 'opening' || r.state === 'indexing' ? 1 : r.state === 'open' ? 2 : 3)
  return (['main', 'on_demand', 'not_read'] as const)
    .map((place) => ({ place, repositories: repositories.filter((r) => r.place === place).sort((a, b) => rank(a) - rank(b)) }))
    .filter((s) => s.repositories.length > 0)
}

/** How many names a sentence holds before "and 4 more". */
const NAMED = 3

/** Repositories in a sentence: "acme/api and acme/web", "acme/a, acme/b, acme/c and 4 more". */
export function namesInSentence(names: readonly string[], t: T, locale: string): string {
  return formatList(names.length <= NAMED + 1 ? names : [...names.slice(0, NAMED), t('specs.agent.chat.code.more', { count: names.length - NAMED })], { locale })
}

export interface AnswerCodeLine {
  kind: 'getting' | 'searching' | 'searched' | 'searchReading' | 'searchFailed' | 'opening' | 'opened' | 'stillOpening' | 'failed' | 'notOpened' | 'release' | 'releaseOpening' | 'releaseStillOpening' | 'releaseFailed'
  text: string
}

/** RPO-5.2: what an answer says of its search over all repositories: how many it covered, and which it did not. */
function searchLines(search: AgentChatCodeRead['search'], streaming: boolean, t: T, locale: string): AnswerCodeLine[] {
  if (!search) return []
  // one that did not come back before the answer ended searched nothing
  if (search.state === 'running') return streaming ? [{ kind: 'searching', text: t('specs.agent.chat.code.answer.searching', { count: search.repositories }) }] : []
  const all = search.searched === search.repositories
  const lines: AnswerCodeLine[] = [{ kind: 'searched', text: all ? t('specs.agent.chat.code.answer.searchedAll', { count: search.repositories }) : t('specs.agent.chat.code.answer.searchedSome', { count: search.repositories, searched: formatNumber(search.searched, { locale }) }) }]
  if (search.reading > 0) lines.push({ kind: 'searchReading', text: t('specs.agent.chat.code.answer.searchReading', { count: search.reading }) })
  if (search.failed > 0) {
    const names = [...search.failedNames.slice(0, NAMED), ...(search.failed > NAMED ? [t('specs.agent.chat.code.more', { count: search.failed - Math.min(NAMED, search.failedNames.length) })] : [])]
    lines.push({ kind: 'searchFailed', text: t('specs.agent.chat.code.answer.searchFailed', { repositories: formatList(names, { locale }) }) })
  }
  return lines
}

/** RPO-10: the releases whose code an answer read, each with the commit, so the person sees which code it speaks of. */
function releaseLine(r: AgentChatOpenedRelease, streaming: boolean, t: T, locale: string): AnswerCodeLine {
  const of = { release: r.release, repository: r.fullName }
  if (r.state === 'open') return { kind: 'release', text: t('specs.agent.chat.code.answer.release', { ...of, commit: (r.commit ?? '').slice(0, 7) }) }
  if (r.state === 'failed') return { kind: 'releaseFailed', text: t('specs.agent.chat.code.answer.releaseFailed', { ...of, reason: t(codeErrorKey(r.error)) }) }
  if (!streaming) return { kind: 'releaseStillOpening', text: t('specs.agent.chat.code.answer.releaseStillOpening', of) }
  return { kind: 'releaseOpening', text: t('specs.agent.chat.code.answer.releaseOpening', { ...of, step: stepWords(r.step, null, t, locale) }) }
}

/** Whether the answer still waits: for the project's code to arrive in the agent's workspace, or for the answers before it. */
export const isGettingCode = (message: Pick<AgentChatMessage, 'status' | 'codeRead'>): boolean => message.status === 'streaming' && message.codeRead?.wait?.state === 'getting'

const gettingWords = (read: AgentChatCodeRead, t: T): string => (read.wait?.for === 'memory' ? t('specs.agent.chat.code.answer.waitsForOthers') : read.main > 0 ? t('specs.agent.chat.code.answer.getting', { count: read.main }) : t('specs.agent.chat.code.answer.starting'))

/** What an answer says of the releases it read, and of the repositories it searched, opened, was opening, could not open, and left alone. */
export function answerCodeLines(read: AgentChatCodeRead | null | undefined, streaming: boolean, t: T, locale: string): AnswerCodeLine[] {
  if (!read) return []
  if (streaming && read.wait?.state === 'getting') return [{ kind: 'getting', text: gettingWords(read, t) }]
  const releases = (read.releases ?? []).map((r) => releaseLine(r, streaming, t, locale))
  return [...releases, ...repositoryLines(read, streaming, t, locale)]
}

function repositoryLines(read: AgentChatCodeRead, streaming: boolean, t: T, locale: string): AnswerCodeLine[] {
  if (read.onDemand === 0) return []
  const of = (state: AgentChatOpenedRepository['state']) => read.opened.filter((r) => r.state === state)
  const lines = searchLines(read.search, streaming, t, locale)
  const open = of('open')
  if (open.length > 0) lines.push({ kind: 'opened', text: t('specs.agent.chat.code.answer.opened', { count: open.length, repositories: namesInSentence(open.map((r) => r.fullName), t, locale) }) })
  if (streaming) for (const r of of('opening')) lines.push({ kind: 'opening', text: t('specs.agent.chat.code.answer.opening', { repository: r.fullName, step: stepWords(r.step, r.percent, t, locale) }) })
  else if (of('opening').length > 0) lines.push({ kind: 'stillOpening', text: t('specs.agent.chat.code.answer.stillOpening', { count: of('opening').length, repositories: namesInSentence(of('opening').map((r) => r.fullName), t, locale) }) })
  for (const r of of('failed')) lines.push({ kind: 'failed', text: t('specs.agent.chat.code.answer.failed', { repository: r.fullName, reason: t(codeErrorKey(r.error)) }) })
  const rest = read.onDemand - read.opened.length
  if (!streaming && rest > 0) lines.push({ kind: 'notOpened', text: t('specs.agent.chat.code.answer.notOpened', { count: rest }) })
  return lines
}

/** What a screen reader hears while an answer searches or opens repositories: which one, once, without the per cents. */
export function openingLiveWords(messages: readonly AgentChatMessage[], t: T): string {
  const last = messages.findLast((m) => m.role === 'agent')
  if (last?.codeRead && isGettingCode(last)) return gettingWords(last.codeRead, t)
  const opening = last?.status === 'streaming' ? last.codeRead?.opened.findLast((r) => r.state === 'opening') : undefined
  if (opening) return t('specs.agent.chat.code.answer.openingLive', { repository: opening.fullName })
  const release = last?.status === 'streaming' ? last.codeRead?.releases?.findLast((r) => r.state === 'opening') : undefined
  if (release) return t('specs.agent.chat.code.answer.releaseOpeningLive', { release: release.release, repository: release.fullName })
  return last?.status === 'streaming' ? (searchLines(last.codeRead?.search, true, t, 'en').find((l) => l.kind === 'searching')?.text ?? '') : ''
}
