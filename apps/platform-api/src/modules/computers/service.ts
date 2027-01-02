/**
 * What people and programs do with the folders of their own computers (CLI-7; packages/platform-client/src/schemas/computers.ts, docs/desktop/share-a-folder.md).
 *
 * - **Only the person's own chats.** Each call of a workspace names the person of the turn and whoever began the chat. Both have to be the owner of the computer, who
 *   works in that workspace now (`whoseSignIn`). The runner says it, and here it is looked at whether it can be.
 * - **Looked at each time:** the operator's switch, the rule of the organisation, that the person is still a member, that the program that shared the computer is still
 *   signed in, and that the share is not over. Nothing of it is remembered from the call before.
 * - **Which folders there are, and what is in them,** is never written down here. It passes through.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { type Computer, COMPUTER_LIMITS, type ComputerList, type ComputerReach, type ComputerRulesResponse, reachHolds, shareEnds, type ShareComputerRequest, type ShareComputerResponse } from '@nexgile/platform-client'
import type { ComputerDo } from '@nexgile/platform-client/computer-line'
import type { ComputerCallNo, RunnerComputerCall, RunnerComputers } from '@nexgile/platform-client/internal'
import type { AuditEventInput, AuditSink } from '../../audit/sink.ts'
import { hasToSignInThere } from '../../authz/authorize.ts'
import { orgHalted } from '../../authz/halted.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { whoseSignIn } from '../person-sources/who.ts'
import { placeFor } from '../runners/access.ts'
import { whoIsIt } from '../tunnels/store.ts'
import {
  type ComputerRow, computersOf, computerWithSecret, countSharing, endComputer, type EndReason, findComputer, isThere, lockPerson, lockRules, readRules, used, writeRules, writeShare,
} from './store.ts'

export const COMPUTERS_FLAG = 'cloud.local_folder'

/** Who asks, and from where: a person, through the desktop app or a token of theirs. */
export interface Sharer {
  userId: string
  actor: AuditEventInput['actor']
  /** The sign-in of the program that asks; null: a page of the browser. */
  program: { grantId: string } | { tokenId: string } | null
  requestId?: string
  ip?: string | null
  userAgent?: string | null
}

export interface ComputersDeps {
  db: Db
  auditSink: AuditSink
  logger: Logger
  now(): number
  enabled(orgId: string): boolean
  /** PLATFORM_SSO_ENFORCEMENT_OFF=1 */
  ssoEnforcementOff?: boolean
}

/** What a computer that is held on to a line may not do any more, and why. */
export type NotAllowed = 'over' | 'rules' | 'left'
const BY_ITSELF = { actor: { type: 'system', id: 'computers.line' } } as const

const hashOf = (secret: string): Buffer => createHash('sha256').update(secret).digest()
const NEEDS: Record<ComputerDo['do'], ComputerReach> = { folders: 'read', list: 'read', read: 'read', search: 'read', write: 'write', run: 'commands' }
/** What a call is to the audit log. */
const KIND = { folders: 'read', list: 'read', read: 'read', search: 'read', write: 'write', run: 'run' } as const satisfies Record<ComputerDo['do'], string>

const json = (row: ComputerRow, reach: ComputerReach, nowMs: number): Computer => ({
  id: row.id, name: row.name, system: row.system, isThere: isThere(row, nowMs), mayWrite: row.mayWrite && reachHolds(reach, 'write'), mayRun: row.mayRun && reachHolds(reach, 'commands'),
  until: row.until.toISOString(), sharedAt: row.sharedAt.toISOString(), usedAt: row.usedAt?.toISOString() ?? null,
})

export class ComputerService {
  /** The line of a share that is over closes, wherever it is (./hub.ts). */
  closeLine: (row: Pick<ComputerRow, 'orgId' | 'id' | 'lineId' | 'lineAddress'>, why: NotAllowed) => void = () => {}
  private readonly readToday = new Set<string>()

  constructor(readonly deps: ComputersDeps) {}

  isOn(orgId: string): boolean {
    return this.deps.enabled(orgId)
  }

  // ---- of a person ----

  async list(tx: OrgTx, userId: string, mayChangeRules: boolean): Promise<ComputerList> {
    const now = this.deps.now()
    const [rows, { reach }] = [await computersOf(tx, userId, new Date(now)), await readRules(tx)]
    return { computers: reach === 'off' ? [] : rows.map((row) => json(row, reach, now)), reach, mayChangeRules }
  }

