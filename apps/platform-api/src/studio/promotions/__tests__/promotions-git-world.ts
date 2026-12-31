/**
 * Projects with branches in a repository of a made-up Git host (`test/helpers/talking.ts`), for the tests of the pull requests with which one branch is brought
 * into another (BLD-9). Eddie is Vera there and Adam is Olaf: each merges with an account of their own.
 */
import { expect } from 'bun:test'
import { StudioGitConnection, StudioPromotion, type StudioFileInput } from '@nexgile/platform-client'
import { talkingHost, type TalkingHost, type TalkingName } from '../../../../test/helpers/talking.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { HostAccessError } from '../../../specs/repo-sync/host-error-types.ts'
import type { PersonAccess, PersonAccount } from '../../../modules/git/person/service.ts'
import type { Say } from '../../../pull-requests/talk/host.ts'
import { gitWorld, type GitWorld } from '../../git/__tests__/git-world.ts'
import type { AtHostEnv } from '../at-host.ts'
import { sweepRequests } from '../request.ts'
import { withPlaces } from '../../reading/places.ts'
import { studioPromotionHandlers } from '../routes.ts'
import { promotionsWorld } from './promotions-world.ts'

const PROVIDERS = { GitHub: 'github', GitLab: 'gitlab', 'Azure DevOps': 'azure_devops', 'Bitbucket Cloud': 'bitbucket', 'Bitbucket Data Center': 'bitbucket' } as const

