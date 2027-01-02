/**
 * PRQ-6: the applications with which people sign in at the Git servers that are not GitHub (`git_person_apps`): an Owner or Admin
 * registers one at the server and enters it here (packages/platform-client/src/schemas/git-sign-ins.ts has the routes).
 *
 * - The secret is encrypted with the organisation's key, and no answer, log line or audit row has it.
 * - An access works only with the application that asked for it. So another application, or none, unlinks everybody at that server.
 * - An application, and whatever people linked, goes with the last connection to its server (`leaveServers`), as the credential of a
 *   connection does.
 */
import type { OrgTx } from '@nexgile/db'
import type { GitSignInProblem, GitSignInProvider, GitSignIns, GitSignInServer, SaveGitSignInBody } from '@nexgile/platform-client'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { packEncrypted } from '../../../notifications/email-data.ts'
import { productOf } from '../bitbucket/place.ts'
import { HostAway, HostSaidNo, serverName } from './hosts.ts'
import { askTheOthers, serversOf } from './places.ts'
import { isByPerson } from '../../repository-rights/rule.ts'
import { PERSON_APP_LABEL, type Meta, type PersonGit, type Taken, type Who } from './service.ts'

/** At `https://bitbucket.org/<workspace>` or `https://dev.azure.com/<organisation>` the host alone names nobody. */
const hostIn = (baseUrl: string) => new URL(baseUrl).host

const isOther = (provider: string): provider is GitSignInProvider => provider !== 'github'

/** The servers where an application can be entered; `baseUrl`: only this one. */
async function serversWithApps(tx: OrgTx, people: PersonGit, baseUrl: string | null = null): Promise<GitSignInServer[]> {
  const servers = (await serversOf(tx, people.gitHubUrl())).flatMap(({ provider, baseUrl: at }) => (isOther(provider) && !people.isSwitchedOff(tx.orgId, provider) && (baseUrl === null || at === baseUrl) ? [{ provider, baseUrl: at }] : []))
  if (servers.length === 0) return []
  const apps = await tx.named('git.person.apps_shown')<{ id: string; baseUrl: string; clientId: string; tenant: string | null; updatedAt: Date; people: number }>`
    select p.id, p.base_url as "baseUrl", p.client_id as "clientId", p.tenant, p.updated_at as "updatedAt",
      (select count(*)::int from person_git_accounts a where a.org_id = p.org_id and a.base_url = p.base_url) as people
    from git_person_apps p where p.org_id = ${tx.orgId}`
  const tenants = await tx.named('git.person.tenants')<{ baseUrl: string; tenant: string }>`
    select regexp_replace(c.base_url, '/+$', '') as "baseUrl", max(c.tenant) as tenant from git_token_credentials c
    join git_installations i on i.org_id = c.org_id and i.id = c.installation_id and i.removed_at is null and i.provider = 'azure_devops'
    where c.org_id = ${tx.orgId} and c.tenant is not null group by 1`
  return servers.map(({ provider, baseUrl: at }) => {
    const app = apps.find((a) => a.baseUrl === at)
    return {
      provider, baseUrl: at, host: serverName(at), product: provider === 'bitbucket' ? productOf(hostIn(at)) : null,
      suggestedTenant: tenants.find((t) => t.baseUrl === at)?.tenant ?? null,
      app: app ? { id: app.id, clientId: app.clientId, tenant: app.tenant, updatedAt: new Date(app.updatedAt).toISOString(), people: app.people } : null,
    }
  })
}

export const signInsShown = async (tx: OrgTx, people: PersonGit): Promise<GitSignIns> => ({ callbackUrl: people.callbackUrl(), servers: await serversWithApps(tx, people) })

const refused = (path: keyof SaveGitSignInBody, message: string, reason?: GitSignInProblem) =>
  new ApiError('validation_failed', 'The sign-in could not be saved.', { details: [{ path, message, ...(reason ? { reason } : {}) }] })

const notConnected = () => new ApiError('not_found', 'No Git server with this address is connected.')