  async share(orgId: string, by: Sharer, body: ShareComputerRequest): Promise<ShareComputerResponse> {
    const { program } = by
    if (!program) throw new ApiError('forbidden', 'A page of the browser has no folder to give. Do this in the desktop app.', { details: { reason: 'program_needed' } })
    const { db, now, auditSink } = this.deps
    const secret = randomBytes(32).toString('base64url')
    const before: { row: ComputerRow | null } = { row: null }
    const answer = await db.withOrg(orgId, async (tx) => {
      await lockPerson(tx, by.userId)
      const { reach } = await readRules(tx)
      const wanted: ComputerReach = body.mayRun ? 'commands' : body.mayWrite ? 'write' : 'read'
      if (!reachHolds(reach, wanted)) throw new ApiError('forbidden', NOT_ALLOWED[reach], { details: { reason: 'rules', reach } })
      const at = new Date(now())
      const there = await computersOf(tx, by.userId, at)
      const id = Bun.randomUUIDv7()
      const row = await writeShare(tx, {
        id, userId: by.userId, deviceId: body.deviceId, name: body.name, system: body.system, mayWrite: body.mayWrite, mayRun: body.mayRun, secretHash: hashOf(secret),
        grantId: 'grantId' in program ? program.grantId : null, tokenId: 'tokenId' in program ? program.tokenId : null, at, until: shareEnds(at, body.hours),
      })
      before.row = there.find((one) => one.id === row.id) ?? null
      if (!before.row && there.length >= COMPUTER_LIMITS.perPerson) {
        throw new ApiError('limit_reached', `At most ${COMPUTER_LIMITS.perPerson} of your computers let the cloud use a folder at the same time. Stop one first.`, { details: { reason: 'computers', limit: COMPUTER_LIMITS.perPerson } })
      }
      await auditSink.record({
        orgId, actor: by.actor, action: 'computer.shared', target: { type: 'computer', id: row.id }, outcome: 'success',
        details: { system: row.system, writes: row.mayWrite, commands: row.mayRun, until: row.until.toISOString() }, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
      }, tx)
      return { computer: json(row, reach, at.getTime()), secret }
    }, { name: 'computers.share' })
    if (before.row?.lineId) this.closeLine(before.row, 'over')
    return answer
  }

  /** Whose computer it is ends it, on every device. Somebody else's is not there. */
  async stop(orgId: string, by: Sharer, computerId: string): Promise<void> {
    const { db, now } = this.deps
    const ended = await db.withOrg(orgId, async (tx) => {
      const row = await findComputer(tx, computerId)
      if (!row || row.userId !== by.userId) throw new ApiError('not_found')
      return row.endedAt ? null : this.end(tx, row, 'person', { actor: by.actor, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent }, new Date(now()))
    }, { name: 'computers.stop' })
    if (ended?.lineId) this.closeLine(ended, 'over')
  }

  /** The row as it was before, with the line that has to close. */
  async end(tx: OrgTx, row: ComputerRow, reason: EndReason, by: { actor: AuditEventInput['actor']; requestId?: string; ip?: string | null; userAgent?: string | null }, at: Date): Promise<ComputerRow | null> {
    if (!(await endComputer(tx, row.id, reason, at))) return null
    const { actor, ...from } = by
    await this.deps.auditSink.record({ orgId: tx.orgId, actor, action: 'computer.stopped', target: { type: 'computer', id: row.id }, outcome: 'success', details: { reason }, ...from }, tx)
    return row
  }

  // ---- the rules ----

  async rules(tx: OrgTx): Promise<ComputerRulesResponse> {
    const { reach, revision } = await readRules(tx)
    return { rules: { reach }, revision, sharing: await countSharing(tx, new Date(this.deps.now())) }
  }

  async saveRules(tx: OrgTx, by: Sharer, { reach, revision }: { reach: ComputerReach; revision?: number }): Promise<ComputerRulesResponse> {
    await lockRules(tx)
    const before = await readRules(tx)
    if (revision !== undefined && revision !== before.revision) throw new ApiError('conflict', 'Somebody else changed this in the meantime. Look at it again.', { details: { reason: 'changed' } })
    await writeRules(tx, reach, by.userId, new Date(this.deps.now()))
    const answer = await this.rules(tx)
    await this.deps.auditSink.record({
      orgId: tx.orgId, actor: by.actor, action: 'computer.rules_changed', target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { reach, sharing: answer.sharing },
      requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
    }, tx)
    return answer
  }

  // ---- of a computer that opens its line ----

  /** The share that a secret opens, when it may still be used. */
  async withSecret(id: string, secret: string): Promise<{ row: ComputerRow } | { no: NotAllowed }> {
    const row = await this.deps.db.system('computers.line', (tx) => computerWithSecret(tx, id, hashOf(secret)), { name: 'computers.with_secret' })
    if (!row) return { no: 'over' }
    const no = await this.deps.db.withOrg(row.orgId, (tx) => this.endIfNotAllowed(tx, row), { name: 'computers.line_allowed' })
    return no ? { no } : { row }
  }

