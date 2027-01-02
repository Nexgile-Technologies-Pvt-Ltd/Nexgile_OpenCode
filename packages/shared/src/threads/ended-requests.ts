/**
 * What a thread does after its pull request has ended: somebody merged or closed it, and the thread gets more work, or had some
 * when that happened. What it pushes then is in no pull request, because one that has ended takes no more commits.
 *
 * - The thread is told once for each request (`requestEndedNote`): with the message that begins its next turn, or at once while it works.
 * - Work that came after a merge goes into a new request: the app opens it where it opens the others, and has the agent do it on GitHub.
 * - After a close nobody opens one by itself, because whoever closed it may not want the work. The card has **Create PR**.
 * - A thread that works when its request is merged stays open until its turn is over, and after that while it has work since (`later`).
 */
import type { ThreadLanding } from './project-settings.ts'
import { HOST_WORDS, landingOfThread, prBaseBranch, requestHostOf, requestName } from './pull-requests.ts'
import type { ThreadPr, ThreadRecord } from './types.ts'

/** A request of a thread that has ended, by its address. */
export type EndedRequest = NonNullable<ThreadRecord['endedPrs']>[number]

const MAX_ENDED = 20

const isEnded = (pr: Pick<ThreadPr, 'state'>) => pr.state === 'merged' || pr.state === 'closed'

export function endedRequest(thread: Pick<ThreadRecord, 'endedPrs'>, url: string): EndedRequest | undefined {
  return thread.endedPrs?.find(one => one.url === url)
}

/** Writes on the record what is known of a request that has ended; `undefined` takes that away. */
export function noteEnded(thread: Pick<ThreadRecord, 'endedPrs'>, url: string, change: { [K in keyof Omit<EndedRequest, 'url'>]?: EndedRequest[K] | undefined }): void {
  const next = JSON.parse(JSON.stringify({ ...endedRequest(thread, url), url, ...change })) as EndedRequest
  thread.endedPrs = [...(thread.endedPrs ?? []).filter(one => one.url !== url), next].slice(-MAX_ENDED)
}

/** It is open again at its host: nothing of its end counts any more. */
export function forgetEnded(thread: Pick<ThreadRecord, 'endedPrs'>, url: string): void {
  if (!endedRequest(thread, url)) return
  const rest = thread.endedPrs!.filter(one => one.url !== url)
  thread.endedPrs = rest.length > 0 ? rest : undefined
}

/**
 * A thread on a machine of its own has two records. Its workspace watches the requests, so it knows what was said and what is resolved after the turn.
 * The machine has the branch, so it knows what came later; each of them may have told the thread.
 */
export function endsOfBoth(workspace: ThreadRecord['endedPrs'], machine: ThreadRecord['endedPrs']): ThreadRecord['endedPrs'] {
  const both: Pick<ThreadRecord, 'endedPrs'> = { endedPrs: undefined }
  for (const { url } of [...(workspace ?? []), ...(machine ?? [])]) {
    const here = workspace?.find(one => one.url === url)
    const there = machine?.find(one => one.url === url)
    noteEnded(both, url, { said: here?.said ?? there?.said, told: here?.told ?? there?.told, later: there ? there.later : here?.later, resolves: here?.resolves })
  }
  return both.endedPrs
}

type WithRequests = Pick<ThreadRecord, 'pr' | 'repos' | 'endedPrs'>

const requestsOf = (thread: WithRequests): ThreadPr[] => [...(thread.repos ?? []).flatMap(repo => repo.pr ? [repo.pr] : []), ...(thread.pr ? [thread.pr] : [])]

/** The work that came after a request of the thread had ended, if it is in no other one: on its remote (`pushed`), or only here. */
export function laterWork(thread: WithRequests, pr?: ThreadPr): 'pushed' | 'here' | undefined {
  const all = (pr ? [pr] : requestsOf(thread)).filter(isEnded).map(one => endedRequest(thread, one.url)?.later)
  return all.includes('pushed') ? 'pushed' : all.find(Boolean)
}