export async function promotionsGitWorld(tag: string, name: TalkingName) {
  const g: GitWorld = await gitWorld(tag)
  const host: TalkingHost = await talkingHost(name)
  const { editor: eddie, admin: adam, owner: olivia, viewer: victor } = g.c.members.A
  const provider = PROVIDERS[name]
  const baseUrl = provider === 'github' ? g.w.deps.git.github.webUrl.replace(/\/+$/, '') : `https://${name.toLowerCase().replaceAll(' ', '-')}.test`
  const { owner, name: repo } = host.under.ref
  const [installation, repositoryId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await g.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${g.A}, ${provider}, ${installation}, ${owner}, 'organization', 'all', '{}'::jsonb, null, now(), now())`
  if (provider !== 'github') {
    await g.w.t.admin`
      insert into git_token_credentials (installation_id, org_id, host, base_url, username, label, token_encrypted, validated_at)
      values (${installation}, ${g.A}, ${new URL(baseUrl).host}, ${baseUrl}, 'x', 'Test', '\\x00'::bytea, now())`
  }
  await g.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repositoryId}, ${g.A}, ${installation}, ${provider}, ${repositoryId}, ${`${owner}/${repo}`}, 'main', true, ${`${baseUrl}/${owner}/${repo}`}, ${`${baseUrl}/${owner}/${repo}.git`}, now())`
  g.env.host = () => host.under.host

  const state = {
    /** What happens on the way to the host and back, when a person merges. */
    around: undefined as ((say: Say) => Say) | undefined,
    /** Nobody gets an answer when Studio reads. */
    isAway: false,
    needs: null as 'not_linked' | 'ended' | null,
  }
  const accountOf = (userId: string): PersonAccount | null => {
    const as = userId === eddie.userId ? 'vera' : userId === adam.userId ? 'olaf' : null
    if (!as || state.needs === 'not_linked') return null
    const { id, login } = host.people[as]
    return { rowId: userId, provider, baseUrl, id, login, name: login, email: 'someone@a.test', state: state.needs ?? 'valid', linkedAt: new Date(0) }
  }
  const own: Partial<AtHostEnv> = {
    people: {
      choiceOf: async () => ({ identity: 'person', required: false }),
      signInsOf: async () => new Set([baseUrl]),
      accountsOf: async (_tx: unknown, userId: string) => [accountOf(userId)].filter(Boolean),
      accessOf: async ({ userId }: { userId: string }): Promise<PersonAccess> => {
        const account = accountOf(userId)
        return account ? { account, token: 'made-up' } : { needs: 'not_linked' }
      },
      noteRefused: async () => {},
    } as unknown as AtHostEnv['people'],
    requests: () => new Proxy(host.requests, {
      get: (target, key) => {
        if (state.isAway) return async () => { throw new HostAccessError('gitlab', 'token_refused', 'no') }
        const value = Reflect.get(target, key, target) as unknown
        return typeof value === 'function' ? value.bind(target) : value
      },
    }),
    hosts: { talk: () => host.talk, voice: (_org, _place, as) => host.voice(as && (as.login === host.names.vera ? 'vera' : 'olaf'), state.around) },
  }
  const app = g.w.app({ deps: { flags: g.w.deps.flags }, handlers: withPlaces(g.w.deps.packagePlaces, studioPromotionHandlers({ ...g.w.deps }, own)) })
  const p = promotionsWorld({ call: (who, method, rest, body) => app.call(who, method, `/api/v1/orgs/${g.A}/studio${rest}`, body) }, eddie)
  const { git } = host

  const tell = async (event: 'push' | 'pull_request', action: string | null, one: StudioPromotion): Promise<void> => {
    if (provider !== 'github') return
    const number = one.request!.number!
    const { head: ref } = await host.under.pullRequest(number)
    const payload = event === 'push' ? { ref: `refs/heads/${ref}`, before: '0'.repeat(40), after: git.head(ref), commits: [], sender: { id: 1, type: 'User' } } : { number, pull_request: { number, merged: host.isMerged(number), head: { ref } } }
    await g.w.deps.git.bus.publish({ provider, orgId: g.A, repositoryId, event, action, deliveryId: Bun.randomUUIDv7(), payload })
  }
  let folders = 0
  const world = {
    g, host, p, git, state, repositoryId, eddie, adam, olivia, victor,
    /** A connected project with a branch in Studio, and both of them in Git. */
    async start(files: StudioFileInput[], title = 'Refunds') {
      const folder = `agents/f${++folders}`
      const main = await g.project(files, title)
      expect((await g.connect(main, { repositoryId, folder })).status).toBe(200)
      await g.work()
      const branch = `form-${folders}`
      const form = await p.branch(main, branch)
      await g.work()
      return { main, form, folder, branch }
    },
    /** The files of a folder on a branch or at a commit, without what Git alone has. */
    inGit(folder: string, ref = 'main'): Record<string, string> {
      const all = (git.tree(git.commitOf(ref)!, true) ?? []).filter(({ path, type }) => type === 'blob' && path.startsWith(`${folder}/`)).map(({ path, sha }) => [path.slice(folder.length + 1), git.blob(sha).toString('utf8')])
      const { '.gitattributes': _, ...files } = Object.fromEntries(all) as Record<string, string>
      return files
    },
    connection: async (id: string): Promise<StudioGitConnection> => g.connection(id),
    /** A person merges it on the page of the host, or closes it. GitHub tells of it; of the others Studio hears nothing here. */
    async merge(one: StudioPromotion, isSquash = false): Promise<void> {
      await host.mergeThere(one.request!.number!, isSquash)
      await tell('pull_request', 'closed', one)
    },
    /** GitHub tells of the push that a merge is, with the account of whoever pressed the button there. */
    async tellOfMerge(sender: number): Promise<void> {
      const payload = { ref: 'refs/heads/main', before: '0'.repeat(40), after: git.head('main'), commits: [], sender: { id: sender, type: 'User' } }
      await g.w.deps.git.bus.publish({ provider, orgId: g.A, repositoryId, event: 'push', action: null, deliveryId: Bun.randomUUIDv7(), payload })
    },
    async closeThere(one: StudioPromotion): Promise<void> {
      await host.closeThere(one.request!.number!)
      await tell('pull_request', 'closed', one)
    },
    /** Somebody pushes to its branch. */
    async pushTo(one: StudioPromotion, files: Record<string, string>): Promise<void> {
      const { head } = await host.under.pullRequest(one.request!.number!)
      git.write(head, files)
      await tell('push', null, one)
    },
    /** What Studio knows within a minute. */
    async minute(): Promise<void> {
      g.w.clock.now += 60_000
      await sweepRequests(g.env, g.w.t.db, new Date(g.w.clock.now))
      await g.work()
    },
    /** Somebody asks to have it, and the jobs that follow have run. */
    async request(from: string, into: string, who: Person = eddie, body: Record<string, unknown> = {}): Promise<StudioPromotion> {
      const { id } = await p.bring(from, into, who, { way: 'pull_request', ...body })
      await g.work()
      return (await p.get(into, id)).promotion
    },
    read: async (id: string, of: StudioPromotion): Promise<StudioPromotion> => (await p.get(id, of.id)).promotion,
    /** Who heard what became of it since the last look, and by whom. */
    told: async (of: StudioPromotion): Promise<Array<[string, string, string | null]>> =>
      ((await g.w.t.admin`delete from notifications where type = 'studio.promotion.decided' and payload->>'promotionId' = ${of.id} returning user_id, actor_id, payload->>'what' as what`) as Array<{ user_id: string; actor_id: string | null; what: string }>)
        .map(({ user_id, what, actor_id }) => [user_id, what, actor_id]),
    async close() {
      await host.stop()
      await g.close()
    },
  }
  return world
}
export type PromotionsGitWorld = Awaited<ReturnType<typeof promotionsGitWorld>>
