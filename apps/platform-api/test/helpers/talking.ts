/**
 * The made-up Git hosts with two people at each (PRQ-5): Olaf, who opens the pull requests, and Vera, who reviews them. `TalkingHost` says once what stands at a
 * host after somebody wrote there, so that one test runs on all of them. Where a comment stands is what the host says, with the text of its line there.
 */
import { randomBytes } from 'node:crypto'
import type { RequestsToRead } from '../../src/specs/repo-sync/request-to-read.ts'
import { bitbucketServerSlug } from '../../src/modules/git/person/bitbucket.ts'
import { gitHubRequests } from '../../src/pull-requests/hosts/github.ts'
import { azureTalk, azureVoice } from '../../src/pull-requests/talk/azure-devops.ts'
import { bitbucketCloudTalk, bitbucketCloudVoice } from '../../src/pull-requests/talk/bitbucket-cloud.ts'
import { bitbucketServerTalk, bitbucketServerVoice } from '../../src/pull-requests/talk/bitbucket-server.ts'
import { gitHubTalk, gitHubVoice, solvedAtGitHub } from '../../src/pull-requests/talk/github.ts'
import { gitLabTalk, gitLabVoice } from '../../src/pull-requests/talk/gitlab.ts'
import type { HostTalk, HostVoice, Say } from '../../src/pull-requests/talk/host.ts'
import { asAzure, asBitbucket, asGitLab, gitHubSay, sayAsPerson } from '../../src/pull-requests/talk/say.ts'
import type { FakePeopleOAuth } from '../fakes/fake-people-oauth.ts'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest, githubUnderTest, gitlabUnderTest, type HostUnderTest } from './host-clients.ts'
import { azureRequests, bitbucketCloudRequests, bitbucketServerRequests, githubRequests, gitlabRequests, type LaterDriver } from './requests.ts'

export type TalkingName = 'GitHub' | 'GitLab' | 'Azure DevOps' | 'Bitbucket Cloud' | 'Bitbucket Data Center'
/** `null`: the connection of the organisation. */
export type Speaker = 'vera' | 'olaf' | null

/** A comment as it stands at the host. */
export interface Standing {
  /** What an answer names. */
  key: string
  body: string
  by: string
  path: string
  side: 'new' | 'old'
  line: number | null
  startLine: number | null
  /** What the line says there. */
  text: string | null
  answers: Array<{ body: string; by: string }>
}

export interface TalkingHost {
  name: TalkingName
  git: HostUnderTest['git']
  /** The host as the connection of the organisation has it. */
  under: Pick<HostUnderTest, 'host' | 'ref' | 'pullRequest' | 'pullRequestUrl'>
  /** A person merges it on the page of the host, as one commit with `isSquash`: the branch gets it. */
  mergeThere(number: number, isSquash?: boolean): Promise<void> | void
  closeThere(number: number): Promise<void> | void
  driver: LaterDriver
  /** The pull requests as the page reads them. */
  requests: RequestsToRead
  talk: HostTalk
  names: { vera: string; olaf: string }
  /** Who they are there, as the host says it to whoever signs in. */
  people: Record<'vera' | 'olaf', { id: string; login: string }>
  /** `around`: what happens on the way to the host and back. */
  voice(who: Speaker, around?: (say: Say) => Say): HostVoice
  /** Olaf opens one. */
  open(o: Parameters<LaterDriver['open']>[0]): Promise<number>
  head(number: number): string
  url(number: number): string
  standing(number: number): Standing[]
  /** The comments at no line. */
  below(number: number): Array<{ body: string; by: string }>
  /** Somebody solves a conversation at the host. */
  solve(number: number, key: string): void
  /** Comments that Vera began and did not publish. */
  drafts(number: number): number
  /** Vera begins one at the host, on its own page. */
  begins(number: number, body: string): Promise<void>
  /** The messages that those who follow it got; null: the host sends one for each comment. */
  messages(number: number): number | null
  verdict(number: number, who: 'vera' | 'olaf'): 'approved' | 'changes_requested' | null
  isMerged(number: number): boolean
  /** #2305: the merge queue of `main` (GitHub) or the merge train of the project (GitLab); absent: the host has none of its own. */
  queue?: { on(is: boolean): void; has(number: number): boolean; merges(number: number): void; throwsOut(number: number): void }
  /** #2305: what the rules of `main` let it be merged with (GitHub). */
  onlyWays?(ways: readonly string[] | null, isOld?: boolean): void
  /** Vera takes back what she allowed. */
  endAccess(): void
  stop(): Promise<void> | void
}