/** The requests of a thread that have ended and of which it was not told. */
export function untoldEnds(thread: WithRequests): ThreadPr[] {
  return requestsOf(thread).filter(pr => isEnded(pr) && !endedRequest(thread, pr.url)?.told)
}

export interface EndedNoteFacts {
  pr: Pick<ThreadPr, 'number' | 'url' | 'state'>
  branch: string
  /** The branch that it went into. */
  base?: string
  landing: ThreadLanding
  opensPullRequest?: boolean
  /** It ended while the thread works. */
  isWorking?: boolean
  /** Commits were pushed after the merge already. */
  isLate?: boolean
}

/** What a thread is told about a request of its own that has ended. */
export function requestEndedNote({ pr, branch, base, landing, opensPullRequest, isWorking, isLate }: EndedNoteFacts): string {
  const host = requestHostOf(pr.url)
  const kind = host ? HOST_WORDS[host].request : 'pull request'
  const name = requestName(pr.url, pr.number)
  const title = name.charAt(0).toUpperCase() + name.slice(1)
  const into = base ? prBaseBranch(base) : undefined
  const opens = landing === 'pr' || !!opensPullRequest
  if (pr.state === 'closed') {
    return [
      `${title}, which is yours, was closed without being merged${isWorking ? ' while you work' : ''}. Your work is not in ${into ? `\`${into}\`` : 'the base branch'}.`,
      `Do not open it again, and open no other ${kind} on your own: whoever closed it may not want it. When the person asks for more, go on with your branch as before, push it, and say in your report that the ${kind} was closed. ${
        host ? `They open a new one from it with Create PR on your card.` : `Open a new one when they ask you for it; they can also do it with Create PR on your card.`}`,
      ...(isWorking ? ['If you closed it yourself, go on as you planned.'] : []),
    ].join('\n')
  }
  const fresh = into
    ? `First run \`git fetch origin ${into}\` and merge \`origin/${into}\` into your branch: your merged work is there, perhaps as one new commit, and a new ${kind} then shows only what is new.`
    : `First bring your branch up to date with its base.`
  const land = host
    ? opens
      ? `Push your branch when it is ready: a new ${kind} is opened from it when your turn ends.`
      : `Land it as the rules under Pull requests say. The person opens a new ${kind} from your pushed branch with Create PR on your card.`
    : opens
      ? `Push your branch when it is ready, then open a new ${kind} from it as the rules under Pull requests say. Its title and body say only what is new.`
      : landing === 'custom'
        ? `Land it as the person's words under Pull requests say, in a new ${kind} where they want one.`
        : `Land it as the rules under Pull requests say: open a new ${kind} only when the person asks for one.`
  return [
    `${title}, which is yours, was merged${into ? ` into \`${into}\`` : ''}${isWorking ? ' while you work' : ''}. It takes no more changes: what you push to \`${branch}\` from now on is in no ${kind}.`,
    isLate
      ? `You pushed commits after the merge, so they are in no ${kind} now. Look at what is missing (\`git log --oneline ${into ? `origin/${into}..` : ''}${branch}\` after the fetch below). Bring it in with a new ${kind}, or say in your report why it is not needed.`
      : isWorking ? 'What you pushed before is in it. When nothing is left to do, finish with your report.' : 'When there is more to change, it needs a new one.',
    `${fresh} ${land}`,
  ].join('\n')
}

/** `requestEndedNote` for one of a thread's own requests. */
export function noteOfEnd(config: Parameters<typeof landingOfThread>[0], thread: ThreadRecord, pr: ThreadPr, extra: Pick<EndedNoteFacts, 'isWorking' | 'isLate'> = {}): string {
  const repo = thread.pr?.url === pr.url ? undefined : thread.repos?.find(one => one.pr?.url === pr.url)
  const base = repo?.base ?? thread.base
  const { landing, opensPullRequest } = landingOfThread(config, thread)
  const note = requestEndedNote({ pr, branch: repo?.branch ?? thread.branch ?? 'HEAD', ...(base ? { base } : {}), landing, ...(opensPullRequest ? { opensPullRequest } : {}), ...extra })
  return repo ? `${note}\nIt is for ${repo.folder}; work on it in ${repo.worktree}.` : note
}
