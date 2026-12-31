/**
 * The service with the reviews of people (PRQ-5), over the made-up Git hosts of `test/helpers/talking.ts`: who has an account there, what happens on the way to a
 * host, and the jobs, which run when a test says so.
 */
import { expect } from 'bun:test'
import type { CommitIdentity, PullRequestOwnReviewAnswer, PullRequestPlace, PullRequestTalkAnswer } from '@nexgile/platform-client'
import type { TalkingHost } from '../../../test/helpers/talking.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import type { PersonAccess, PersonAccount } from '../../modules/git/person/service.ts'
import { HostAccessError } from '../../specs/repo-sync/host-error-types.ts'
import type { ModelAnswer, WikiModels } from '../../wiki/model.ts'
import type { PullRequestsEnv } from '../env.ts'
import { answer } from '../ask/run.ts'
import { PullRequestReader } from '../read.ts'
import { Conversations } from '../review/conversations.ts'
import { peopleReviewsEnv, type PeopleReviewsEnv } from '../review/env.ts'
import { pullRequestReviewHandlers } from '../review/handlers.ts'
import { sendReview, type Sender } from '../review/send.ts'
import type { Say } from '../talk/host.ts'
import type { RepositoryRow } from '../store.ts'
import { pullRequestsWorld } from './pull-requests-world.ts'

const PROVIDERS = { GitHub: 'github', GitLab: 'gitlab', 'Azure DevOps': 'azure_devops', 'Bitbucket Cloud': 'bitbucket', 'Bitbucket Data Center': 'bitbucket' } as const