type Deps = Pick<AppDeps, 'db' | 'auditSink' | 'keys' | 'notifier' | 'logger' | 'now' | 'personGit'>

export async function saveSignIn(deps: Deps, who: Who, body: SaveGitSignInBody, meta: Meta): Promise<GitSignInServer> {
  const { db, personGit: people, auditSink, keys, now } = deps
  const { clientId } = body
  const baseUrl = body.baseUrl.replace(/\/+$/, '')
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => db.withOrg(who.orgId, run, { userId: who.userId, name })
  const { server, kept, keptSecret } = await inOrg('git.sign_in.read', async (tx) => {
    const [server] = await serversWithApps(tx, people, baseUrl)
    const kept = server ? await people.appAt(tx, baseUrl) : null
    return { server, kept, keptSecret: kept && body.clientSecret === undefined ? await people.secretOf(tx, kept) : null }
  })
  if (!server) throw notConnected()
  const { provider } = server
  const tenant = provider === 'azure_devops' ? (body.tenant ?? null) : null
  if (provider === 'azure_devops' && tenant === null) throw refused('tenant', 'the Microsoft Entra tenant is needed')
  if (provider !== 'azure_devops' && body.tenant !== undefined) throw refused('tenant', 'only for Azure DevOps')
  if (provider === 'azure_devops' && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clientId)) throw refused('clientId', 'the application (client) id of Microsoft Entra ID is needed')
  const isSame = kept !== null && kept.clientId === clientId && kept.tenant === tenant
  const secret = body.clientSecret ?? (isSame ? keptSecret : null)
  if (secret === null) throw refused('clientSecret', 'the secret of this application is needed')
  try {
    await people.registered(provider, baseUrl, { clientId, secret, tenant }).check()
  } catch (err) {
    if (err instanceof HostSaidNo) throw refused('clientSecret', err.message, 'app_refused')
    if (err instanceof HostAway) throw refused('baseUrl', err.message, 'unreachable')
    throw err
  }

  const at = new Date(now())
  const { saved, taken, accounts, isNew } = await inOrg('git.sign_in.save', async (tx) => {
    // one at a time, also when there is none yet
    await tx.named('git.sign_in.lock')`select pg_advisory_xact_lock(hashtextextended(${`git_person_apps:${tx.orgId}`}, 0))`
    const before = await people.appAt(tx, baseUrl, 'update')
    if ((before?.updatedAt.getTime() ?? null) !== (kept?.updatedAt.getTime() ?? null)) throw new ApiError('conflict', 'Somebody else changed this sign-in at the same moment. Look at it again.')
    const { taken, accounts } = before && !isSame ? await people.takeCounted(tx, null, { baseUrl }, 'sign_in', { type: 'user', id: who.userId }, meta) : { taken: [], accounts: 0 }
    const id = before?.id ?? Bun.randomUUIDv7()
    const sealed = packEncrypted(await keys.encryptForOrg(tx, { label: PERSON_APP_LABEL, id }, secret))
    await tx.named('git.sign_in.put')`
      insert into git_person_apps (org_id, id, provider, base_url, tenant, client_id, client_secret_encrypted, created_by, created_at, updated_at)
      values (${tx.orgId}, ${id}, ${provider}, ${baseUrl}, ${tenant}, ${clientId}, ${sealed}, ${who.userId}, ${at}, ${at})
      on conflict (org_id, base_url) do update set tenant = excluded.tenant, client_id = excluded.client_id, client_secret_encrypted = excluded.client_secret_encrypted, updated_at = excluded.updated_at`
    // the connection may have gone while the server was asked
    const [saved] = await serversWithApps(tx, people, baseUrl)
    if (!saved) throw notConnected()
    await auditSink.record(
      {
        action: 'git.sign_in_saved', orgId: tx.orgId, actor: { type: 'user', id: who.userId }, target: { type: 'git_sign_in', id }, outcome: 'success',
        details: { provider, host: hostIn(baseUrl), is_new: before === null, accounts_unlinked: accounts }, ...meta,
      },
      tx,
    )
    return { saved, taken, accounts, isNew: before === null }
  })
  people.giveAllBack(taken)
  deps.logger.info('Sign-in at a Git server saved', { event: 'git.sign_in_saved', org_id: who.orgId, provider, is_new: isNew, accounts_unlinked: accounts })
  if (isNew || !isSame) await askForOneMore(deps, who, baseUrl)
  return saved
}

