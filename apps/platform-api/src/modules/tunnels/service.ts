/**
 * Who may reach a workspace with SSH, or one of its ports, from their own computer (CLI-4, docs/cloud/ssh.md): the tickets, and what is asked of everybody who
 * comes with one.
 *
 * - **A ticket** says who asked, with which sign-in, and for what. It is signed and kept nowhere. By itself it opens nothing: `may` asks everything again when a line
 *   is opened with it, and every few seconds as long as the line is open. What somebody left running there goes on without a line: `still` asks the same of them,
 *   each time the workspace's runner wants to know.
 * - **What is asked:** the operator's switch, the rule of the organisation, that the sign-in still holds and its person is there, the organisation's own sign-in, the
 *   networks that it lets people in from, and the same two rights that a terminal needs: to change files and to use the terminal of this workspace.
 * - **One entry of the audit log** for each SSH connection and for each port that somebody forwards, written when the ticket is given.
 */
import { createLocalJWKSet, jwtVerify } from 'jose'
import { z } from 'zod'
import type { Db, OrgTx } from '@nexgile/db'
import { mayUseEditor, type OpenTunnelResponse, publicKeyOf, TUNNEL_LIMITS, TunnelKey, TunnelPort, type TunnelRules, type TunnelRulesResponse, type TunnelTarget, tunnelHost } from '@nexgile/platform-client'
import { type TunnelSignIn, TunnelSignInBy } from '@nexgile/platform-client/internal'
import type { TunnelNo } from '@nexgile/platform-client/tunnel-line'
import { AuthzRefusal, hasToSignInThere } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { AuditEventInput, AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { type CameFrom, comesFrom } from '../address-lists/came-from.ts'
import type { KeyServices } from '../keys/index.ts'
import { placeFor } from '../runners/access.ts'
import { getWorkspace, type WorkspaceRow } from '../runners/store.ts'
import { lockRules, noteVisit, readRules, type SignIn, wantedState, whoIsIt, writeRules } from './store.ts'

export const TUNNELS_FLAG = 'cloud.tunnels'

const TICKET_TYP = 'nexgile-tunnel-ticket+jwt'
const AUDIENCE = 'nexgile-tunnels'

const Ticket = z.object({
  sub: z.uuid(),
  org: z.uuid(),
  ws: z.uuid(),
  by: TunnelSignInBy,
  to: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('ssh'), key: TunnelKey, isOwn: z.boolean() }), z.strictObject({ kind: z.literal('port'), port: TunnelPort })]),
  jti: z.uuid(),
})
export type Ticket = z.infer<typeof Ticket>

/** Whoever asks: a program that somebody signed in, or a token. */
export interface Asker {
  principal: Principal
  userId: string
  /** Null: a page in a browser, which has nothing that could hold a line. */
  by: SignIn | null
  actor: AuditEventInput['actor']
  requestId?: string
  ip?: string | null
  userAgent?: string | null
}

export interface TunnelsDeps {
  config: PlatformConfig
  db: Db
  auditSink: AuditSink
  keys: Pick<KeyServices, 'signing' | 'runnerClock'>
  now(): number
  enabled(orgId: string): boolean
  isOutside(principal: Principal, orgId: string): boolean
}

/** Whoever comes with a ticket and may. `person`: in whose name Git signs in there; null for a service token, which is nobody. */
export interface Allowed {
  holder: string
  person: string | null
  host: string
  name: string
}

export type MayNot = Extract<TunnelNo, 'off' | 'not_allowed' | 'outside' | 'workspace_gone'>

/** A service token never does more than its own role, whatever the person who made it may do. */
export const looksOnly = (principal: Principal): boolean => {
  if (principal.kind !== 'api_token' || principal.tokenKind !== 'service') return false
  const may = { role: principal.serviceRole ?? ('viewer' as const), ...(principal.serviceRights && { rights: principal.serviceRights }) }
  return !(memberAllows(may, 'cowork.files.change') && memberAllows(may, 'cowork.terminal'))
}

export class TunnelService {
  constructor(readonly deps: TunnelsDeps) {}

  isOn(orgId: string): boolean {
    return this.deps.enabled(orgId)
  }

  // ---- tickets ----