export async function peopleReviewsWorld() {
  const x = await pullRequestsWorld()
  const talking = new Map<string, TalkingHost>()
  /** Which of the two people of a made-up host somebody is there. */
  const who = new Map<string, { as: 'vera' | 'olaf'; needs: 'not_linked' | 'ended' | 'sso' | null }>()
  const state = {
    identity: 'person' as CommitIdentity,
    /** What happens on the way to a host and back. */
    around: undefined as ((say: Say) => Say) | undefined,
    refused: [] as string[],
    /** What the organisation's model answers. */
    model: (_message: string): ModelAnswer | Promise<ModelAnswer> => ({ text: '{"answer":"Yes."}', usd: 0.01, tokensIn: 100, tokensOut: 20, isCut: false }),
    asked: [] as Array<{ message: string; instructions: string }>,
    /** The files that a rule of the organisation keeps from models. */
    leavesOut: (_path: string): boolean => false,
    /** The files of the repository, as its host gives them to somebody who asks; null: it does not answer. */
    files: {} as Record<string, string | Uint8Array> | null,
    read: [] as Array<[path: string, commit: string]>,
    branch: { isInFork: false } as { isInFork: boolean } | null,
    mayStart: true,
  }
  const accountAt = (userId: string, baseUrl: string): PersonAccount | null => {
    const one = who.get(`${userId}:${baseUrl}`)
    const [id, host] = [...talking].find(([repositoryId]) => bases.get(repositoryId) === baseUrl) ?? []
    if (!one || !host || !id || one.needs === 'not_linked') return null
    const { id: at, login } = host.people[one.as]
    return { rowId: userId, provider: PROVIDERS[host.name], baseUrl, id: at, login, name: login, email: 'someone@a.test', state: one.needs ?? 'valid', linkedAt: new Date(0) }
  }
  const bases = new Map<string, string>()
  const people = {
    choiceOf: async () => ({ identity: state.identity, required: false }),
    signInsOf: async () => new Set(bases.values()),
    accountsOf: async (_tx: unknown, userId: string) => [...new Set(bases.values())].flatMap((base) => accountAt(userId, base) ?? []),
    accessOf: async ({ userId }: { userId: string }, baseUrl: string, _signal: AbortSignal, refused: string | null = null): Promise<PersonAccess> => {
      const account = accountAt(userId, baseUrl)
      if (!account || state.identity !== 'person') return { needs: 'not_linked' }
      return account.state !== 'valid' ? { needs: account.state === 'sso' ? 'sso' : 'ended' } : { account, token: refused === null ? 'first' : 'renewed' }
    },
    noteRefused: async ({ userId }: { userId: string }, baseUrl: string, token: string, needs: 'ended' | 'sso') => {
      state.refused.push(token)
      who.get(`${userId}:${baseUrl}`)!.needs = needs
    },
  } as unknown as PeopleReviewsEnv['people']
  const given = () => {
    if (!state.files) throw new HostAccessError('gitlab', 'token_refused', 'no')
    return state.files
  }
  const files = {
    getCommit: async (_ref: unknown, sha: string) => (given(), { sha, treeSha: 'tree' }),
    readTreeListing: async () => ({ entries: Object.keys(given()).map((path) => ({ path, type: 'blob' })), isCut: false }),
    readFileAt: async (_ref: unknown, commit: string, path: string) => {
      state.read.push([path, commit])
      const file = given()[path]
      return file === undefined ? null : { bytes: typeof file === 'string' ? new TextEncoder().encode(file) : file }
    },
  }
  const models: WikiModels = {
    names: async () => ['made-up'],
    of: async () => ({ name: 'made-up', mostUsd: () => 0.1, leavesOut: (path) => state.leavesOut(path), ask: async (question) => (state.asked.push(question), state.model(question.message)) }),
  }
  let sender!: Sender
  const makeApp = (over: Partial<PeopleReviewsEnv> = {}) => x.makeApp({}, (deps, own: PullRequestsEnv) => {
    const env: PeopleReviewsEnv = {
      ...peopleReviewsEnv(deps), ...own, people, answers: models, files: () => files as never, mayStart: () => state.mayStart, branchOf: async () => state.branch,
      hosts: {
        talk: (_org, { id }) => talking.get(id)!.talk,
        voice: (_org, { id, baseUrl }, as) => {
          const host = talking.get(id)!
          const person = as && (['vera', 'olaf'] as const).find((name) => host.people[name].login === as.login)!
          if (as && !accountAt([...who.keys()].find((k) => k.endsWith(`:${baseUrl}`) && who.get(k)!.as === person)!.split(':')[0]!, baseUrl)) throw new Error('nobody has this account')
          return host.voice(person || null, state.around)
        },
      },
      ...over,
    }
    const reader = new PullRequestReader(env)
    sender = { env, reader, talk: new Conversations(env, reader) }
    return pullRequestReviewHandlers(deps, env, reader, sender.talk)
  })
  const api = makeApp()

  /** Runs the jobs of these kinds that were ordered, also those for later: the clock goes to their time. Answers how many. */
  const work = async (kind: 'pull_requests.send_review' | 'pull_requests.answer', by: Sender = sender): Promise<number> => {
    const rows = await x.w.t.admin<Array<{ payload: { reviewId: string; questionId: string }; at: Date }>>`with gone as (delete from jobs where kind = ${kind} returning payload, run_at as at) select payload, at from gone order by at`
    for (const { payload, at } of rows) {
      if (at.getTime() > Date.now() + 5_000 || at.getTime() > x.w.clock.now) x.w.clock.now = Math.max(x.w.clock.now, Math.min(at.getTime(), x.w.clock.now + 60_000))
      const signal = new AbortController().signal
      if (kind === 'pull_requests.answer') await answer(by.env, by.reader, x.A, payload.questionId, signal)
      else await sendReview(by, x.A, payload.reviewId, signal)
    }
    return rows.length
  }
  /** Until nothing is left to do. */
  const send = async (by?: Sender): Promise<number> => {
    for (let n = 0; ; n += 1) if ((await work('pull_requests.send_review', by)) === 0) return n
  }

  /** The repository of a made-up host, and who the people are there. */
  async function at(host: TalkingHost, is: Array<[Person, 'vera' | 'olaf']> = [[x.P.editor, 'vera'], [x.P.owner, 'olaf']]) {
    const provider = PROVIDERS[host.name]
    const baseUrl = provider === 'github' ? 'https://github.com' : `https://${host.name.toLowerCase().replaceAll(' ', '-')}.test`
    const name = `northwind/shop-${Bun.randomUUIDv7().slice(-6)}`
    const { id } = await x.repository({ provider, baseUrl, name, htmlUrl: host.name === 'Bitbucket Cloud' ? `https://bitbucket.org/${name}` : `${baseUrl}/${name}` })
    x.hosts.set(id, host.requests)
    talking.set(id, host)
    bases.set(id, baseUrl)
    for (const [person, as] of is) {
      if (!who.has(`${person.userId}:${baseUrl}`)) await x.account(person, provider, { ...host.people[as], name: host.people[as].login }, baseUrl)
      who.set(`${person.userId}:${baseUrl}`, { as, needs: null })
    }
    return { id, baseUrl, host, account: (person: Person) => who.get(`${person.userId}:${baseUrl}`)! }
  }

  /** One pull request, as somebody on its page works with it. */
  function on(repositoryId: string, number: number, who: Person = x.P.editor, app = api) {
    const head = () => talking.get(repositoryId)!.head(number)
    const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', rest: string, body?: unknown) => app.call(who, method, x.at(repositoryId, number, rest), body)
    const good = async <T>(answer: ReturnType<typeof call>): Promise<T> => {
      const res = await answer
      if (res.status >= 300) throw new Error(`${res.status} ${res.text}`)
      return res.body as T
    }
    const lines = async (place: PullRequestPlace) => {
      const { patch } = (await talking.get(repositoryId)!.requests.filesToRead(number, 100)).files.find((f) => f.path === place.path)!
      const { ChangedLines, linesAt } = await import('../lines.ts')
      return linesAt(place, new ChangedLines([{ path: place.path, previousPath: null, patch } as never]))!
    }
    const review = () => good<PullRequestOwnReviewAnswer>(call('GET', `/review?head=${head()}`))
    return {
      call, head, review,
      talk: () => good<PullRequestTalkAnswer>(call('GET', `/talk?head=${head()}`)),
      async comment(path: string, side: 'old' | 'new', from: number, to: number, body: string, id: string = Bun.randomUUIDv7()): Promise<string> {
        const place = { path, side, from, to }
        const res = await call('PUT', `/review/drafts/${id}`, { body, version: 0, at: { head: head(), place, ...(await lines(place)) } })
        expect([res.status, res.text.slice(0, 200)]).toEqual([200, '{"version":1}'])
        return id
      },
      answer: async (replyTo: string, body: string): Promise<string> => {
        const id = Bun.randomUUIDv7()
        await good(call('PUT', `/review/drafts/${id}`, { body, version: 0, at: { head: head(), replyTo } }))
        return id
      },
      say: async (body: string) => good(call('PUT', '/review', { body, version: (await review()).version })),
      /** Presses the button, with what the page shows. */
      async press(decision: 'comment' | 'approve' | 'ask_for_changes', asMe = true) {
        const shown = await review()
        return call('POST', '/review/send', { head: head(), decision, asMe, version: shown.version, drafts: shown.drafts.map(({ id, version }) => ({ id, version })) })
      },
    }
  }
  const audited = async (repositoryId: string, action = 'review.sent') =>
    (await x.w.t.admin<Array<{ outcome: string; details: Record<string, unknown> }>>`select outcome, details from audit_events where action = ${action} and target_id = ${repositoryId} order by occurred_at, id`).map((r) => [r.outcome, r.details] as const)

  return { ...x, api, makeApp, state, work, send, at, on, audited, sender: () => sender, repositoryRow: (id: string) => ({ id }) as RepositoryRow }
}
export type PeopleReviewsWorld = Awaited<ReturnType<typeof peopleReviewsWorld>>
