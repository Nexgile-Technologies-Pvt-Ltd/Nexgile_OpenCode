/**
 * The tokens with which work signs in to a customer's cloud (MCH-13, docs/cloud/cloud-sign-in.md): who gets one, and what it says. Everything in it is what the
 * platform knows itself or looked up again; from the runner it takes only which thread it is and whose work, because only the runner knows that, and it asks
 * with the credential of its machine, which no command in the workspace can read.
 */
import type { OrgTx } from '@nexgile/db'
import {
  audienceOf,
  type CloudSettings,
  CLOUD_SIGN_IN_LIMITS as L,
  IDENTITY_PATHS,
  IDENTITY_TOKEN_TYPE,
  IdentityClaims,
  type IdentityConfiguration,
  identitySubject,
  type StartedBy,
  worksThere,
} from '@nexgile/platform-client'
import { type IDENTITY_REFUSALS, NO_CLOUD_SIGN_INS, type RunnerIdentityTokens, type RunnerIdentityTokensRequest } from '@nexgile/platform-client/internal'
import { createHash } from 'node:crypto'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { KeyServices } from '../keys/index.ts'
import { issuerOf } from '../oauth/metadata.ts'
import { meeting, setsFor } from '../rule-sets/collect.ts'
import { ruleSetsOn } from '../rule-sets/switch.ts'
import { placeFor } from '../runners/access.ts'
import { fixIdentityName } from './names.ts'
import { audienceSaid } from './service.ts'
import { noteUse, repositoryName, signInsFor, signInsOfWorkspace, type SignInRow } from './store.ts'
import { identityOn } from './switch.ts'

type Deps = Pick<AppDeps, 'db' | 'now' | 'auditSink'> & { config: Pick<AppDeps['config'], 'publicUrl' | 'identityIssuer'>; keys: Pick<KeyServices, 'identity'> }

/** The address that a cloud trusts. An installation whose own address is not public can name another one that shows the two documents. */
export const identityIssuer = (config: Deps['config']): string => issuerOf(config.identityIssuer ?? config.publicUrl)

