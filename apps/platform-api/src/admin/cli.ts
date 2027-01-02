/**
 * Operator commands (OPS-16 step 6; OPS-13 adds its own commands here). Run with `bun run admin <args>` from the
 * repository root (which runs `bun src/admin/cli.ts` in apps/platform-api, so the root bunfig.toml preload never
 * loads) or from apps/platform-api. Locally, when DATABASE_URL is unset, it reads OPS-01's `infra/.env.local`; in
 * staging and production it runs as a one-off task of the platform-api image with the service's environment and
 * the OPS-02 operator role.
 *
 *   bun run admin flags list
 *   bun run admin flags set <key> [--enabled true|false] [--percent <0-100>|none] [--allow-org <slug>] [--deny-org <slug>]
 *       [--remove-allow-org <slug>] [--remove-deny-org <slug>] [--environments <env,…>|all] --reason "<text>" --operator <email>
 *   bun run admin flags kill <key> --reason "<text>" --operator <email>
 *   bun run admin flags history [<key>] [--limit <n>]
 *   bun run admin beta add --email <email> | --domain <domain> | --org <slug> --note "<text>" --operator <email>
 *   bun run admin beta remove --id <entry id> --operator <email>
 *   bun run admin beta list
 *   bun run admin beta waitlist [--pending]
 *   bun run admin beta invite --waitlist <id> --operator <email>
 *   bun run admin suspend --org <slug> | --workspace <id> | --user <email> --reason "<text>" --operator <email>
 *   bun run admin unsuspend --org <slug> | --workspace <id> | --user <email> --reason "<text>" --operator <email>
 *   bun run admin abuse list [--org <slug>] [--since <24h|90m|7d|ISO time>] [--limit <n>]
 *   bun run admin delete --user <email> --reason "<ticket>" --operator <email>
 *   bun run admin restore --user <email> --reason "<ticket>" --operator <email>
 *   bun run admin feedback-find --email <address> [--erase --reason "<ticket>" --operator <email>]
 *   bun run admin private-area list --org <slug> --user <email>
 *   bun run admin private-area hand-over --org <slug> --project <key> --from <email> --to <email> --reason "<ticket>" --operator <email>
 *   bun run admin oauth revoke-client --client <client id> [--disable] --reason "<text>" --operator <email>
 *   bun run admin oauth enable-client --client <client id> --reason "<text>" --operator <email>
 *   bun run admin knowledge reconvert --org <slug> | --all [--yes]
 *   bun run admin studio test-runtime [--org <slug>] | --runtime <id> | --off --reason "<text>" --operator <email>
 *   bun run admin studio parts [--org <slug>] [--part <part>]
 *   bun run admin studio open|close <part>|all --org <slug> | --environment <env> | --everybody --reason "<text>" --operator <email>
 *   bun run admin installation first-owner --name "<organisation>" --slug <slug> --email <address> --operator <email>
 *   bun run admin installation addresses <list>|- [--sure] --operator <email>
 *   bun run admin subprocessors list
 *   bun run admin subprocessors notify --provider "<name>" --purpose "<what it does>" --starts <YYYY-MM-DD> --operator <email> [--send]
 *
 * Every `flags` change needs `--reason` and `--operator` (refused without, before anything is read), and writes its
 * `feature_flag_changes` row and the `admin.flag_changed` audit event; every `beta` change writes
 * `admin.beta_allowlist_changed`. Each change also prints one `flags.changed` or `beta.changed` log line (to stderr,
 * JSON) with the key or entry, the reason and the change id; the operator is in the change row and the audit event
 * (log lines carry no email address, OPS-04). `suspend` and `unsuspend` (OPS-13, suspension.ts) need `--reason` and
 * `--operator` too, write `admin.suspended` / `admin.unsuspended` and log the same name; asking for the state the target
 * is already in prints "already suspended" or "not suspended", writes nothing and exits 0. `abuse list` (OPS-13,
 * abuse.ts) prints the abuse detector's signals and writes nothing. `delete` (OPS-07, delete.ts) asks for a person's
 * account to be deleted as `DELETE /api/v1/me` does (support's side of docs/runbooks/privacy-requests.md); it needs
 * `--reason` (the ticket) and `--operator`, writes `privacy.deletion_requested` with both, refuses a sole owner of an
 * organisation with other members (listing them, exit 1), and for a person already deleted prints the open request
 * and changes nothing. `restore` (OPS-07, restore.ts) brings a deleted account back within the 7 days, with the same
 * options; it writes `privacy.deletion_cancelled` and is refused (exit 1) once the data is being deleted or another
 * account uses the address. `feedback-find` (SAG-05, feedback/privacy.ts) prints the ids of the feedback items whose outsider
 * submitter gave that email address (any case), one `<organisation id> <item id>` line each, and writes nothing; with
 * `--erase` (and `--reason`, the ticket, and `--operator`) it removes the name and email from them and writes
 * `feedback.submitter_erased` in each organisation. `private-area` (KNW-3, specs/private-areas/hand-over.ts, docs/runbooks/privacy-requests.md) lists
 * what a person keeps for themselves (the project, the number of files and the dates, never a name), and gives the area of somebody who left the
 * project to a colleague, as a private project; it writes `specs.private_area.handed_over`. `oauth revoke-client` (HND-06, docs/runbooks/oauth.md) revokes every live grant of an OAuth
 * client and its tokens, and with `--disable` turns the client off (not Nexgile's own client); `oauth enable-client`
 * turns it back on. Both need `--reason` and `--operator` and write `oauth.client_changed` (and `oauth.grant_revoked`
 * per grant). `knowledge reconvert` (DRD-1, knowledge/reconvert.ts, docs/runbooks/specs-knowledge.md) prints how many
 * knowledge files an older converter read, then queues the job that reads them again in the organisation; with `--all`
 * it only counts, until `--yes` is there too. `studio test-runtime` (STU-10, studio/runtimes/ours.ts, docs/agents/try-a-draft.md) prints which
 * Runtime of ours every organisation may try its drafts in, and with `--org` the ids of the Runtimes there; with `--runtime` it is this one, which has to be paired and have areas for tests only,
 * and with `--off` none. Both write `admin.studio_test_runtime_changed`. `studio parts` (RDY-1, studio/parts/operators.ts, docs/runbooks/kill-switches.md)
 * lists the new parts of Studio: for how many organisations each is open, how many use it and how many ask for it; with `--org` or `--part` who has it, who
 * turned it and why. `studio open` opens one, or `all`, for an organisation, an environment or everybody, whose Owners and Admins turn it on then, and tells
 * those who had asked; `studio close` takes that back. They change the rules of `studio.gaps.<part>`, with the same rows as `flags set`. `installation first-owner` (CTL-10, modules/installation/first-owner.ts, docs/cloud/single-customer.md) prints the link with which the first
 * owner of an installation for one customer makes its organisation: one link, for one address, for one use and 7 days; another run replaces it,
 * and once there is an organisation it says so and changes nothing. It writes `installation.first_owner_link_made`.
 * `installation addresses` (#2215, modules/installation/new-addresses.ts) takes a list of the email addresses of before and of now, from a file or with `-` from
 * the standard input, when everybody in the company of such an installation gets another one. Without `--sure` it says what would become of each line; with it, it changes them
 * and writes `installation.addresses_changed`. `subprocessors notify` (OPS-14, legal/subprocessor-list.ts, docs/legal/publishing.md) tells the
 * confirmed addresses of the subprocessor-change list that a new provider starts processing customer data on
 * `--starts`, which must be at least 30 days away; without `--send` it only says how many addresses would be told. It
 * writes `legal.subprocessor_notice_sent`, and the same provider and date are never sent twice. `subprocessors list`
 * prints the list's counts and the notices sent, never an address. Exit code 0 when done, 1 when the change or the
 * database refused it (or the target does not exist), 2 for usage.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Db } from '@nexgile/db'
import { isFlagKey, STUDIO_GAPS_GROUPS, type FlagKey, type StudioGapsGroup } from '@nexgile/platform-client'
import { createAuditSink } from '../audit/sink.ts'
import { dbAuthorizer } from '../authz/authorize.ts'
import {
  addAllowlistEntry,
  BetaChangeError,
  inviteFromWaitlist,
  listAllowlist,
  listWaitlist,
  orgIdForSlug,
  removeAllowlistEntry,
  type AllowlistKind,
} from '../beta/allowlist.ts'
import { ConfigError, KNOWN_PLATFORM_VARIABLES, loadConfig, type PlatformConfig } from '../config.ts'
import { connectDatabase } from '../database.ts'
import { evaluate, FLAG_ENVIRONMENTS, type FlagEnvironment, type FlagRules } from '../flags/flags.ts'
import { FLAGS, flagDefinition, type FlagDefinition } from '../flags/registry.ts'
import { changeFlag, FlagChangeError, flagHistory, listStoredFlags } from '../flags/store.ts'
import { createNotifier } from '../notifications/notify.ts'
import { createLogger, type Logger } from '../observability/logger.ts'
import { ABUSE_LIST_DEFAULT_LIMIT, ABUSE_LIST_MAX_LIMIT, AbuseListOrgNotFound, formatAbuseSignals, listAbuseSignals, parseSince, type AbuseSince } from './abuse.ts'
import { adminDeleteUser, DeleteTargetNotFound } from './delete.ts'
import { adminRestoreUser } from './restore.ts'
import { eraseFeedbackSubmitter, findFeedbackByEmail } from '../feedback/privacy.ts'
import { setSuspension, SUSPENSION_REASON_MAX, SuspensionTargetNotFound, type SuspensionTarget } from './suspension.ts'
import { BREACH_DATA_KINDS, BreachNoticeOrgNotFound, INCIDENT_REFERENCE, sendBreachNotice, type BreachDataKind } from '../privacy/breach-notice.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from '../knowledge/reading-report.ts'
import { planReconvert, RECONVERT_BATCH, ReconvertOrgNotFound, startReconvert } from '../knowledge/reconvert.ts'
import { changeClient } from '../modules/oauth/grants.ts'
import { changeReach, describeParts, describeWho, isPart, tellThoseWhoAsked, whoHasWhat, type PartReach } from '../studio/parts/operators.ts'
import { markedRuntimes, setTestRuntime, TestRuntimeError } from '../studio/runtimes/ours.ts'
import { FirstOwnerError, makeFirstOwnerLink } from '../modules/installation/first-owner.ts'
import { giveNewAddresses, NewAddressesError } from '../modules/installation/new-addresses.ts'
import { HandOverRefused, handOverPrivateArea, listPrivateAreas } from '../specs/private-areas/hand-over.ts'
import { checkStartDate, describeList, sendNotice, SubprocessorNoticeError } from '../legal/subprocessor-list.ts'

/** Longest `--reason` of the oauth commands (it is kept in the audit row's details). */
export const OAUTH_ADMIN_REASON_MAX = 200