const CALLBACK = 'https://platform.test/callback'
/** An access of somebody at a host that people sign in to. */
function signIn(oauth: FakePeopleOAuth, login: string, scopes: string[]): string {
  const app = { clientId: 'talking', secret: 'made-up-secret-of-talking' }
  if (!oauth.apps.has(app.clientId)) oauth.register({ ...app, redirectUris: [CALLBACK], scopes })
  const went = oauth.authorize(new URLSearchParams({ client_id: app.clientId, redirect_uri: CALLBACK, response_type: 'code', scope: scopes.join(' '), login }))
  if ('error' in went) throw new Error(went.error)
  const given = oauth.token(new URLSearchParams({ grant_type: 'authorization_code', code: new URL(went.location).searchParams.get('code') ?? '', redirect_uri: CALLBACK }), { id: app.clientId, secret: app.secret })
  if ('error' in given) throw new Error(`no access: ${given.error}`)
  return given.access
}
const same = (say: Say): Say => say
const merged = (is: boolean): void => {
  if (!is) throw new Error('the host did not merge it')
}
const peopleOf = (names: { vera: string; olaf: string }, vera: string | number, olaf: string | number): TalkingHost['people'] => ({ vera: { id: String(vera), login: names.vera }, olaf: { id: String(olaf), login: names.olaf } })
const long = () => AbortSignal.timeout(60_000)
const at = (spot: { side?: 'new' | 'old'; line?: number | null; startLine?: number | null; text?: string | null } | undefined) => ({ side: spot?.side ?? ('new' as const), line: spot?.line ?? null, startLine: spot?.startLine ?? null, text: spot?.text ?? null })