export function identityConfiguration(issuer: string): IdentityConfiguration {
  return {
    issuer,
    jwks_uri: `${issuer}${IDENTITY_PATHS.keys}`,
    response_types_supported: ['id_token'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    claims_supported: Object.keys(IdentityClaims.shape),
    scopes_supported: ['openid'],
  }
}

export interface Work {
  organization: string
  orgId: string
  workspaceId: string | null
  thread: string | null
  repository: { id: string; name: string; branch: string } | null
  startedBy: StartedBy
  people?: readonly string[]
  automation?: string | undefined
  task?: string | undefined
  door?: string | undefined
  ruleSets?: readonly string[]
  isCheck?: boolean
}

/** The clocks of the platform and of a cloud differ by this much at most: a token was made so long ago as it is given, because clouds refuse one from the future. */
const CLOCK_SLACK_SECONDS = 180
const LONGEST_SECONDS = L.minutes.most * 60

/** One token, for one audience. The list of the claims is closed: `IdentityClaims` refuses what it does not name. */
export async function makeToken(deps: Pick<Deps, 'now' | 'config' | 'keys'>, work: Work, { audience, minutes }: { audience: string; minutes: number }): Promise<{ token: string; claims: IdentityClaims }> {
  const now = Math.floor(deps.now() / 1000)
  const iat = now - CLOCK_SLACK_SECONDS
  const claims = IdentityClaims.parse({
    iss: identityIssuer(deps.config),
    sub: await identitySubject({ organization: work.organization, repository: work.repository, workspaceId: work.workspaceId, isOutside: work.startedBy === 'outside' }),
    aud: audience,
    iat,
    nbf: iat,
    exp: Math.min(now + minutes * 60, iat + LONGEST_SECONDS),
    jti: Bun.randomUUIDv7(),
    organization: work.organization,
    organization_id: work.orgId,
    ...(work.workspaceId && { workspace_id: work.workspaceId }),
    ...(work.thread && { thread_id: work.thread }),
    ...(work.repository && { repository: work.repository.name, repository_id: work.repository.id, branch: work.repository.branch }),
    started_by: work.startedBy,
    ...(work.people?.length && { people: work.people }),
    ...(work.automation && { automation_id: work.automation }),
    ...(work.task && { task_id: work.task }),
    ...(work.door && { door: work.door }),
    ...(work.ruleSets?.length && { rule_sets: work.ruleSets }),
    ...(work.isCheck && { check: true }),
  })
  await deps.keys.identity.ready()
  return { token: await deps.keys.identity.sign(claims, { typ: IDENTITY_TOKEN_TYPE, maxLifetimeSeconds: LONGEST_SECONDS }), claims }
}

// ─── For a runner ────────────────────────────────────────────────────────────

export interface Who {
  orgId: string
  runnerInstanceId: string
  /** The workspace that a thread's machine belongs to: what counts there, counts for the thread. */
  homeWorkspaceId: string
}

/** For the heartbeat and the start of a runner; undefined: the switch is off. */
export async function cloudSignInsVersion(tx: OrgTx, homeWorkspaceId: string): Promise<string | undefined> {
  if (!identityOn(tx.orgId)) return undefined
  const said = await signInsOfWorkspace(tx, homeWorkspaceId)
  return said === '' ? NO_CLOUD_SIGN_INS : createHash('sha256').update(said).digest('base64url').slice(0, 32)
}

const PERSON = /^person:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i
const AUTOMATION = /^automation:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i
/** What the runner says of the work. A word that this version does not know makes the work one from outside: nothing gets more for being unknown. */
export function readFrom(from: readonly string[]): { people: string[]; automation?: string; task?: string; door?: string; startedBy: StartedBy } {
  const people = new Set<string>()
  let automation: string | undefined
  let task: string | undefined
  let door: string | undefined
  let isStrange = from.length === 0
  for (const one of from) {
    const person = PERSON.exec(one)?.[1]
    const auto = AUTOMATION.exec(one)?.[1]
    if (person) people.add(person.toLowerCase())
    else if (auto) automation = auto.toLowerCase()
    else if (one.startsWith('task:') && one.length > 5 && one.length <= 205) task = one.slice(5)
    else if (/^door:[a-z][a-z0-9_-]{0,38}$/.test(one)) door = one.slice(5)
    else isStrange = true
  }
  const startedBy = door !== undefined || isStrange ? 'outside' : automation !== undefined ? 'automation' : task !== undefined ? 'schedule' : 'person'
  return { people: [...people].sort(), startedBy, ...(automation !== undefined && { automation }), ...(task !== undefined && { task }), ...(door !== undefined && { door }) }
}

type Refusal = (typeof IDENTITY_REFUSALS)[number]
const refused = (code: Refusal, message: string): RunnerIdentityTokens => ({ items: [], refusal: { code, message } })
const FOR_ANYTHING = 'An administrator allows it under Settings, Cloud sign-in.'

/** What the platform finds out about the work before it makes a token. */
async function lookUp(tx: OrgTx, who: Who, body: RunnerIdentityTokensRequest): Promise<{ refusal: RunnerIdentityTokens } | { work: Omit<Work, 'organization'>; signIns: Array<SignInRow & { settings: CloudSettings; audience: string }> }> {
  const { people, automation, task, door, startedBy } = readFrom(body.from)
  const [there] = await tx.named('identity.work')<{ kind: string; repository: { id: string; name: string; branch: string | null } | null; door: string | null }>`
    select w.kind,
      (select jsonb_build_object('id', r.id, 'name', ${repositoryName(tx, tx.fragment`r`)}, 'branch', r.default_branch)
        from workspace_repositories wr join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id
        where wr.org_id = w.org_id and wr.workspace_id = w.id and wr.repository_id = ${body.repository?.id ?? null}::uuid and r.removed_at is null) as repository,
      (select t.door from cowork_threads t where t.org_id = w.org_id and t.workspace_id = w.id and t.runner_thread_id = ${body.thread}::text limit 1) as door
    from workspaces w where w.org_id = ${tx.orgId} and w.id = ${who.homeWorkspaceId} and w.state <> 'deleted'`
  if (!there) throw new ApiError('not_found')
  // the agents' own workspaces read documents; nobody works there with a cloud
  if (there.kind !== 'interactive') return { refusal: refused('not_allowed', `Work in this workspace gets no sign-in to a cloud.`) }
  for (const person of people) {
    if (!worksThere(await placeFor(tx, who.homeWorkspaceId, person))) return { refusal: refused('person_gone', 'Somebody who asked for this work cannot work in this workspace any more, so there is no sign-in to a cloud for it. Somebody else can go on with it in a new thread.') }
  }
  // the platform's own record says it too: a runner that was made before a door had a name knows it only from here
  const isOutside = startedBy === 'outside' || there.door !== null
  const through = door ?? there.door ?? undefined
  const sets = new Map<string, string>()
  if (ruleSetsOn(tx.orgId)) {
    const m = await meeting(tx, { workspaceId: who.homeWorkspaceId, people: 'there' })
    const which = setsFor(m, { people, ...(task !== undefined && { task }), ...(automation !== undefined && { automation }), ...(through !== undefined && { door: through }) })
    for (const id of which.keys()) sets.set(id, m.sets.get(id)!.name)
  }
  const repository = there.repository && { id: there.repository.id, name: there.repository.name, branch: body.repository?.branch ?? there.repository.branch ?? 'main' }
  const fit = (await signInsFor(tx, { repositoryId: repository?.id ?? null, ruleSetIds: [...sets.keys()] })).flatMap((one) => {
    const audience = audienceOf(one)
    return audience === null || (body.audience !== undefined && audience !== body.audience) ? [] : [{ ...one, audience }]
  })
  const signIns = fit.filter((one) => one.outside || !isOutside).slice(0, L.atOnce)
  if (signIns.length === 0) {
    const what = body.audience === undefined ? 'any cloud' : `"${body.audience}"`
    return {
      refusal: fit.length
        ? refused('outside', `The sign-in to ${what} is not for work that something outside started. ${FOR_ANYTHING}`)
        : refused('not_allowed', `There is no sign-in to ${what} for ${repository ? `work in ${repository.name}` : 'work without a repository'}. ${FOR_ANYTHING}`),
    }
  }
  return {
    signIns,
    work: { orgId: who.orgId, workspaceId: who.homeWorkspaceId, thread: body.thread, repository, startedBy: isOutside ? 'outside' : startedBy, people, automation, task, door: through, ruleSets: [...sets.values()].sort() },
  }
}

export async function tokensForRunner(deps: Deps, who: Who, body: RunnerIdentityTokensRequest, requestId: string): Promise<RunnerIdentityTokens> {
  const found = await deps.db.withOrg(who.orgId, (tx) => lookUp(tx, who, body), { name: 'identity.look_up' })
  if ('refusal' in found) return found.refusal
  const work: Work = { ...found.work, organization: await fixIdentityName(deps.db, who.orgId) }
  const made = await Promise.all(found.signIns.map(async (signIn) => ({ signIn, ...(await makeToken(deps, work, signIn)) })))
  // one that was removed in this moment gives no token any more
  const gone = new Set<string>()
  await deps.db.withOrg(
    who.orgId,
    async (tx) => {
      for (const { signIn, claims } of made) {
        const isNew = await noteUse(tx, { signInId: signIn.id, workspaceId: who.homeWorkspaceId, thread: body.thread ?? '', subject: claims.sub, at: new Date(deps.now()) })
        if (isNew === null) gone.add(signIn.id)
        if (!isNew) continue
        await deps.auditSink.record(
          {
            action: 'cloud_sign_in.used',
            orgId: who.orgId,
            actor: { type: 'runner', id: who.runnerInstanceId },
            target: { type: 'cloud_sign_in', id: signIn.id },
            outcome: 'success',
            details: { sign_in: signIn.name, cloud: signIn.settings.cloud, workspace_id: who.homeWorkspaceId, ...(body.thread !== null && { thread: body.thread }), subject: claims.sub, audience: audienceSaid(claims.aud), started_by: work.startedBy, people: [...(work.people ?? [])], minutes: signIn.minutes },
            requestId,
          },
          tx,
        )
      }
    },
    { name: 'identity.note' },
  )
  return { items: made.filter(({ signIn }) => !gone.has(signIn.id)).map(({ signIn, token, claims }) => ({ name: signIn.name, settings: signIn.settings, audience: claims.aud, token, expiresAt: claims.exp, seconds: claims.exp - claims.iat - CLOCK_SLACK_SECONDS })) }
}