  /** `notAllowed`, and a share that the rules or the sign-in do not hold any more is ended: whoever may again shares again. */
  async endIfNotAllowed(tx: OrgTx, row: ComputerRow): Promise<NotAllowed | null> {
    const no = await this.notAllowed(tx, row)
    if (no === 'rules' || no === 'left') await this.end(tx, row, no, BY_ITSELF, new Date(this.deps.now()))
    return no
  }

  /** Why a share counts no more; null: it does. */
  async notAllowed(tx: OrgTx, row: ComputerRow): Promise<NotAllowed | null> {
    const at = new Date(this.deps.now())
    if (row.endedAt || row.until <= at) return 'over'
    // suspended, or its own key (CTL-9) does not open its data any more
    if (!this.isOn(row.orgId) || (await readRules(tx)).reach === 'off' || (await orgHalted(tx)) !== null) return 'rules'
    const [member] = await tx.named('computers.member')<{ there: boolean }>`
      select u.disabled_at is null and u.suspended_at is null and u.deleted_at is null as there from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = ${row.userId}`
    if (!member?.there) return 'left'
    return (await this.isSignedIn(tx, row, at)) ? null : 'left'
  }

  /** The program that shared the computer is still signed in for its person, and as the organisation asks for it by now. */
  private async isSignedIn(tx: OrgTx, row: ComputerRow, at: Date): Promise<boolean> {
    const principal = await whoIsIt(this.deps.db, row.orgId, row.userId, row.tokenId ? { token: row.tokenId } : { grant: row.grantId! }, at)
    return principal !== null && !(await hasToSignInThere(tx, principal, { ssoEnforcementOff: this.deps.ssoEnforcementOff }))
  }

  // ---- of a workspace ----

  async forRunner(orgId: string, workspaceId: string, personId: string): Promise<RunnerComputers> {
    if (!this.isOn(orgId)) return { computers: [], reach: 'off' }
    const { db, now } = this.deps
    return db.withOrg(orgId, async (tx) => {
      const { reach } = await readRules(tx)
      if (reach === 'off' || !(await placeFor(tx, workspaceId, personId))) return { computers: [], reach }
      const at = now()
      return {
        reach,
        computers: (await computersOf(tx, personId, new Date(at))).map((row) => {
          const { id, name, system, isThere: there, mayWrite, mayRun, until } = json(row, reach, at)
          return { id, name, system, isThere: there, mayWrite, mayRun, until }
        }),
      }
    }, { name: 'computers.for_runner' })
  }

  /** Whether this call may go to the computer, now. Asked for every one. */
  async mayCall(orgId: string, workspaceId: string, call: RunnerComputerCall): Promise<{ row: ComputerRow; workspace: string } | { no: ComputerCallNo }> {
    if (!this.isOn(orgId)) return { no: 'off' }
    const { db, now } = this.deps
    return db.withOrg(orgId, async (tx) => {
      const at = new Date(now())
      const row = await findComputer(tx, call.computerId)
      // of somebody else it is not even said that it is there
      if (!row || row.userId !== call.personId) return { no: 'none' }
      if (call.chatOwnerId !== call.personId || (await whoseSignIn(tx, workspaceId, { person: call.personId }, at)) !== row.userId) return { no: 'not_yours' }
      if (row.endedAt || row.until <= at) return { no: 'over' }
      const needs = NEEDS[call.what.do]
      if (!reachHolds((await readRules(tx)).reach, needs) || (await this.notAllowed(tx, row))) return { no: 'off' }
      await used(tx, row.id, at)
      const [workspace] = await tx.named('computers.workspace')<{ name: string }>`select name from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
      return { row, workspace: workspace?.name ?? '' }
    }, { name: 'computers.may_call' })
  }

  /** What was asked of a computer, without what: every change and command, and once a day that a chat looks at it. */
  async wasAsked(orgId: string, workspaceId: string, call: RunnerComputerCall, came: 'done' | 'no' | 'not_known'): Promise<void> {
    const what = KIND[call.what.do]
    if (what === 'read') {
      const key = `${new Date(this.deps.now()).toISOString().slice(0, 10)} ${call.computerId} ${call.sessionId}`
      if (this.readToday.has(key)) return
      if (this.readToday.size > 20_000) this.readToday.clear()
      this.readToday.add(key)
    }
    await this.deps.auditSink.record({
      orgId, actor: { type: 'user', id: call.personId }, action: 'computer.used', target: { type: 'computer', id: call.computerId }, outcome: came === 'no' ? 'denied' : 'success',
      details: { workspace_id: workspaceId, session_id: call.sessionId, what, came },
    })
  }
}

const NOT_ALLOWED: Record<ComputerReach, string> = {
  off: 'This organisation does not let the cloud use folders of its people\'s computers. An administrator allows it in the settings.',
  read: 'This organisation lets the cloud only read in folders of its people\'s computers.',
  write: 'This organisation lets the cloud run no commands on its people\'s computers.',
  commands: '',
}