/** People can link one more account now: those who have none there are asked, where names are kept at all. */
async function askForOneMore(deps: Deps, who: Who, baseUrl: string): Promise<void> {
  const needs = await deps.db.withOrg(who.orgId, async (tx) => ({ name: (await deps.personGit.choiceOf(tx, who.userId)).identity, rights: await isByPerson(tx) }), { userId: who.userId, name: 'git.sign_in.choice' })
  if (needs.name === 'bot' && !needs.rights) return
  await askTheOthers(deps, deps.personGit, who, needs, baseUrl).catch((err: unknown) =>
    deps.logger.warn('People were not asked to link an account', { event: 'git.person_accounts_not_asked', org_id: who.orgId, detail: err instanceof Error ? err.name : 'error' }),
  )
}

export async function removeSignIn(deps: Deps, who: Who, id: string, meta: Meta): Promise<boolean> {
  const { personGit: people } = deps
  const taken = await deps.db.withOrg(
    who.orgId,
    async (tx) => {
      const [app] = await tx.named('git.sign_in.one')<{ id: string; baseUrl: string; provider: GitSignInProvider }>`
        select id, base_url as "baseUrl", provider from git_person_apps where org_id = ${tx.orgId} and id = ${id} for update`
      return app ? dropApp(deps, tx, app, 'person', { type: 'user', id: who.userId }, meta) : null
    },
    { userId: who.userId, name: 'git.sign_in.remove' },
  )
  if (taken) people.giveAllBack(taken)
  return taken !== null
}

type Dropping = Pick<AppDeps, 'auditSink' | 'personGit'>
type Actor = { type: 'user' | 'system'; id: string | null }

async function dropApp({ auditSink, personGit }: Dropping, tx: OrgTx, app: { id: string; baseUrl: string; provider: GitSignInProvider }, reason: 'person' | 'detached', actor: Actor, meta: Meta): Promise<Taken[]> {
  const { taken, accounts } = await personGit.takeApp(tx, app, actor, meta)
  await auditSink.record(
    {
      action: 'git.sign_in_removed', orgId: tx.orgId, actor, target: { type: 'git_sign_in', id: app.id }, outcome: 'success',
      details: { provider: app.provider, host: hostIn(app.baseUrl), reason, accounts_unlinked: accounts }, ...meta,
    },
    tx,
  )
  return taken
}

/**
 * After a connection went: what is kept for a server that the organisation has no connection to any more goes with it, the application
 * and the accounts of its people. Nothing shows them any more, so nobody could take them away.
 */
export async function leaveServers(deps: Dropping, tx: OrgTx, actor: Actor, meta: Meta): Promise<Taken[]> {
  const { personGit: people } = deps
  const there = new Set((await serversOf(tx, people.gitHubUrl())).map((s) => s.baseUrl))
  const apps = await tx.named('git.person.apps_left')<{ id: string; baseUrl: string; provider: GitSignInProvider }>`
    select id, base_url as "baseUrl", provider from git_person_apps where org_id = ${tx.orgId} order by id for update`
  const taken: Taken[] = []
  for (const app of apps) if (!there.has(app.baseUrl)) taken.push(...(await dropApp(deps, tx, app, 'detached', actor, meta)))
  const accounts = await tx.named('git.person.accounts_left')<{ baseUrl: string }>`select distinct base_url as "baseUrl" from person_git_accounts where org_id = ${tx.orgId}`
  for (const { baseUrl } of accounts) if (!there.has(baseUrl)) taken.push(...(await people.take(tx, null, { baseUrl }, 'sign_in', actor, meta)))
  return taken
}