export const ADMIN_USAGE = `Usage: bun run admin <command>
  flags list
  flags set <key> [--enabled true|false] [--percent <0-100>|none] [--allow-org <slug>] [--deny-org <slug>]
      [--remove-allow-org <slug>] [--remove-deny-org <slug>] [--environments <env,...>|all] --reason "<text>" --operator <email>
  flags kill <key> --reason "<text>" --operator <email>
  flags history [<key>] [--limit <n>]
  beta add --email <email> | --domain <domain> | --org <slug> --note "<text>" --operator <email>
  beta remove --id <entry id> --operator <email>
  beta list
  beta waitlist [--pending]
  beta invite --waitlist <id> --operator <email>
  suspend --org <slug> | --workspace <id> | --user <email> --reason "<text>" --operator <email>
  unsuspend --org <slug> | --workspace <id> | --user <email> --reason "<text>" --operator <email>
  abuse list [--org <slug>] [--since <24h|90m|7d|ISO time>] [--limit <n>]
  delete --user <email> --reason "<ticket>" --operator <email>
  restore --user <email> --reason "<ticket>" --operator <email>
  feedback-find --email <address> [--erase --reason "<ticket>" --operator <email>]
  private-area list --org <slug> --user <email>
  private-area hand-over --org <slug> --project <key> --from <email> --to <email> --reason "<ticket>" --operator <email>
  breach-notice --org <id> [--org <id>...] --incident <reference> --detected <ISO time> --data <personal,customer-content,credential>
      --operator <email> [--send]
  oauth revoke-client --client <client id> [--disable] --reason "<text>" --operator <email>
  oauth enable-client --client <client id> --reason "<text>" --operator <email>
  knowledge reconvert --org <slug> | --all [--yes]
  studio test-runtime [--org <slug>] | --runtime <id> | --off --reason "<text>" --operator <email>
  studio parts [--org <slug>] [--part <part>]
  studio open|close <part>|all --org <slug> | --environment <env> | --everybody --reason "<text>" --operator <email>
  installation first-owner --name "<organisation>" --slug <slug> --email <address> --operator <email>
  installation addresses <list>|- [--sure] --operator <email>
  subprocessors list
  subprocessors notify --provider "<name>" --purpose "<what it does>" --starts <YYYY-MM-DD> --operator <email> [--send]`

export class AdminUsageError extends Error {
  override readonly name = 'AdminUsageError'
}

export interface FlagSetChanges {
  enabled?: boolean
  /** null removes the percentage. */
  percent?: number | null
  allowOrgs: string[]
  denyOrgs: string[]
  removeAllowOrgs: string[]
  removeDenyOrgs: string[]
  /** null removes the environment filter. */
  environments?: FlagEnvironment[] | null
}

export type AdminCommand =
  | { kind: 'flags.list' }
  | { kind: 'flags.set'; key: FlagKey; changes: FlagSetChanges; reason: string; operator: string }
  | { kind: 'flags.kill'; key: FlagKey; reason: string; operator: string }
  | { kind: 'flags.history'; key: FlagKey | null; limit: number }
  | { kind: 'beta.add'; entry: { kind: AllowlistKind; value: string }; note: string; operator: string }
  | { kind: 'beta.remove'; id: string; operator: string }
  | { kind: 'beta.list' }
  | { kind: 'beta.waitlist'; pending: boolean }
  | { kind: 'beta.invite'; waitlistId: string; operator: string }
  | { kind: 'suspend' | 'unsuspend'; target: SuspensionTarget; reason: string; operator: string }
  | { kind: 'abuse.list'; org: string | null; since: AbuseSince; limit: number }
  | { kind: 'delete'; email: string; reason: string; operator: string }
  | { kind: 'restore'; email: string; reason: string; operator: string }
  | { kind: 'feedback-find'; email: string; erase: { reason: string; operator: string } | null }
  | { kind: 'private-area.list'; org: string; user: string }
  | { kind: 'private-area.hand-over'; org: string; project: string; from: string; to: string; reason: string; operator: string }
  | { kind: 'breach-notice'; orgIds: string[]; incident: string; detectedAt: Date; data: BreachDataKind[]; operator: string; send: boolean }
  | { kind: 'oauth.revoke-client'; clientId: string; disable: boolean; reason: string; operator: string }
  | { kind: 'oauth.enable-client'; clientId: string; reason: string; operator: string }
  | { kind: 'knowledge.reconvert'; org: string | null; yes: boolean }
  | { kind: 'studio.parts'; org: string | null; part: StudioGapsGroup | null }
  /** `reach` null: the organisations of `orgs`. */
  | { kind: 'studio.open'; isOpen: boolean; parts: readonly StudioGapsGroup[]; orgs: string[]; reach: PartReach | null; reason: string; operator: string }
  | { kind: 'studio.test-runtime'; org: string | null; change: { runtimeId: string | null; reason: string; operator: string } | null }
  | { kind: 'installation.first-owner'; name: string; slug: string; email: string; operator: string }
  | { kind: 'installation.addresses'; list: string; isSure: boolean; operator: string }
  | { kind: 'subprocessors.list' }
  | { kind: 'subprocessors.notify'; provider: string; purpose: string; startsOn: string; operator: string; send: boolean }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}$/

/** Options of the command line: `--name value` pairs (repeatable ones collect), and the positional arguments. */
function readOptions(args: readonly string[], allowed: Record<string, 'one' | 'many' | 'flag'>): { positional: string[]; one: Map<string, string>; many: Map<string, string[]>; flags: Set<string> } {
  const positional: string[] = []
  const one = new Map<string, string>()
  const many = new Map<string, string[]>()
  const flags = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string
    if (!a.startsWith('--')) {
      positional.push(a)
      continue
    }
    const name = a.slice(2)
    const kind = allowed[name]
    if (!kind) throw new AdminUsageError(`unknown option "${a.slice(0, 40)}"`)
    if (kind === 'flag') {
      flags.add(name)
      continue
    }
    const value = args[i + 1]
    if (value === undefined || value.startsWith('--')) throw new AdminUsageError(`${a} needs a value`)
    i++
    if (kind === 'many') many.set(name, [...(many.get(name) ?? []), value])
    else {
      if (one.has(name)) throw new AdminUsageError(`${a} is given twice`)
      one.set(name, value)
    }
  }
  return { positional, one, many, flags }
}

function requireOperator(one: Map<string, string>): string {
  const operator = one.get('operator')?.trim()
  if (!operator) throw new AdminUsageError('a change needs --operator <email>')
  if (!EMAIL.test(operator) || operator.length > 254) throw new AdminUsageError('--operator must be an email address')
  return operator
}

function requireReason(one: Map<string, string>, what = 'a flag change', max = 1000): string {
  const reason = one.get('reason')?.trim()
  if (!reason) throw new AdminUsageError(`${what} needs --reason "<text>"`)
  if (reason.length > max) throw new AdminUsageError(`--reason is longer than ${max} characters`)
  return reason
}