  async open(orgId: string, workspaceId: string, by: Asker, to: TunnelTarget): Promise<OpenTunnelResponse> {
    const { db, auditSink, keys, now, config } = this.deps
    const target: Ticket['to'] = to.kind === 'port' ? to : { kind: 'ssh', key: keyFrom(to), isOwn: to.isOwn === true }
    const id = Bun.randomUUIDv7()
    const name = await db.withOrg(orgId, async (tx) => {
      const ws = await this.mayEnter(tx, workspaceId, by)
      if (!by.by) throw new ApiError('forbidden', 'A page of the browser cannot do this. Use the nexgile program in a terminal.', { details: { reason: 'program_needed' } })
      const rules = await readRules(tx)
      if (!rules.isOn) throw new ApiError('forbidden', 'This organisation lets nobody reach its workspaces with SSH. An administrator allows it in the settings.', { details: { reason: 'rules' } })
      if (target.kind === 'ssh' && target.isOwn && !rules.ownKeys) {
        throw new ApiError('forbidden', 'This organisation takes only the keys that the nexgile program makes, and no SSH keys of your own.', { details: { reason: 'own_keys' } })
      }
      await auditSink.record({
        orgId, actor: by.actor, action: 'workspace.tunnel_opened', target: { type: 'workspace', id: workspaceId }, outcome: 'success',
        details: { kind: target.kind, port: target.kind === 'port' ? target.port : null, is_own: target.kind === 'ssh' && target.isOwn, connection_id: id }, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
      }, tx)
      return ws.name
    }, { userId: by.userId, name: 'tunnels.open' })
    const seconds = target.kind === 'ssh' ? TUNNEL_LIMITS.sshSeconds : TUNNEL_LIMITS.portSeconds
    const iat = Math.floor(now() / 1_000)
    const claims: Ticket = { sub: by.userId, org: orgId, ws: workspaceId, by: by.by!, to: target, jti: id }
    const ticket = await keys.signing.sign({ iss: config.publicOrigin, aud: AUDIENCE, ...claims, iat, exp: iat + seconds }, { typ: TICKET_TYP, maxLifetimeSeconds: seconds })
    return { ticket, seconds, workspace: { id: workspaceId, name } }
  }