const START: Record<TalkingName, () => Promise<TalkingHost>> = {
  GitHub: async () => {
    const h = await githubUnderTest()
    const { state } = h.fake
    const names = { vera: 'octo-owner', olaf: 'octo-hidden-user' }
    for (const at of state.fixtures.installations) at.users?.push(names.olaf)
    state.collaboratorRoles.set(h.repository.toLowerCase(), new Map([[names.olaf, 'write'], [names.vera, 'write']]))
    const tokens = { vera: state.people.make(names.vera).token, olaf: state.people.make(names.olaf).token }
    const idOf = async (token: string) => ((await (await fetch(`${h.apiUrl}/user`, { headers: { authorization: `Bearer ${token}` } })).json()) as { id: number }).id
    const people = peopleOf(names, await idOf(tokens.vera), await idOf(tokens.olaf))
    const repository = { provider: 'github' as const, fullName: h.repository, baseUrl: h.fake.webUrl }
    const app = gitHubSay(h.client, h.repository, async () => h.token)
    const pr = (n: number) => state.pull(h.repository, n)!
    const driver = githubRequests(h.apiUrl, h.repository)
    const driverMerge = async (n: number, isSquash: boolean): Promise<void> => {
      const res = await fetch(`${h.apiUrl}/_dev/pulls/${h.repository}/${n}/merge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method: isSquash ? 'squash' : 'merge' }) })
      // 502: nobody listens to its webhooks
      merged(res.ok || res.status === 502)
    }
    return {
      name: 'GitHub', git: h.git, under: h, mergeThere: (n, isSquash = false) => driverMerge(n, isSquash), closeThere: (n) => driver.close(n), driver, requests: gitHubRequests({ client: h.client, repository: h.repository, token: async () => h.token }), names, people,
      talk: gitHubTalk({ repository: h.repository, says: app, settings: app, solved: (n) => solvedAtGitHub(h.client, h.repository, async () => h.token, n) }),
      voice: (who, around = same) => gitHubVoice(around(who === null ? app : sayAsPerson(h.client, {}, { repository, token: tokens[who], signal: long() })), h.repository),
      async open(o) {
        const number = await driver.open(o)
        pr(number).author = names.olaf
        return number
      },
      head: (n) => h.git.head(pr(n).head)!, url: (n) => `${h.fake.webUrl}/${h.repository}/pull/${n}`,
      standing: (n) => pr(n).reviewComments.filter((c) => !c.answers).map((c) => {
        const side = c.side === 'LEFT' ? 'old' : 'new'
        const commit = side === 'old' ? h.git.mergeBase('main', c.commitId!)! : c.commitId!
        const path = side === 'old' ? (h.git.changes(commit, c.commitId!).find((x) => x.path === c.path)?.previous ?? c.path) : c.path
        const blob = h.git.entry(commit, path)
        const text = blob ? (h.git.blob(blob.sha).toString().split('\n')[c.line - 1] ?? null) : null
        return { key: String(c.id), body: c.body, by: c.author, path: c.path, side, line: c.line, startLine: c.startLine ?? null, text, answers: pr(n).reviewComments.filter((a) => a.answers === c.id).map((a) => ({ body: a.body, by: a.author })) }
      }),
      below: (n) => [...pr(n).comments, ...pr(n).reviews.filter((r) => r.body !== '')].map((c) => ({ body: c.body, by: c.author })),
      solve: (n, key) => void (pr(n).reviewComments.find((c) => String(c.id) === key)!.resolved = true),
      drafts: () => 0,
      begins: async () => {},
      messages: (n) => pr(n).reviews.length,
      verdict(n, who) {
        const last = pr(n).reviews.filter((r) => r.author === names[who] && r.state !== 'COMMENTED').at(-1)
        return last ? (last.state === 'APPROVED' ? 'approved' : 'changes_requested') : null
      },
      isMerged: (n) => pr(n).merged,
      queue: {
        on: (is) => void state.rulesets.set(h.repository, is ? [{ name: 'main', rules: ['merge_queue'] }] : []),
        has: (n) => pr(n).queuedAt !== undefined,
        merges: (n) => void state.mergePull(pr(n), {}),
        throwsOut: (n) => state.dequeue(pr(n), 'failed_checks'),
      },
      onlyWays: (ways, isOld = false) => void state.rulesets.set(h.repository, ways === null ? [] : isOld ? [{ name: 'main', rules: ['required_linear_history'], isOld }] : [{ name: 'main', rules: ['pull_request'], parameters: { pull_request: { allowed_merge_methods: [...ways] } } }]),
      endAccess: () => void state.people.endAll(names.vera),
      stop: h.stop,
    }
  },

  GitLab: async () => {
    const h = await gitlabUnderTest()
    const names = { vera: 'vera', olaf: 'olaf' }
    h.fake.people.add({ id: 9001, login: names.vera, name: 'Vera Reviewer', email: 'vera@contoso.test', roles: { [h.projectId]: 'developer' } })
    h.fake.people.add({ id: 9002, login: names.olaf, name: 'Olaf Author', email: 'olaf@contoso.test', roles: { [h.projectId]: 'developer' } })
    const tokens = { vera: signIn(h.fake.people.oauth, names.vera, ['api']), olaf: signIn(h.fake.people.oauth, names.olaf, ['api']) }
    const repository = { provider: 'gitlab' as const, fullName: 'acme/specs', baseUrl: 'https://gitlab.test' }
    const mr = (n: number) => h.fake.mergeRequest(h.projectId, n)
    const driver = gitlabRequests(h.fake, h.projectId)
    const rules = { resolve: h.net.resolve, fetch: h.net.fetch }
    const say = (who: Speaker) => (who === null ? asGitLab(h.host) : sayAsPerson(null as never, rules, { repository, token: tokens[who], signal: long() }))
    return {
      name: 'GitLab', git: h.git, under: h, mergeThere: h.merge, closeThere: h.close, driver, requests: h.host, names, people: peopleOf(names, 9001, 9002), talk: gitLabTalk(h.host),
      voice: (who, around = same) => gitLabVoice(h.host, around(say(who)), who === null ? null : names[who]),
      async open(o) {
        const number = driver.open(o) as number
        Object.assign(mr(number), { author: names.olaf, authorId: 9002 })
        return number
      },
      head: (n) => h.git.head(mr(n).sourceBranch)!, url: (n) => `https://gitlab.test/acme/specs/-/merge_requests/${n}`,
      standing: (n) => mr(n).discussions.flatMap((d) => {
        const [first, ...answers] = d.notes
        return first?.position ? [{ key: d.id, body: first.body, by: first.author, path: first.position.path, ...at(first.position), answers: answers.map((a) => ({ body: a.body, by: a.author })) }] : []
      }),
      below: (n) => mr(n).discussions.flatMap((d) => (d.notes[0]?.position ? [] : d.notes.filter((x) => !x.system).map((x) => ({ body: x.body, by: x.author })))),
      solve: (n, key) => void (mr(n).discussions.find((d) => d.id === key)!.notes[0]!.resolved = true),
      drafts: (n) => mr(n).drafts.length,
      begins: async (n, note) => void (await say('vera')('draft', { method: 'POST', path: `/merge_requests/${n}/draft_notes`, json: { note } })),
      messages: (n) => mr(n).messages,
      verdict: (n, who) => (mr(n).approvedBy.includes(names[who]) ? 'approved' : mr(n).reviewers.get(names[who]) === 'requested_changes' ? 'changes_requested' : null),
      isMerged: (n) => mr(n).state === 'merged',
      queue: {
        on: (is) => void (h.fake.projects.get(h.projectId)!.trains = is),
        has: (n) => mr(n).trainAt !== undefined,
        merges: (n) => h.fake.leaveTrain(h.projectId, n, { merged: true }),
        throwsOut: (n) => h.fake.leaveTrain(h.projectId, n, { because: 'the pipeline did not succeed' }),
      },
      endAccess: () => h.fake.people.oauth.endAll(names.vera),
      stop: h.stop,
    }
  },

  'Azure DevOps': async () => {
    const h = await azureUnderTest()
    const names = { vera: 'vera@contoso.test', olaf: 'olaf@contoso.test' }
    const project = h.ref.name.slice(0, h.ref.name.lastIndexOf('/'))
    for (const [who, name] of [['vera', 'Vera Reviewer'], ['olaf', 'Olaf Author']] as const) {
      h.fake.person(names[who], name)
      h.organisation.user(names[who], { projects: { [project]: 'contributor' } })
    }
    const tokens = { vera: signIn(h.fake.people, names.vera, ['vso.code_write']), olaf: signIn(h.fake.people, names.olaf, ['vso.code_write']) }
    const repository = { provider: 'azure_devops' as const, fullName: `contoso/${h.ref.name}`, baseUrl: 'https://dev.azure.com/contoso' }
    const idOf = async (token: string) => ((await (await h.net.fetch('https://dev.azure.com/contoso/_apis/connectionData', { headers: { authorization: `Bearer ${token}` } })).json()) as { authenticatedUser: { id: string } }).authenticatedUser.id
    const ids = { vera: await idOf(tokens.vera), olaf: await idOf(tokens.olaf) }
    const pr = (n: number) => h.repository.pullRequests.find((p) => p.id === n)!
    const driver = azureRequests(h.repository)
    const rules = { resolve: h.net.resolve, fetch: h.net.fetch }
    const say = (who: Speaker) => (who === null ? asAzure(h.host) : sayAsPerson(null as never, rules, { repository, token: tokens[who], signal: long() }))
    return {
      name: 'Azure DevOps', git: h.git, under: h, mergeThere: (n, squash = false) => merged(h.repository.complete(n, { squash })), closeThere: (n) => h.repository.abandon(n), driver, requests: h.host, names, people: peopleOf(names, ids.vera, ids.olaf), talk: azureTalk(h.host),
      voice: (who, around = same) => azureVoice(h.host, around(say(who)), who === null ? null : ids[who], async () => {}),
      async open(o) {
        const number = driver.open(o) as number
        pr(number).author = { id: ids.olaf, name: 'Olaf Author', email: names.olaf }
        return number
      },
      head: (n) => h.git.head(pr(n).source)!, url: (n) => `https://dev.azure.com/contoso/_git/x/pullrequest/${n}`,
      standing: (n) => pr(n).threads.flatMap((t) => {
        const [first, ...answers] = t.comments.filter((c) => !c.deleted)
        return t.file && first && !t.deleted ? [{ key: String(t.id), body: first.content, by: first.by?.uniqueName ?? '', path: t.file.path, ...at(t.file), answers: answers.map((a) => ({ body: a.content, by: a.by?.uniqueName ?? '' })) }] : []
      }),
      below: (n) => pr(n).threads.flatMap((t) => (t.file ? [] : t.comments.filter((c) => !c.deleted).map((c) => ({ body: c.content, by: c.by?.uniqueName ?? '' })))),
      solve: (n, key) => void (pr(n).threads.find((t) => String(t.id) === key)!.status = 'fixed'),
      drafts: () => 0,
      begins: async () => {},
      messages: () => null,
      verdict(n, who) {
        const vote = pr(n).votes.find((v) => v.email === names[who])?.vote ?? 0
        return vote > 0 ? 'approved' : vote < 0 ? 'changes_requested' : null
      },
      isMerged: (n) => pr(n).status === 'completed',
      endAccess: () => h.fake.people.endAll(names.vera),
      stop: h.stop,
    }
  },

  'Bitbucket Cloud': async () => {
    const h = await bitbucketUnderTest()
    const names = { vera: 'vera', olaf: 'olaf' }
    const signed = (nickname: string, name: string) => h.fake.signsIn({ name, nickname, emails: [{ email: `${nickname}@contoso.test`, is_primary: true, is_confirmed: true }], workspaces: { contoso: 'write' } }).account
    const vera = signed(names.vera, 'Vera Reviewer')
    const olaf = signed(names.olaf, 'Olaf Author')
    const scopes = ['account', 'email', 'pullrequest:write', 'repository:write']
    const tokens = { vera: signIn(h.fake.oauth, names.vera, scopes), olaf: signIn(h.fake.oauth, names.olaf, scopes) }
    const repository = { provider: 'bitbucket' as const, fullName: h.repository.fullName, baseUrl: 'https://bitbucket.org/contoso' }
    const pr = (n: number) => h.repository.pullRequests.find((p) => p.id === n)!
    const driver = bitbucketCloudRequests(h.repository, (name) => h.fake.person(name))
    const rules = { resolve: h.net.resolve, fetch: h.net.fetch }
    const all = (n: number) => pr(n).comments.filter((c) => !c.deleted)
    const firstOf = (n: number, id: number): number => {
      const parent = pr(n).comments.find((c) => c.id === id)?.parent
      return parent ? firstOf(n, parent) : id
    }
    return {
      name: 'Bitbucket Cloud', git: h.git, under: h, mergeThere: (n, squash = false) => merged(h.repository.merge(n, { squash })), closeThere: (n) => h.repository.decline(n), driver, requests: h.host, names, people: peopleOf(names, vera.uuid, olaf.uuid), talk: bitbucketCloudTalk(h.host),
      voice: (who, around = same) => bitbucketCloudVoice(h.host, around(who === null ? asBitbucket(h.host) : sayAsPerson(null as never, rules, { repository, token: tokens[who], signal: long() }))),
      async open(o) {
        const number = driver.open(o) as number
        pr(number).author = olaf
        return number
      },
      head: (n) => h.git.head(pr(n).source)!, url: (n) => `https://bitbucket.org/contoso/order-service/pull-requests/${n}`,
      standing: (n) => all(n).filter((c) => c.inline && !c.parent).map((c) => ({
        key: String(c.id), body: c.body, by: c.user.nickname, path: c.inline!.path, ...at(c.spot), answers: all(n).filter((a) => a.parent && firstOf(n, a.id) === c.id).map((a) => ({ body: a.body, by: a.user.nickname })),
      })),
      below: (n) => all(n).filter((c) => !c.inline && !c.parent).map((c) => ({ body: c.body, by: c.user.nickname })),
      solve: (n, key) => void (pr(n).comments.find((c) => String(c.id) === key)!.resolved = true),
      drafts: () => 0,
      begins: async () => {},
      messages: () => null,
      verdict: (n, who) => [...pr(n).verdicts].find(([user]) => user.nickname === names[who])?.[1] ?? null,
      isMerged: (n) => pr(n).state === 'MERGED',
      endAccess: () => h.fake.oauth.endAll(names.vera),
      stop: h.stop,
    }
  },

  'Bitbucket Data Center': async () => {
    const h = await bitbucketServerUnderTest()
    // the name in an address is another one than the login
    const names = { vera: 'Vera.Reviewer', olaf: 'olaf' }
    const [vera, olaf] = [h.fake.user(names.vera, 'Vera Reviewer'), h.fake.user(names.olaf, 'Olaf Author')]
    for (const user of [vera, olaf]) h.fake.signsIn(user, { SHOP: 'write' })
    const tokens = { vera: signIn(h.fake.oauth, names.vera, ['REPO_WRITE']), olaf: signIn(h.fake.oauth, names.olaf, ['REPO_WRITE']) }
    const repository = { provider: 'bitbucket' as const, fullName: h.repository.fullName, baseUrl: h.fake.baseUrl }
    const pr = (n: number) => h.repository.pullRequests.find((p) => p.id === n)!
    const driver = bitbucketServerRequests(h.repository, (name) => h.fake.user(name))
    const rules = { resolve: h.net.resolve, fetch: h.net.fetch }
    const say = (who: Speaker) => (who === null ? asBitbucket(h.host) : sayAsPerson(null as never, rules, { repository, token: tokens[who], signal: long() }))
    type Written = ReturnType<typeof pr>['comments'][number]
    const within = (list: readonly Written[]): Written[] => list.flatMap((c) => [c, ...within(c.answers)])
    return {
      name: 'Bitbucket Data Center', git: h.git, under: h, mergeThere: (n, squash = false) => merged(h.repository.merge(n, { squash })), closeThere: (n) => h.repository.decline(n), driver, requests: h.host, names, people: peopleOf(names, vera.id, olaf.id), talk: bitbucketServerTalk(h.host),
      voice: (who, around = same) => bitbucketServerVoice(h.host, around(say(who)), { slug: who === null ? null : () => bitbucketServerSlug(rules, h.fake.baseUrl, tokens[who], names[who]), isRelayed: false }),
      async open(o) {
        const number = driver.open(o) as number
        pr(number).author = olaf
        return number
      },
      head: (n) => h.git.head(pr(n).source)!, url: (n) => `${h.fake.baseUrl}/projects/SHOP/repos/order-service/pull-requests/${n}`,
      standing: (n) => pr(n).comments.filter((c) => c.anchor && !c.isPending).map((c) => ({
        key: String(c.id), body: c.text, by: c.author.name, path: c.anchor!.path, ...at(c.spot), answers: within(c.answers).filter((a) => !a.isPending).map((a) => ({ body: a.text, by: a.author.name })),
      })),
      below: (n) => pr(n).comments.filter((c) => !c.anchor && !c.isPending).map((c) => ({ body: c.text, by: c.author.name })),
      solve: (n, key) => void (pr(n).comments.find((c) => String(c.id) === key)!.resolved = true),
      drafts: (n) => within(pr(n).comments).filter((c) => c.isPending).length,
      begins: async (n, text) => void (await say('vera')('draft', { method: 'POST', path: `/pull-requests/${n}/comments`, json: { text, state: 'PENDING' } })),
      messages: (n) => pr(n).messages,
      verdict(n, who) {
        const status = [...pr(n).reviewers, ...(pr(n).others ?? [])].find((r) => r.user.name === names[who])?.status
        return status === 'APPROVED' ? 'approved' : status === 'NEEDS_WORK' ? 'changes_requested' : null
      },
      isMerged: (n) => pr(n).state === 'MERGED',
      endAccess: () => h.fake.oauth.endAll(names.vera),
      stop: h.stop,
    }
  },
}

export const TALKING = Object.keys(START) as TalkingName[]
export const talkingHost = (name: TalkingName): Promise<TalkingHost> => START[name]()
/** A name that nothing else has. */
export const unique = (what: string): string => `${what}-${randomBytes(4).toString('hex')}`