/** `suspend` / `unsuspend`: exactly one of --org, --workspace and --user, with --reason and --operator. */
function parseSuspension(kind: 'suspend' | 'unsuspend', args: readonly string[]): AdminCommand {
  const o = readOptions(args, { org: 'one', workspace: 'one', user: 'one', reason: 'one', operator: 'one' })
  if (o.positional.length > 0) throw new AdminUsageError(`${kind} takes options only`)
  const given = (['org', 'workspace', 'user'] as const).filter((k) => o.one.has(k))
  if (given.length !== 1) throw new AdminUsageError(`${kind} needs exactly one of --org, --workspace and --user`)
  const value = (o.one.get(given[0] as string) as string).trim()
  let target: SuspensionTarget
  if (given[0] === 'org') {
    if (!value) throw new AdminUsageError('--org needs an organisation slug')
    target = { kind: 'org', slug: value }
  } else if (given[0] === 'workspace') {
    if (!UUID.test(value)) throw new AdminUsageError('--workspace needs a workspace id')
    target = { kind: 'workspace', id: value }
  } else {
    if (!EMAIL.test(value) || value.length > 320) throw new AdminUsageError('--user needs an email address')
    target = { kind: 'user', email: value }
  }
  return { kind, target, reason: requireReason(o.one, kind === 'suspend' ? 'a suspension' : 'lifting a suspension', SUSPENSION_REASON_MAX), operator: requireOperator(o.one) }
}

/** `installation first-owner` (CTL-10) and `installation addresses` (#2215): what the values may be, and what stands in the list, is checked when it runs. */
function parseInstallation(command: string | undefined, args: readonly string[]): AdminCommand {
  if (command === 'addresses') {
    const o = readOptions(args, { sure: 'flag', operator: 'one' })
    const [list, ...more] = o.positional
    if (!list || more.length > 0) throw new AdminUsageError('installation addresses needs one list: the name of a file, or - for the standard input')
    return { kind: 'installation.addresses', list, isSure: o.flags.has('sure'), operator: requireOperator(o.one) }
  }
  if (command !== 'first-owner') throw new AdminUsageError(command ? `unknown installation command "${command.slice(0, 40)}"` : 'name an installation command (first-owner or addresses)')
  const o = readOptions(args, { name: 'one', slug: 'one', email: 'one', operator: 'one' })
  if (o.positional.length > 0) throw new AdminUsageError('installation first-owner takes options only')
  const need = (name: string, what: string): string => {
    const value = o.one.get(name)?.trim()
    if (!value) throw new AdminUsageError(`installation first-owner needs --${name} ${what}`)
    return value
  }
  return { kind: 'installation.first-owner', name: need('name', '"<name of the organisation>"'), slug: need('slug', '<its short name in addresses>'), email: need('email', '<address of the first owner>'), operator: requireOperator(o.one) }
}

/** `subprocessors list` and `subprocessors notify` (OPS-14): the start date's 30 days are checked when it runs. */
function parseSubprocessors(command: string | undefined, args: readonly string[]): AdminCommand {
  if (command === 'list') {
    if (readOptions(args, {}).positional.length > 0) throw new AdminUsageError('subprocessors list takes no arguments')
    return { kind: 'subprocessors.list' }
  }
  if (command !== 'notify') throw new AdminUsageError('subprocessors needs list or notify')
  const o = readOptions(args, { provider: 'one', purpose: 'one', starts: 'one', operator: 'one', send: 'flag' })
  if (o.positional.length > 0) throw new AdminUsageError('subprocessors notify takes options only')
  const provider = o.one.get('provider')?.trim() ?? ''
  if (!provider || provider.length > 200) throw new AdminUsageError('subprocessors notify needs --provider "<name>" of at most 200 characters')
  const purpose = o.one.get('purpose')?.trim() ?? ''
  if (!purpose || purpose.length > 500) throw new AdminUsageError('subprocessors notify needs --purpose "<what it does>" of at most 500 characters')
  const startsOn = o.one.get('starts')?.trim() ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) throw new AdminUsageError('subprocessors notify needs --starts <YYYY-MM-DD>, the day it starts processing customer data')
  return { kind: 'subprocessors.notify', provider, purpose, startsOn, operator: requireOperator(o.one), send: o.flags.has('send') }
}

/** `knowledge reconvert` (DRD-1): one organisation, or all of them with `--yes`. */
function parseKnowledge(command: string | undefined, args: readonly string[]): AdminCommand {
  if (command !== 'reconvert') throw new AdminUsageError(command ? `unknown knowledge command "${command.slice(0, 40)}"` : 'name a knowledge command (reconvert)')
  const o = readOptions(args, { org: 'one', all: 'flag', yes: 'flag' })
  if (o.positional.length > 0) throw new AdminUsageError('knowledge reconvert takes options only')
  const org = o.one.get('org')?.trim()
  if ((org !== undefined) === o.flags.has('all')) throw new AdminUsageError('knowledge reconvert needs exactly one of --org <slug> and --all')
  if (org !== undefined && !org) throw new AdminUsageError('--org needs an organisation slug')
  return { kind: 'knowledge.reconvert', org: org ?? null, yes: o.flags.has('yes') }
}

/** `private-area list` and `private-area hand-over` (KNW-3). */
function parsePrivateArea(command: string | undefined, args: readonly string[]): AdminCommand {
  if (command !== 'list' && command !== 'hand-over') throw new AdminUsageError(command ? `unknown private-area command "${command.slice(0, 40)}"` : 'name a private-area command (list, hand-over)')
  const o = readOptions(args, command === 'list' ? { org: 'one', user: 'one' } : { org: 'one', project: 'one', from: 'one', to: 'one', reason: 'one', operator: 'one' })
  if (o.positional.length > 0) throw new AdminUsageError(`private-area ${command} takes options only`)
  const need = (name: string, what: string): string => {
    const value = o.one.get(name)?.trim()
    if (!value) throw new AdminUsageError(`private-area ${command} needs --${name} <${what}>`)
    if (what === 'email' && (!EMAIL.test(value) || value.length > 320)) throw new AdminUsageError(`--${name} needs an email address`)
    return value
  }
  const org = need('org', 'slug')
  if (command === 'list') return { kind: 'private-area.list', org, user: need('user', 'email') }
  return { kind: 'private-area.hand-over', org, project: need('project', 'key'), from: need('from', 'email'), to: need('to', 'email'), reason: requireReason(o.one, 'a hand-over', 200), operator: requireOperator(o.one) }
}

/** `breach-notice` (OPS-07, docs/runbooks/data-breach.md step 4): organisations by id, the incident, its time and data. */
function parseBreachNotice(args: readonly string[]): AdminCommand {
  const o = readOptions(args, { org: 'many', incident: 'one', detected: 'one', data: 'one', operator: 'one', send: 'flag' })
  if (o.positional.length > 0) throw new AdminUsageError('breach-notice takes options only')
  const orgIds = (o.many.get('org') ?? []).map((v) => v.trim())
  if (orgIds.length === 0) throw new AdminUsageError('breach-notice needs --org <organisation id> (repeat it for each organisation)')
  for (const id of orgIds) if (!UUID.test(id)) throw new AdminUsageError('--org needs an organisation id (the incident timeline names organisations by id)')
  const incident = o.one.get('incident')?.trim() ?? ''
  if (!INCIDENT_REFERENCE.test(incident)) throw new AdminUsageError('--incident needs the incident\'s reference: letters, digits, ".", "_" and "-", at most 64')
  const detectedText = o.one.get('detected')?.trim() ?? ''
  const detectedAt = new Date(detectedText)
  if (!/^\d{4}-\d{2}-\d{2}T/.test(detectedText) || Number.isNaN(detectedAt.getTime())) throw new AdminUsageError('--detected needs the time the incident was found, as an ISO time such as 2026-12-01T08:15:00Z')
  const data = [...new Set((o.one.get('data') ?? '').split(',').map((v) => v.trim()).filter(Boolean))]
  if (data.length === 0 || data.some((d) => !(BREACH_DATA_KINDS as readonly string[]).includes(d))) throw new AdminUsageError(`--data needs one or more of ${BREACH_DATA_KINDS.join(', ')}, separated by commas`)
  return { kind: 'breach-notice', orgIds, incident, detectedAt, data: data as BreachDataKind[], operator: requireOperator(o.one), send: o.flags.has('send') }
}

function requireKey(value: string | undefined): FlagKey {
  if (!value) throw new AdminUsageError('name a flag key')
  if (!isFlagKey(value) || !flagDefinition(value)) throw new AdminUsageError(`unknown flag "${value.slice(0, 100)}" (bun run admin flags list shows them)`)
  return value
}