  /** The workspace, when they may work in it as in its terminal. Somebody who does not see it does not hear that it is there. */
  private async mayEnter(tx: OrgTx, workspaceId: string, { principal, userId }: Asker): Promise<WorkspaceRow> {
    const ws = await getWorkspace(tx, workspaceId)
    if (!ws || ws.state === 'deleted') throw new ApiError('not_found')
    const place = await placeFor(tx, workspaceId, userId)
    if (mayUseEditor(place) && !looksOnly(principal)) {
      // It comes and goes with the work of its thread, and is counted there. What people want is in the workspace, too
      if (ws.threadOf) throw new ApiError('conflict', 'This is the machine of a thread. It is not reached with SSH, and its ports are not: its workspace is.', { details: { reason: 'thread_machine' } })
      return ws
    }
    const target = { workspace_id: workspaceId }
    if (place === null) throw new AuthzRefusal('workspace.connect', 'resource', 'forbidden', { target, message: 'You were not added to this workspace.' })
    throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: 'Only somebody who may change files and use the terminal in this workspace can reach it from their own computer.' })
  }

  /** What a ticket says; null: it is none of ours, or its time is over. */
  async read(ticket: string): Promise<Ticket | null> {
    const { config, keys, now } = this.deps
    try {
      const { payload } = await jwtVerify(ticket, createLocalJWKSet(await keys.signing.jwks()), {
        issuer: config.publicOrigin, audience: AUDIENCE, typ: TICKET_TYP, algorithms: ['EdDSA'], requiredClaims: ['exp', 'iat', 'jti'], currentDate: new Date(now()), clockTolerance: 5,
      })
      const said = Ticket.safeParse(payload)
      return said.success ? said.data : null
    } catch {
      return null
    }
  }

  wanted(orgId: string, workspaceId: string): ReturnType<typeof wantedState> {
    return wantedState(this.deps.db, orgId, workspaceId)
  }

  /** Whether whoever comes with this ticket may be there now. */
  may({ sub: user, org, ws, by, to }: Pick<Ticket, 'sub' | 'org' | 'ws' | 'by' | 'to'>, from: CameFrom): Promise<Allowed | { no: MayNot }> {
    return this.holds(org, ws, { user, by, isOwn: to.kind === 'ssh' && to.isOwn }, (principal) => this.deps.isOutside(comesFrom(principal, from), org))
  }

  /** Whether those who came with these may still be there, while only what they left running is. From where they came is not asked: nobody is connected. */
  async still(orgId: string, workspaceId: string, signIns: TunnelSignIn[]): Promise<boolean[]> {
    const may: boolean[] = []
    for (const signIn of signIns) may.push(!('no' in await this.holds(orgId, workspaceId, signIn)))
    return may
  }

  private async holds(orgId: string, workspaceId: string, { user: userId, by, isOwn }: TunnelSignIn, isOutside?: (principal: Principal) => boolean): Promise<Allowed | { no: MayNot }> {
    const { config, db, now } = this.deps
    if (!this.isOn(orgId)) return { no: 'off' }
    const principal = await whoIsIt(db, orgId, userId, by, new Date(now()))
    if (!principal) return { no: 'not_allowed' }
    if (isOutside?.(principal)) return { no: 'outside' }
    return db.withOrg(orgId, async (tx) => {
      const rules = await readRules(tx)
      if (!rules.isOn || (isOwn && !rules.ownKeys)) return { no: 'off' as const }
      const [org] = await tx.named('tunnels.org')<{ isSuspended: boolean }>`select suspended_at is not null as "isSuspended" from organizations where id = ${tx.orgId}`
      if (!org || org.isSuspended || (await hasToSignInThere(tx, principal, { ssoEnforcementOff: config.sso.enforcementOff }))) return { no: 'not_allowed' as const }
      const place = await placeFor(tx, workspaceId, userId)
      if (!mayUseEditor(place) || looksOnly(principal)) {
        const ws = await getWorkspace(tx, workspaceId)
        return { no: !ws || ws.state === 'deleted' || ws.state === 'deleting' ? 'workspace_gone' as const : 'not_allowed' as const }
      }
      const ws = (await getWorkspace(tx, workspaceId))!
      if (ws.threadOf) return { no: 'not_allowed' as const }
      const isService = principal.kind === 'api_token' && principal.tokenKind === 'service'
      return { holder: isService ? principal.tokenId : userId, person: isService ? null : userId, host: tunnelHost(ws.name), name: ws.name }
    }, { name: 'tunnels.may' })
  }

  /** They come in now, or are still there. */
  async visits({ org, ws }: Pick<Ticket, 'org' | 'ws'>, person: string): Promise<void> {
    await this.deps.db.withOrg(org, (tx) => noteVisit(tx, ws, person, new Date(this.deps.now())), { name: 'tunnels.visit' })
  }

  // ---- the rule ----

  async rules(tx: OrgTx): Promise<TunnelRulesResponse> {
    const { revision, ...rules } = await readRules(tx)
    return { rules, revision }
  }

  async saveRules(tx: OrgTx, by: Pick<Asker, 'actor' | 'userId' | 'requestId' | 'ip' | 'userAgent'>, { revision, ...rules }: TunnelRules & { revision?: number }): Promise<TunnelRulesResponse> {
    await lockRules(tx)
    const before = await readRules(tx)
    if (revision !== undefined && revision !== before.revision) throw new ApiError('conflict', 'Somebody else changed this in the meantime. Look at it again.', { details: { reason: 'changed' } })
    await writeRules(tx, rules, by.userId, new Date(this.deps.now()))
    await this.deps.auditSink.record({
      orgId: tx.orgId, actor: by.actor, action: 'workspace.tunnel_rules_changed', target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { is_on: rules.isOn, takes_own: rules.ownKeys },
      requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
    }, tx)
    return this.rules(tx)
  }
}

/** The key without its comment. A key of the program is always of the same kind, so another one has to be called what it is: a key of the person's own. */
function keyFrom({ key, isOwn }: Extract<TunnelTarget, { kind: 'ssh' }>): string {
  const read = publicKeyOf(key)
  if (!read) throw new ApiError('validation_failed', 'to.key: this is no public SSH key that can be used here. Use one of Ed25519, ECDSA or RSA with 2048 bits or more.', { details: { reason: 'key' } })
  if (!isOwn && read.type !== 'ssh-ed25519') throw new ApiError('validation_failed', 'to.key: a key that the program made is an Ed25519 key.', { details: { reason: 'key' } })
  return read.line
}