/** Parse the command line; throws `AdminUsageError` with what is wrong. */
export function parseAdminArgs(argv: readonly string[]): AdminCommand {
  const [area, command, ...rest] = argv
  if (area === 'suspend' || area === 'unsuspend') return parseSuspension(area, argv.slice(1))
  if (area === 'breach-notice') return parseBreachNotice(argv.slice(1))
  if (area === 'subprocessors') return parseSubprocessors(command, rest)
  if (area === 'installation') return parseInstallation(command, rest)
  if (area === 'knowledge') return parseKnowledge(command, rest)
  if (area === 'feedback-find') {
    const o = readOptions(argv.slice(1), { email: 'one', erase: 'flag', reason: 'one', operator: 'one' })
    if (o.positional.length > 0) throw new AdminUsageError('feedback-find takes options only')
    const email = o.one.get('email')?.trim() ?? ''
    if (!email) throw new AdminUsageError('feedback-find needs --email <address>')
    if (!EMAIL.test(email) || email.length > 254) throw new AdminUsageError('--email needs an email address')
    if (!o.flags.has('erase')) {
      if (o.one.has('reason') || o.one.has('operator')) throw new AdminUsageError('--reason and --operator go with --erase')
      return { kind: 'feedback-find', email, erase: null }
    }
    return { kind: 'feedback-find', email, erase: { reason: requireReason(o.one, 'erasing a submitter', 200), operator: requireOperator(o.one) } }
  }
  if (area === 'private-area') return parsePrivateArea(command, rest)
  if (area === 'delete' || area === 'restore') {
    const o = readOptions(argv.slice(1), { user: 'one', reason: 'one', operator: 'one' })
    if (o.positional.length > 0) throw new AdminUsageError(`${area} takes options only`)
    const email = o.one.get('user')?.trim() ?? ''
    if (!email) throw new AdminUsageError(`${area} needs --user <email>`)
    if (!EMAIL.test(email) || email.length > 320) throw new AdminUsageError('--user needs an email address')
    return { kind: area, email, reason: requireReason(o.one, area === 'delete' ? 'a deletion' : 'a restore', 200), operator: requireOperator(o.one) }
  }
  if (area === 'flags') {
    switch (command) {
      case 'list': {
        const o = readOptions(rest, {})
        if (o.positional.length > 0) throw new AdminUsageError('flags list takes no arguments')
        return { kind: 'flags.list' }
      }
      case 'set': {
        const o = readOptions(rest, {
          enabled: 'one',
          percent: 'one',
          environments: 'one',
          'allow-org': 'many',
          'deny-org': 'many',
          'remove-allow-org': 'many',
          'remove-deny-org': 'many',
          reason: 'one',
          operator: 'one',
        })
        if (o.positional.length !== 1) throw new AdminUsageError('flags set needs exactly one flag key')
        const key = requireKey(o.positional[0])
        const changes: FlagSetChanges = {
          allowOrgs: o.many.get('allow-org') ?? [],
          denyOrgs: o.many.get('deny-org') ?? [],
          removeAllowOrgs: o.many.get('remove-allow-org') ?? [],
          removeDenyOrgs: o.many.get('remove-deny-org') ?? [],
        }
        const enabled = o.one.get('enabled')
        if (enabled !== undefined) {
          if (enabled !== 'true' && enabled !== 'false') throw new AdminUsageError('--enabled is true or false')
          changes.enabled = enabled === 'true'
        }
        const percent = o.one.get('percent')
        if (percent !== undefined) {
          if (percent === 'none') changes.percent = null
          else if (/^\d{1,3}$/.test(percent) && Number(percent) <= 100) changes.percent = Number(percent)
          else throw new AdminUsageError('--percent is a whole number from 0 to 100, or none')
        }
        const environments = o.one.get('environments')
        if (environments !== undefined) {
          if (environments === 'all') changes.environments = null
          else {
            const list = [...new Set(environments.split(',').map((e) => e.trim()))]
            for (const e of list) if (!(FLAG_ENVIRONMENTS as readonly string[]).includes(e)) throw new AdminUsageError(`--environments: unknown environment "${e.slice(0, 20)}" (${FLAG_ENVIRONMENTS.join(', ')}, or all)`)
            changes.environments = list as FlagEnvironment[]
          }
        }
        const nothing =
          changes.enabled === undefined && changes.percent === undefined && changes.environments === undefined && changes.allowOrgs.length + changes.denyOrgs.length + changes.removeAllowOrgs.length + changes.removeDenyOrgs.length === 0
        if (nothing) throw new AdminUsageError('flags set needs at least one change (--enabled, --percent, --environments, --allow-org, --deny-org, --remove-allow-org, --remove-deny-org)')
        return { kind: 'flags.set', key, changes, reason: requireReason(o.one), operator: requireOperator(o.one) }
      }
      case 'kill': {
        const o = readOptions(rest, { reason: 'one', operator: 'one' })
        if (o.positional.length !== 1) throw new AdminUsageError('flags kill needs exactly one flag key')
        return { kind: 'flags.kill', key: requireKey(o.positional[0]), reason: requireReason(o.one), operator: requireOperator(o.one) }
      }
      case 'history': {
        const o = readOptions(rest, { limit: 'one' })
        if (o.positional.length > 1) throw new AdminUsageError('flags history takes at most one flag key')
        const limit = o.one.get('limit')
        if (limit !== undefined && !(/^\d{1,3}$/.test(limit) && Number(limit) >= 1 && Number(limit) <= 200)) throw new AdminUsageError('--limit is a whole number from 1 to 200')
        return { kind: 'flags.history', key: o.positional[0] ? requireKey(o.positional[0]) : null, limit: limit ? Number(limit) : 20 }
      }
      default:
        throw new AdminUsageError(command ? `unknown flags command "${command.slice(0, 40)}"` : 'name a flags command (list, set, kill, history)')
    }
  }
  if (area === 'beta') {
    switch (command) {
      case 'add': {
        const o = readOptions(rest, { email: 'one', domain: 'one', org: 'one', note: 'one', operator: 'one' })
        if (o.positional.length > 0) throw new AdminUsageError('beta add takes options only')
        const given = (['email', 'domain', 'org'] as const).filter((k) => o.one.has(k))
        if (given.length !== 1) throw new AdminUsageError('beta add needs exactly one of --email, --domain and --org')
        const kind = given[0] as AllowlistKind
        const note = o.one.get('note')?.trim()
        if (!note) throw new AdminUsageError('beta add needs --note "<text>"')
        return { kind: 'beta.add', entry: { kind, value: o.one.get(kind) as string }, note, operator: requireOperator(o.one) }
      }
      case 'remove': {
        const o = readOptions(rest, { id: 'one', operator: 'one' })
        const id = o.one.get('id')
        if (!id || !UUID.test(id)) throw new AdminUsageError('beta remove needs --id <entry id> (beta list shows them)')
        return { kind: 'beta.remove', id, operator: requireOperator(o.one) }
      }
      case 'list': {
        const o = readOptions(rest, {})
        if (o.positional.length > 0) throw new AdminUsageError('beta list takes no arguments')
        return { kind: 'beta.list' }
      }
      case 'waitlist': {
        const o = readOptions(rest, { pending: 'flag' })
        if (o.positional.length > 0) throw new AdminUsageError('beta waitlist takes no arguments')
        return { kind: 'beta.waitlist', pending: o.flags.has('pending') }
      }
      case 'invite': {
        const o = readOptions(rest, { waitlist: 'one', operator: 'one' })
        const id = o.one.get('waitlist')
        if (!id || !UUID.test(id)) throw new AdminUsageError('beta invite needs --waitlist <id> (beta waitlist shows them)')
        return { kind: 'beta.invite', waitlistId: id, operator: requireOperator(o.one) }
      }
      default:
        throw new AdminUsageError(command ? `unknown beta command "${command.slice(0, 40)}"` : 'name a beta command (add, remove, list, waitlist, invite)')
    }
  }
  if (area === 'oauth') {
    if (command !== 'revoke-client' && command !== 'enable-client') {
      throw new AdminUsageError(command ? `unknown oauth command "${command.slice(0, 40)}"` : 'name an oauth command (revoke-client, enable-client)')
    }
    const o = readOptions(rest, command === 'revoke-client' ? { client: 'one', disable: 'flag', reason: 'one', operator: 'one' } : { client: 'one', reason: 'one', operator: 'one' })
    if (o.positional.length > 0) throw new AdminUsageError(`oauth ${command} takes options only`)
    const clientId = o.one.get('client')?.trim() ?? ''
    if (!clientId || clientId.length > 200) throw new AdminUsageError(`oauth ${command} needs --client <client id> (an ngc_ id, a metadata document URL or a first-party id)`)
    const reason = requireReason(o.one, `oauth ${command}`, OAUTH_ADMIN_REASON_MAX)
    const operator = requireOperator(o.one)
    return command === 'revoke-client' ? { kind: 'oauth.revoke-client', clientId, disable: o.flags.has('disable'), reason, operator } : { kind: 'oauth.enable-client', clientId, reason, operator }
  }
  if (area === 'studio') {
    if (command === 'parts') {
      const o = readOptions(rest, { org: 'one', part: 'one' })
      if (o.positional.length > 0) throw new AdminUsageError('studio parts takes no arguments besides --org and --part')
      const part = o.one.get('part')
      return { kind: 'studio.parts', org: o.one.get('org')?.trim().toLowerCase() ?? null, part: part === undefined ? null : requirePart(part) }
    }
    if (command === 'open' || command === 'close') {
      const o = readOptions(rest, { org: 'many', environment: 'one', everybody: 'flag', reason: 'one', operator: 'one' })
      const [said] = o.positional
      if (o.positional.length !== 1 || !said) throw new AdminUsageError(`studio ${command} needs one part, or all (studio parts shows them)`)
      const parts = said === 'all' ? STUDIO_GAPS_GROUPS : [requirePart(said)]
      const orgs = o.many.get('org') ?? []
      const environment = o.one.get('environment')
      if ([orgs.length > 0, environment !== undefined, o.flags.has('everybody')].filter(Boolean).length !== 1) throw new AdminUsageError(`studio ${command} needs one of --org <slug>, --environment <env> and --everybody`)
      if (environment !== undefined && !(FLAG_ENVIRONMENTS as readonly string[]).includes(environment)) throw new AdminUsageError(`--environment is one of ${FLAG_ENVIRONMENTS.join(', ')}`)
      return {
        kind: 'studio.open', isOpen: command === 'open', parts, orgs, reach: environment !== undefined ? { environment: environment as FlagEnvironment } : orgs.length > 0 ? null : { everybody: true },
        reason: requireReason(o.one), operator: requireOperator(o.one),
      }
    }
    if (command !== 'test-runtime') throw new AdminUsageError(command ? `unknown studio command "${command.slice(0, 40)}"` : 'name a studio command (test-runtime, parts, open, close)')
    const o = readOptions(rest, { org: 'one', runtime: 'one', off: 'flag', reason: 'one', operator: 'one' })
    if (o.positional.length > 0) throw new AdminUsageError('studio test-runtime takes options only')
    const org = o.one.get('org')?.trim().toLowerCase() ?? null
    if (o.one.size === (org === null ? 0 : 1) && !o.flags.has('off')) return { kind: 'studio.test-runtime', org, change: null }
    const id = o.one.get('runtime')?.trim().toLowerCase()
    if (org !== null || (id === undefined) !== o.flags.has('off')) throw new AdminUsageError('studio test-runtime needs one of --runtime <id> and --off for a change, or --org <slug> to look')
    if (id !== undefined && !UUID.test(id)) throw new AdminUsageError('--runtime is the id of a Runtime (studio test-runtime --org <slug> shows them)')
    return { kind: 'studio.test-runtime', org, change: { runtimeId: id ?? null, reason: requireReason(o.one, 'studio test-runtime', 200), operator: requireOperator(o.one) } }
  }
  if (area === 'abuse') {
    if (command !== 'list') throw new AdminUsageError(command ? `unknown abuse command "${command.slice(0, 40)}"` : 'name an abuse command (list)')
    const o = readOptions(rest, { org: 'one', since: 'one', limit: 'one' })
    if (o.positional.length > 0) throw new AdminUsageError('abuse list takes no arguments besides --org, --since and --limit')
    const sinceText = o.one.get('since')
    const since = sinceText === undefined ? { minutes: 24 * 60 } : parseSince(sinceText)
    if (!since) throw new AdminUsageError('--since is a duration such as 90m, 24h or 7d (at most a year), or an ISO time such as 2026-11-30T12:00:00Z')
    const limit = o.one.get('limit')
    if (limit !== undefined && !(/^\d{1,4}$/.test(limit) && Number(limit) >= 1 && Number(limit) <= ABUSE_LIST_MAX_LIMIT)) throw new AdminUsageError(`--limit is a whole number from 1 to ${ABUSE_LIST_MAX_LIMIT}`)
    const org = o.one.get('org')
    if (org !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(org.trim().toLowerCase())) throw new AdminUsageError('--org is an organisation slug')
    return { kind: 'abuse.list', org: org === undefined ? null : org.trim().toLowerCase(), since, limit: limit ? Number(limit) : ABUSE_LIST_DEFAULT_LIMIT }
  }
  throw new AdminUsageError(area ? `unknown area "${area.slice(0, 40)}" (flags, beta, suspend, unsuspend, abuse, delete, restore, breach-notice, knowledge, oauth or studio)` : 'name an area: flags, beta, suspend, unsuspend, abuse, delete, restore, breach-notice, knowledge, oauth or studio')
}

function requirePart(value: string): StudioGapsGroup {
  const part = value.trim().toLowerCase().replace(/^studio\.gaps\./, '')
  if (!isPart(part)) throw new AdminUsageError(`unknown part "${value.slice(0, 40)}" (one of ${STUDIO_GAPS_GROUPS.join(', ')})`)
  return part
}

/** The rules after a `flags set`: the stored ones (or `{ enabled: true }`) with the changes applied. */
export function applyFlagChanges(before: FlagRules | null, changes: FlagSetChanges, orgIds: { allow: string[]; deny: string[]; removeAllow: string[]; removeDeny: string[] }): FlagRules {
  const next: FlagRules = { ...(before ?? { enabled: true }) }
  if (changes.enabled !== undefined) next.enabled = changes.enabled
  if (changes.percent === null) delete next.percent
  else if (changes.percent !== undefined) next.percent = changes.percent
  if (changes.environments === null) delete next.environments
  else if (changes.environments !== undefined) next.environments = changes.environments
  const merge = (list: string[] | undefined, add: string[], remove: string[]) => {
    const out = [...new Set([...(list ?? []), ...add])].filter((id) => !remove.includes(id))
    return out.length > 0 ? out : undefined
  }
  const allow = merge(next.allowOrgs, orgIds.allow, orgIds.removeAllow)
  const deny = merge(next.denyOrgs, orgIds.deny, orgIds.removeDeny)
  if (allow) next.allowOrgs = allow
  else delete next.allowOrgs
  if (deny) next.denyOrgs = deny
  else delete next.denyOrgs
  // An organisation is denied or allowed, never both: the latest command wins.
  if (next.allowOrgs && orgIds.deny.length > 0) next.allowOrgs = next.allowOrgs.filter((id) => !orgIds.deny.includes(id))
  if (next.denyOrgs && orgIds.allow.length > 0) next.denyOrgs = next.denyOrgs.filter((id) => !orgIds.allow.includes(id))
  if (next.allowOrgs?.length === 0) delete next.allowOrgs
  if (next.denyOrgs?.length === 0) delete next.denyOrgs
  return next
}

/** One line on what the rules mean, for the operator. */
export function describeRules(def: FlagDefinition, rules: FlagRules | undefined, env: FlagEnvironment): string {
  if (!rules) return `default (${def.defaultOn ? 'on' : 'off'}): no stored rules`
  if (!rules.enabled) return 'OFF everywhere (enabled false)'
  if (rules.environments && !rules.environments.includes(env)) return `OFF in ${env} (environments: ${rules.environments.join(', ')})`
  const parts: string[] = []
  const { open } = rules
  if (open?.everybody || open?.environments?.includes(env)) parts.push('open for every organisation')
  if (open?.orgs?.length) parts.push(`open for ${open.orgs.length} named organisation(s)`)
  if (rules.denyOrgs?.length) parts.push(`off for ${rules.denyOrgs.length} denied organisation(s)`)
  if (rules.allowUsers?.length) parts.push(`on for ${rules.allowUsers.length} person(s)`)
  if (rules.allowOrgs?.length) parts.push(`on for ${rules.allowOrgs.length} allowed organisation(s)`)
  for (const [place, rule] of Object.entries(rules.places ?? {})) {
    const ids = Object.values(rule.orgs ?? {})
    const [on, tried] = [ids.filter((o) => !o.isTry).length, ids.filter((o) => o.isTry).length]
    parts.push(`${place}: ${[rule.everybody ? 'on for everyone' : on > 0 ? `on for ${on} organisation(s)` : '', tried > 0 ? 'tried in one' : ''].filter(Boolean).join(', ')}`)
  }
  if (rules.percent !== undefined) parts.push(rules.percent >= 100 ? 'on for everyone (percent 100)' : `on for ${rules.percent}% of organisations`)
  const everyoneElse = evaluate(def, rules, env, {}) ? 'on' : 'off'
  parts.push(`${everyoneElse} otherwise${rules.percent === undefined || rules.percent < 100 ? ` (default ${def.defaultOn ? 'on' : 'off'})` : ''}`)
  return parts.join('; ')
}

export interface AdminIo {
  out(line: string): void
  err(line: string): void
}

const STD_IO: AdminIo = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) }

/** `KEY=VALUE` lines of an env file (comments, blank lines and `export ` prefixes allowed; quotes removed). */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let value = m[2] as string
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    out[m[1] as string] = value
  }
  return out
}

/** OPS-01's local stack file, from apps/platform-api/src/admin. */
const REPO_ROOT = resolve(import.meta.dir, '../../../..')
export const LOCAL_ENV_FILE = resolve(REPO_ROOT, 'infra/.env.local')

/**
 * `${NAME}` and `${NAME:-default}` in the file's values, as OPS-01's `cloud:dev` resolves them: from the file, then
 * from `extra`; an unknown name gives its default or ''.
 */
export function resolveEnvReferences(values: Record<string, string>, extra: Record<string, string | undefined> = {}): Record<string, string> {
  const resolved: Record<string, string> = {}
  const resolving = new Set<string>()
  const lookup = (name: string): string | undefined => {
    if (name in resolved) return resolved[name]
    if (!(name in values)) return extra[name]
    if (resolving.has(name)) return ''
    resolving.add(name)
    resolved[name] = expand(values[name] as string)
    resolving.delete(name)
    return resolved[name]
  }
  const expand = (value: string): string =>
    value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_m, name: string, fallback?: string) => {
      const found = lookup(name)
      return found !== undefined && found !== '' ? found : (fallback ?? '')
    })
  for (const key of Object.keys(values)) lookup(key)
  return resolved
}

/**
 * The environment the command runs with: the process environment, plus OPS-01's `infra/.env.local` when DATABASE_URL
 * is unset outside staging and production (values already set win). The file's references are resolved, and its
 * `PLATFORM_*` lines platform-api does not read yet are left out, as `cloud:dev` withholds them from platform-api. So is the
 * made-up GitHub App while its key is not there: only `cloud:dev` makes that, and `local:dev` runs without GitHub.
 */
export function adminEnv(env: Record<string, string | undefined>, envFile: string = LOCAL_ENV_FILE): Record<string, string | undefined> {
  if (env.DATABASE_URL || env.NEXGILE_ENV === 'staging' || env.NEXGILE_ENV === 'production' || !existsSync(envFile)) return env
  const set = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && e[1] !== ''))
  // A value already set wins in the references too (NEXGILE_DEV_PG_PORT=5432 bun run admin …).
  const file = resolveEnvReferences({ ...parseEnvFile(readFileSync(envFile, 'utf8')), ...set }, { NEXGILE_REPO_ROOT: REPO_ROOT })
  const withoutApp = file.GITHUB_APP_PRIVATE_KEY_FILE !== undefined && !existsSync(resolve(REPO_ROOT, file.GITHUB_APP_PRIVATE_KEY_FILE))
  const kept = Object.entries(file).filter(([key]) => key in set || (key.startsWith('GITHUB_APP_') ? !withoutApp : !key.startsWith('PLATFORM_') || KNOWN_PLATFORM_VARIABLES.includes(key)))
  return { ...Object.fromEntries(kept), ...set }
}

export interface RunAdminOptions {
  io?: AdminIo
  /** A database to use instead of DATABASE_URL's (tests). */
  db?: Db
  /** A configuration to use instead of reading the environment (tests). */
  config?: PlatformConfig
  now?: () => Date
  /** Why the rows of several sources cannot be put together on this machine, or null (tests). */
  whyNotTogether?: () => Promise<string | null>
  /** What comes on the standard input (tests). */
  input?: () => Promise<string>
}

/** Runs one command; resolves with the exit code. */
export async function runAdmin(argv: readonly string[], env: Record<string, string | undefined> = process.env, options: RunAdminOptions = {}): Promise<number> {
  const io = options.io ?? STD_IO
  let cmd: AdminCommand
  try {
    cmd = parseAdminArgs(argv)
  } catch (e) {
    if (!(e instanceof AdminUsageError)) throw e
    io.err(`admin: ${e.message}`)
    io.err(ADMIN_USAGE)
    return 2
  }
  let config: PlatformConfig
  try {
    config = options.config ?? loadConfig(adminEnv(env))
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(e.message)
      return 1
    }
    throw e
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'info', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db: Db
  try {
    db = options.db ?? (await connectDatabase(config))
  } catch {
    io.err('admin: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    return await execute(cmd, db, config, logger, io, options.now, options.whyNotTogether, options.input)
  } catch (e) {
    if (e instanceof FirstOwnerError || e instanceof NewAddressesError || e instanceof FlagChangeError || e instanceof BetaChangeError || e instanceof SuspensionTargetNotFound || e instanceof DeleteTargetNotFound || e instanceof BreachNoticeOrgNotFound || e instanceof HandOverRefused || e instanceof SubprocessorNoticeError || e instanceof TestRuntimeError) {
      io.err(`admin: ${e.message}; nothing was changed`)
      return 1
    }
    if (e instanceof AbuseListOrgNotFound || e instanceof ReconvertOrgNotFound) {
      io.err(`admin: ${e.message}`)
      return 1
    }
    throw e
  } finally {
    if (!options.db) await db.close()
  }
}

async function resolveOrgs(db: Db, slugs: string[]): Promise<string[]> {
  if (slugs.length === 0) return []
  return db.system(
    'flags',
    async (tx) => {
      const ids: string[] = []
      for (const slug of slugs) {
        if (UUID.test(slug)) {
          ids.push(slug.toLowerCase())
          continue
        }
        const id = await orgIdForSlug(tx, slug)
        if (!id) throw new FlagChangeError(`no organisation has the slug "${slug.slice(0, 40)}"`)
        ids.push(id)
      }
      return ids
    },
    { name: 'flags.org_slugs' },
  )
}

/** The closed process that puts the rows of several sources together starts here, or this is why not (docs/agents/questions-across.md). */
async function togetherHere(): Promise<string | null> {
  const { closedProcess } = await import('@nexgile/data-across/join')
  return closedProcess({ ready: 0 }).problem()
}

async function execute(cmd: AdminCommand, db: Db, config: PlatformConfig, logger: Logger, io: AdminIo, now?: () => Date, whyNotTogether = togetherHere, input = () => Bun.stdin.text()): Promise<number> {
  const audit = createAuditSink({ db, env: config.env, logger })
  const env = config.env as FlagEnvironment
  switch (cmd.kind) {
    case 'flags.list': {
      const stored = new Map((await listStoredFlags(db)).map((f) => [f.key, f]))
      for (const def of FLAGS as readonly FlagDefinition[]) {
        const row = stored.get(def.key)
        const kind = def.killSwitch ? 'kill switch' : `flag until ${def.expires}`
        io.out(`${def.key}\t${kind}\t${describeRules(def, row?.rules, env)}${row ? `\t(changed ${row.updatedAt.toISOString()} by ${row.updatedBy})` : ''}`)
      }
      return 0
    }
    case 'flags.set':
    case 'flags.kill': {
      const def = flagDefinition(cmd.key) as FlagDefinition
      const orgIds =
        cmd.kind === 'flags.set'
          ? {
              allow: await resolveOrgs(db, cmd.changes.allowOrgs),
              deny: await resolveOrgs(db, cmd.changes.denyOrgs),
              removeAllow: await resolveOrgs(db, cmd.changes.removeAllowOrgs),
              removeDeny: await resolveOrgs(db, cmd.changes.removeDenyOrgs),
            }
          : null
      const result = await changeFlag(
        db,
        cmd.key,
        (before) => (cmd.kind === 'flags.kill' ? { ...(before ?? { enabled: true }), enabled: false } : applyFlagChanges(before, cmd.changes, orgIds!)),
        { audit, operator: cmd.operator, reason: cmd.reason, ...(now ? { now } : {}) },
      )
      if (!result.changed) {
        io.out(`${cmd.key} unchanged: ${describeRules(def, result.after, env)}`)
        return 0
      }
      // OPS-04 alerts on kill-switch changes in production; this line carries the key, operator and reason.
      // The operator's email is in the change row and the audit event; log lines carry no email (OPS-04).
      const fields = { event: 'flags.changed', flag: cmd.key, kill_switch: def.killSwitch, reason: cmd.reason.slice(0, 1000), change_id: result.changeId, before: result.before, after: result.after }
      if (def.killSwitch && config.env === 'production') logger.warn('A kill switch changed', fields)
      else logger.info('A feature flag changed', fields)
      io.out(`${cmd.key} changed (${result.changeId}): ${describeRules(def, result.after, env)}`)
      io.out('Every instance applies it within 30 s (at once when it hears the change); runners within one heartbeat.')
      if (cmd.key === 'cloud.company_map' && cmd.kind === 'flags.set' && result.after.enabled) {
        const why = await whyNotTogether()
        if (why !== null) io.err(`${cmd.key}: ${why} Questions to one source are answered, and those over several sources are not. This was looked at on the machine where you ran this command.`)
      }
      return 0
    }
    case 'flags.history': {
      for (const c of await flagHistory(db, cmd.key, cmd.limit)) {
        io.out(`${c.changedAt.toISOString()}\t${c.key}\t${c.changedBy}\t${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)}\t${c.reason}\t${c.id}`)
      }
      return 0
    }
    case 'beta.add': {
      const r = await addAllowlistEntry(db, cmd.entry.kind, cmd.entry.value, cmd.note, { audit, operator: cmd.operator, ...(now ? { now } : {}) })
      logger.info('A beta allow-list entry was added', { event: 'beta.changed', change: r.added ? 'added' : 'unchanged', kind: cmd.entry.kind, entry_id: r.id })
      io.out(r.added ? `added ${cmd.entry.kind} entry ${r.id}` : `already listed as ${r.id}; unchanged`)
      return 0
    }
    case 'beta.remove': {
      const removed = await removeAllowlistEntry(db, cmd.id, { audit, operator: cmd.operator, ...(now ? { now } : {}) })
      if (removed) logger.info('A beta allow-list entry was removed', { event: 'beta.changed', change: 'removed', entry_id: cmd.id })
      io.out(removed ? `removed ${cmd.id}` : `no entry ${cmd.id}; nothing was changed`)
      return removed ? 0 : 1
    }
    case 'beta.list': {
      for (const e of await listAllowlist(db)) io.out(`${e.id}\t${e.kind}\t${e.value}\t${e.addedAt.toISOString()}\t${e.addedBy}\t${e.note}`)
      return 0
    }
    case 'beta.waitlist': {
      for (const w of await listWaitlist(db, { pending: cmd.pending })) {
        io.out(`${w.id}\t${w.email}\t${w.createdAt.toISOString()}\t${w.invitedAt ? `invited ${w.invitedAt.toISOString()}` : 'waiting'}\t${w.company ?? ''}\t${(w.useCase ?? '').replace(/\s+/g, ' ').slice(0, 120)}`)
      }
      return 0
    }
    case 'beta.invite': {
      const r = await inviteFromWaitlist(db, cmd.waitlistId, { audit, operator: cmd.operator, ...(now ? { now } : {}) })
      logger.info('A waitlist entry was invited', { event: 'beta.changed', change: 'invited', entry_id: r.entryId, waitlist_id: cmd.waitlistId })
      // PLT-12 sends the invitation email once it exists; until then the operator sends this link.
      io.out(`${r.alreadyInvited ? 'invited again' : 'invited'}: ${r.email} may sign up now`)
      io.out(`Send them the sign-up link: ${config.publicUrl.replace(/\/+$/, '')}/sign-up`)
      return 0
    }
    case 'breach-notice': {
      // privacy.breach_notice carries no secret, so its email is never encrypted (notify.ts encrypts only sensitive types).
      const notifier = createNotifier({
        authorizer: dbAuthorizer(db),
        encryptForOrg: () => Promise.reject(new Error('admin: no breach notice is encrypted')),
        ...(now ? { now: () => now().getTime() } : {}),
      })
      const results = await sendBreachNotice({ db, audit, notifier }, cmd)
      for (const r of results) {
        if (!cmd.send) io.out(`${r.orgId}: ${r.owners} ${r.owners === 1 ? 'owner' : 'owners'}${r.owners === 0 ? ' (nobody to tell)' : ''}`)
        else if (r.told > 0) io.out(`${r.orgId}: told ${r.told} of ${r.owners} ${r.owners === 1 ? 'owner' : 'owners'}`)
        else io.out(`${r.orgId}: incident ${cmd.incident}'s notice had already reached its ${r.owners} ${r.owners === 1 ? 'owner' : 'owners'}; nobody was told again`)
        if (cmd.send && r.told > 0) logger.info('A breach notice was sent', { event: 'privacy.breach_notice_sent', org_id: r.orgId, incident: cmd.incident, owners: r.told })
      }
      if (!cmd.send) io.out('nothing was sent; run it again with --send to tell these owners')
      return 0
    }
    case 'suspend':
    case 'unsuspend': {
      const suspend = cmd.kind === 'suspend'
      // org.suspended carries no sensitive data, so its email is never encrypted (notify.ts encrypts only sensitive types).
      const notifier = createNotifier({
        authorizer: dbAuthorizer(db),
        encryptForOrg: () => Promise.reject(new Error('admin: no notification of a suspension is encrypted')),
        ...(now ? { now: () => now().getTime() } : {}),
      })
      const r = await setSuspension(
        { db, audit, notifier, identity: config.identity, logger, ...(now ? { now: () => now().getTime() } : {}) },
        cmd.target,
        { suspend, reason: cmd.reason, operator: cmd.operator },
      )
      const what = r.targetKind === 'organization' ? `organisation ${r.targetId}` : `${r.targetKind} ${r.targetId}`
      if (!r.changed) {
        io.out(`${what} is ${suspend ? 'already suspended' : 'not suspended'}; nothing was changed`)
        return 0
      }
      if (!suspend) {
        io.out(`${what} is no longer suspended`)
        return 0
      }
      io.out(`${what} suspended`)
      if (r.targetKind !== 'user') io.out(`${r.runnersStopped} runner(s) asked to stop; the worker stops them within 60 s.`)
      if (r.targetKind === 'organization') io.out("Every gateway connection of the organisation closes now; its owners get an email.")
      if (r.targetKind === 'user') io.out(`${r.sessionsEnded} session(s) ended.`)
      return 0
    }
    case 'feedback-find': {
      if (!cmd.erase) {
        const found = await findFeedbackByEmail(db, cmd.email)
        for (const f of found) io.out(`${f.orgId} ${f.itemId}`)
        io.out(`${found.length} feedback ${found.length === 1 ? 'item' : 'items'} found`)
        logger.info('Feedback items looked up by email', { event: 'feedback.find', items: found.length })
        return 0
      }
      const changed = await eraseFeedbackSubmitter(db, audit, cmd.email, cmd.erase)
      io.out(`${changed} feedback ${changed === 1 ? 'item' : 'items'}: name and email removed`)
      logger.info("An outsider's name and email were removed from feedback items", { event: 'feedback.submitter_erased', items: changed })
      return 0
    }
    case 'private-area.list': {
      const areas = await listPrivateAreas({ db, auditSink: audit, now: now ? () => now().getTime() : Date.now }, cmd)
      for (const a of areas) {
        const state = a.waits ? 'the project waits to be deleted' : a.leftAt ? `no role since ${a.leftAt.toISOString()}, deleted after ${a.deletedAfter!.toISOString()}` : 'has a role on the project'
        io.out(`${a.projectKey}\t${a.files} ${a.files === 1 ? 'file' : 'files'}\t${state}`)
      }
      io.out(`${areas.length} private ${areas.length === 1 ? 'area' : 'areas'} found`)
      return 0
    }
    case 'private-area.hand-over': {
      const given = await handOverPrivateArea({ db, auditSink: audit, now: now ? () => now().getTime() : Date.now }, cmd)
      io.out(`handed over: project ${given.key} (${given.projectId}), ${given.files} ${given.files === 1 ? 'file' : 'files'}; its Owner is now ${cmd.to}`)
      logger.info('A private area was handed over', { event: 'specs.private_area.handed_over', project_id: given.projectId, files: given.files })
      return 0
    }
    case 'delete': {
      const r = await adminDeleteUser({ db, config, logger, auditSink: audit, now: now ? () => now().getTime() : Date.now }, cmd.email, { reason: cmd.reason, operator: cmd.operator })
      if (r.kind === 'sole_owner') {
        io.err(`admin: person ${r.userId} is the only owner of organisations with other members; nothing was changed. Another member must own them first:`)
        for (const o of r.orgs) io.err(`  ${o.id}\t${o.name}`)
        return 1
      }
      if (r.kind === 'already') {
        io.out(r.request ? `person ${r.userId} is already deleted: request ${r.request.id}, data deleted after ${r.request.hardDeleteAfter.toISOString()}; nothing was changed` : `person ${r.userId} is already deleted; nothing was changed`)
        return 0
      }
      io.out(`person ${r.userId}: deletion request ${r.request.id}; their data is deleted after ${r.request.hardDeleteAfter.toISOString()}`)
      io.out(`${r.sessionsEnded} session(s) ended; ${r.orgsDeleted} organisation(s) where they were the only member deleted with them.`)
      return 0
    }
    case 'restore': {
      const r = await adminRestoreUser({ db, config, logger, auditSink: audit, now: now ? () => now().getTime() : Date.now }, cmd.email, { reason: cmd.reason, operator: cmd.operator })
      if (r.kind === 'too_late') {
        io.err(`admin: person ${r.userId} can no longer be restored: their data is being deleted. Nothing was changed.`)
        return 1
      }
      if (r.kind === 'address_in_use') {
        io.err(`admin: person ${r.userId} can't be restored: a newer account uses that email address. Nothing was changed.`)
        return 1
      }
      if (r.kind === 'not_deleted') {
        io.out(`person ${r.userId} is not deleted; nothing was changed`)
        return 0
      }
      io.out(`person ${r.userId} is restored: deletion request ${r.request.id} is cancelled and they can sign in again`)
      io.out('Their sessions and API tokens stay ended. An organisation deleted with the account is restored by them, with the link in its email.')
      return 0
    }
    case 'oauth.revoke-client':
    case 'oauth.enable-client': {
      const action = cmd.kind === 'oauth.enable-client' ? 'enable' : cmd.disable ? 'disable' : 'revoke'
      const r = await changeClient(db, audit, cmd.clientId, { action, operator: cmd.operator, reason: cmd.reason, now: now ? now() : new Date() })
      if (r.kind === 'not_found') {
        io.err(`admin: no OAuth client ${JSON.stringify(cmd.clientId.slice(0, 200))}`)
        return 1
      }
      if (r.kind === 'first_party') {
        io.err("admin: Nexgile's own client cannot be turned off; revoke its grants without --disable, or turn specs.oauth_registration or specs.mcp off")
        return 1
      }
      logger.info('An OAuth client was changed by an operator', { event: 'oauth.client_changed', client_id: r.clientId, action, grants_revoked: r.grantsRevoked, disabled: r.disabled })
      if (action === 'enable') io.out(r.changed ? `client ${r.clientId} is turned on again` : `client ${r.clientId} is not turned off; nothing was changed`)
      else {
        io.out(`client ${r.clientId}: ${r.grantsRevoked} grant(s) revoked; their tokens stop working on the next request`)
        if (action === 'disable') io.out(`client ${r.clientId} is turned off: authorize shows the error page and the token endpoint refuses it`)
      }
      return 0
    }
    case 'knowledge.reconvert': {
      const plan = await planReconvert(db, cmd.org)
      const files = `${plan.files} knowledge ${plan.files === 1 ? 'file' : 'files'}`
      const where = cmd.org === null ? ` in ${plan.orgs.length} ${plan.orgs.length === 1 ? 'organisation' : 'organisations'}` : ''
      io.out(`${files}${where} ${plan.files === 1 ? 'was' : 'were'} read by a converter older than version ${KNOWLEDGE_CONVERTER_VERSION}`)
      if (plan.files === 0) return 0
      if (cmd.org === null && !cmd.yes) {
        io.out('nothing was started; run it again with --yes to read them again')
        return 0
      }
      const r = await startReconvert(db, plan, now ? now() : new Date())
      logger.info('Reading knowledge files again was started', { event: 'knowledge.reconvert_started', files: plan.files, organisations: r.started })
      if (r.already > 0) io.out(`${r.already === 1 ? 'one organisation has' : `${r.already} organisations have`} a job for this already; it goes on`)
      if (r.started > 0) io.out(`started: the worker reads them again, ${RECONVERT_BATCH} files a run (knowledge.reconvert); search finds their old text until then`)
      return 0
    }
    case 'studio.test-runtime': {
      if (!cmd.change) {
        const found = await markedRuntimes(db, cmd.org)
        for (const r of found) io.out(`${r.id}\t${r.organization}\t${r.name}\t${!r.isPaired ? 'not paired' : r.lastSeenAt ? `heard ${r.lastSeenAt.toISOString()}` : 'never heard'}${r.isOurs ? '\tfor every organisation' : ''}`)
        if (!found.some(({ isOurs }) => isOurs)) io.out('no Runtime is for every organisation')
        return 0
      }
      const { runtimeId, reason, operator } = cmd.change
      const r = await setTestRuntime(db, runtimeId, { audit, reason, operator })
      if (r.isChanged) logger.info('The test Runtime for every organisation was changed', { event: 'studio.test_runtime_changed', runtime_id: runtimeId })
      if (!r.isChanged) io.out(runtimeId ? `Runtime ${runtimeId} is marked already; nothing was changed` : 'no Runtime is marked; nothing was changed')
      else io.out(runtimeId ? `every organisation may try its drafts in "${r.name}" of ${r.organization} now` : 'no organisation can try drafts in our Runtime any more; tries that run there end within five minutes')
      return 0
    }
    case 'studio.parts': {
      const [orgId = null] = await resolveOrgs(db, cmd.org === null ? [] : [cmd.org])
      const found = await whoHasWhat(db, env, logger, { orgId, part: cmd.part })
      for (const line of cmd.org === null && cmd.part === null ? describeParts(found) : describeWho(found, cmd.org !== null)) io.out(line)
      if (cmd.part !== null && cmd.org === null) io.out(describeParts(found).join('\n') || 'there is no organisation')
      return 0
    }
    case 'studio.open': {
      // studio.part.opened carries no sensitive data, so its email is never encrypted (notify.ts encrypts only sensitive types).
      const notifier = createNotifier({
        authorizer: dbAuthorizer(db),
        encryptForOrg: () => Promise.reject(new Error('admin: no notice of an opened part is encrypted')),
        ...(now ? { now: () => now().getTime() } : {}),
      })
      const deps = { db, audit, notifier, logger, env, operator: cmd.operator, reason: cmd.reason, ...(now ? { now } : {}) }
      const reach = cmd.reach ?? { orgs: await resolveOrgs(db, cmd.orgs) }
      const [is, was] = cmd.isOpen ? ['open', 'opened'] : ['closed', 'closed']
      for (const part of cmd.parts) io.out(`${part}\t${(await changeReach(deps, part, cmd.isOpen, reach)) ? was : `was ${is} already; nothing was changed`}`)
      if (!cmd.isOpen) return 0
      const told = await tellThoseWhoAsked(deps)
      if (told > 0) io.out(`${told} ${told === 1 ? 'request was' : 'requests were'} answered: whoever asked gets a notice and an email`)
      io.out('The Owners and Admins turn it on now, under Settings, New parts of Studio. Studio itself has to be on for them too (studio.enabled).')
      return 0
    }
    case 'installation.first-owner': {
      if (!config.singleOrg) throw new FirstOwnerError('only an installation for one customer has a first owner (PLATFORM_SINGLE_ORG=1)')
      const r = await makeFirstOwnerLink(db, cmd, { audit, operator: cmd.operator, publicUrl: config.publicUrl, ...(now ? { now } : {}) })
      if (!r.made) {
        io.out(`this installation has its organisation already: ${r.slug}; nothing was changed`)
        return 0
      }
      logger.info('A link for the first owner was made', { event: 'installation.first_owner_link_made', replaced: r.replaced })
      io.out(`The link for ${cmd.email}, the first owner of ${cmd.name}. It works once, until ${r.expiresAt.toISOString().slice(0, 16).replace('T', ' ')} UTC. Send it to them where nobody else reads it.`)
      if (r.replaced) io.out('The link before it stopped working.')
      io.out(r.url)
      return 0
    }
    case 'installation.addresses': {
      if (!config.singleOrg) throw new NewAddressesError('only an installation for one customer takes a list of addresses (PLATFORM_SINGLE_ORG=1)')
      return await giveNewAddresses(db, cmd, { io, audit, input, ...(now ? { now } : {}) })
    }
    case 'subprocessors.list': {
      const { counts, notices } = await describeList(db)
      io.out(`confirmed\t${counts.confirmed}`)
      io.out(`waiting for confirmation\t${counts.pending}`)
      for (const n of notices) io.out(`${n.createdAt.toISOString()}\t${n.id}\t${n.provider}\tstarts ${n.startsOn}\t${n.recipients} told\t${n.createdBy}\t${n.purpose}`)
      return 0
    }
    case 'subprocessors.notify': {
      const at = now ? now() : new Date()
      checkStartDate(cmd.startsOn, at)
      if (!cmd.send) {
        const { counts } = await describeList(db)
        io.out(`${counts.confirmed} confirmed ${counts.confirmed === 1 ? 'address' : 'addresses'} would be told that ${cmd.provider} starts on ${cmd.startsOn}`)
        io.out('nothing was sent; publish the subprocessors page with the new row first, then run it again with --send')
        return 0
      }
      const r = await sendNotice({ db, auditSink: audit }, cmd, at, Math.floor(config.email.maxPerMinute / 2))
      if (!r.created) {
        io.out(`notice ${r.noticeId} for ${cmd.provider} starting ${cmd.startsOn} was sent before, to ${r.recipients}; nobody was told again`)
        return 0
      }
      logger.info('A subprocessor notice was sent', { event: 'legal.subprocessor_notice_sent', notice_id: r.noticeId, starts_on: cmd.startsOn, recipients: r.recipients })
      io.out(`notice ${r.noticeId}: ${r.recipients} ${r.recipients === 1 ? 'email' : 'emails'} queued; the worker sends them (legal.subprocessor_email)`)
      return 0
    }
    case 'abuse.list': {
      const at = now ? now().getTime() : Date.now()
      const options = { org: cmd.org, since: cmd.since, limit: cmd.limit }
      for (const line of formatAbuseSignals(await listAbuseSignals(db, options, at), options, at)) io.out(line)
      return 0
    }
  }
}

if (import.meta.main) process.exit(await runAdmin(process.argv.slice(2)))
