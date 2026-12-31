/**
 * Test accounts typed by name, without the browser (BRW-12, RUN-18 step 3): the host-neutral part of
 * the desktop's `browser-pane-manager/sign-ins.ts`, used by the desktop and the cloud runner alike.
 *
 * - The agent types a test account's NAME (`STAGING_ADMIN_PASSWORD`) with `type` or `fill`; the cloud
 *   also takes the `secret:<key>` reference an account of the project file names (`secret:staging-admin`).
 *   It becomes the value only when the project's `.nexgile/browser.json` is approved (and unchanged since)
 *   and the page is on that account's environment; otherwise nothing is typed and the agent gets the
 *   desktop's error, which never carries a value.
 * - Each value typed this way goes into a `TypedValueRegistry`, which replaces it with `[NAME]` in any
 *   text (the desktop keeps one for the app, the runner one for its workspace: browser-host `secrets.ts`).
 * - A test run's session in a project's agent workspace (#793, ADR 0016 option (c)), which nobody connects to: the
 *   runner registers the test accounts the platform sent with the turn (`setProjectTestAccounts`). There the file is
 *   approved only when its digest is the one a project admin approved in the project's settings (the person's
 *   config.json does not count), `secret:<key>` values are the ones the admin set there, and before that approval
 *   the accounts whose values are not secret (`seed`, `generate`, a plain email or user name) are typed all the same.
 */

import { browserProjectApprovalState, readBrowserProjectFile } from '@nexgile/shared/config/browser-project-approval'
import { ACCOUNT_FIELDS, fillName, parseSecretRef, type BrowserEnvironment, type ParsedBrowserProjectFile, type SecretRef } from '@nexgile/shared/config/browser-project-file'
import { tryOutBrowsingOf } from './try-out-sessions'
import type { SpecTestAccounts } from '@nexgile/shared/specs/test-execution-runner'
import {
  environmentForUrl,
  findFillTarget,
  testAccountsNote,
  redactFilledValues,
  resolveFillValue,
  type BrowserFillTarget,
  type ResolveFillContext,
} from '@nexgile/shared/config/browser-test-accounts'

/** #793: what a project admin set up in the project's settings, for one session of the project's agent workspace. */
export interface ProjectTestAccounts {
  /** The file's digest the admin approved; null when nobody approved one. */
  approvedDigest: string | null
  /** The `secret:<key>` values the admin set, by key. */
  secrets: ReadonlyMap<string, string>
}

/** A folder's project file as typing by name needs it. */
export interface TypedSecretsProject {
  folder: string
  parsed: ParsedBrowserProjectFile
  /**
   * Approved, and unchanged since: `browserProjectApprovalState` is `trusted`, or (#793, `project` set) the file's
   * digest is the one a project admin approved.
   */
  approved: boolean
  /** #793: a test run's session of a project's agent workspace: the project's settings stand for the person's. */
  project?: { secrets: ReadonlyMap<string, string> }
  /** CWK-4: the session tries a change out: the accounts are those of the local environment, whose address is the application's now. */
  tryOut?: true
  /** Passwords that `seed` and `generate` gave already, by fill name (CWK-4): the application was started with them. */
  made?: ReadonlyMap<string, string>
}

/** Sessions of a project's agent workspace whose test accounts the platform sent (#793), by session id. */
const projectSessions = new Map<string, ProjectTestAccounts>()

/**
 * #793: the test accounts of a test run's session, from the turn the platform sent (`SpecTestExecutionRequest.testAccounts`),
 * replacing what the session had. Absent: no approval and no values, which still offers the non-secret accounts.
 */
export function setProjectTestAccounts(sessionId: string, accounts: SpecTestAccounts | undefined): void {
  projectSessions.set(sessionId, {
    approvedDigest: accounts?.approvedDigest ?? null,
    secrets: new Map(Object.entries(accounts?.secrets ?? {})),
  })
}

/** #793: the session ended: its values are forgotten. */
export function clearProjectTestAccounts(sessionId: string): void {
  projectSessions.delete(sessionId)
}

/** #793: the test accounts the platform sent for the session, or null for any other session. */
export function projectTestAccountsOf(sessionId: string | null | undefined): ProjectTestAccounts | null {
  return sessionId ? (projectSessions.get(sessionId) ?? null) : null
}

/** Sessions that hold test accounts from the platform (tests, RUN-08). */
export function projectTestAccountSessions(): number {
  return projectSessions.size
}

/**
 * The folder's `.nexgile/browser.json`, or null when there is none (or it cannot be read). For a session the platform
 * sent test accounts for (#793), the approval is the project admin's: the digest of the file as it is now must be the
 * approved one, the same check `browser-project-approval.ts` makes against the person's config.json.
 */
export function readTypedSecretsProject(folder: string | null | undefined, sessionId?: string | null): TypedSecretsProject | null {
  const tried = tryOutBrowsingOf(sessionId)
  if (tried) return tryOutAccounts(tried.folder, tried.address, tried.made)
  if (!folder) return null
  try {
    const read = readBrowserProjectFile(folder)
    if (!read.exists) return null
    const fromProject = projectTestAccountsOf(sessionId)
    if (fromProject) {
      const approved = !!read.digest && read.digest === fromProject.approvedDigest
      return { folder: read.folder, parsed: read.parsed, approved, project: { secrets: fromProject.secrets } }
    }
    return { folder: read.folder, parsed: read.parsed, approved: browserProjectApprovalState(read) === 'trusted' }
  } catch {
    return null
  }
}

/**
 * CWK-4: the test accounts for trying a change out in the application that runs at `address`: those of the first local environment of
 * the checkout's file. Approved as in any chat of the checkout; before that, the accounts whose values are not secret are typed all the same.
 */
export function tryOutAccounts(folder: string, address: string, made: ReadonlyMap<string, string>): TypedSecretsProject | null {
  try {
    const read = readBrowserProjectFile(folder)
    const local = read.exists ? read.parsed.environments.find(environment => environment.kind === 'local') : undefined
    if (!local) return null
    return {
      folder: read.folder,
      parsed: { ...read.parsed, environments: [{ ...local, url: address, sites: [] }] },
      ...(browserProjectApprovalState(read) === 'trusted' ? { approved: true } : { approved: false, project: { secrets: new Map() } }),
      tryOut: true,
      made,
    }
  } catch {
    return null
  }
}

/** #793: whether a ref's value is not secret, so a test run's session types it before the file is approved. */
export function isNonSecretRef(ref: SecretRef): boolean {
  return ref.kind === 'literal' || ref.kind === 'seed' || ref.kind === 'generate'
}

/**
 * #793: the note a test run's session of the project's agent workspace gets at its first page: once approved, the
 * usual list of names; before that, the names that can be typed now (values that are not secret) and the ones that
 * fill nothing until a project admin approves the file. Names only, never a value (a plain email or user name is shown,
 * as the usual note shows it). Null when the file names no account.
 */
export function projectTestAccountsNote(project: TypedSecretsProject): string | null {
  if (project.tryOut) return tryOutAccountsNote(project)
  const note = project.approved ? testAccountsNote(project.parsed) : notApprovedNote(project)
  const seeded = seededNames(project.parsed)
  return note && seeded.length > 0 ? `${note}\n${seededAccountsNote(seeded)}` : note
}

/** CWK-4: what an agent that tries a change out hears about the accounts at its first page: the application was started with their passwords. */
function tryOutAccountsNote(project: TypedSecretsProject): string | null {
  const names = accountNames(project.parsed, ref => project.approved || isNonSecretRef(ref))
  const usable = names.usable.flatMap(entry => entry.names)
  if (usable.length === 0 && names.later.length === 0) return null
  const made = usable.filter(name => project.made?.has(name))
  return [
    ...(usable.length > 0
      ? [`Test accounts of the application. To fill one of these, pass its NAME as the text of \`type\` or \`fill\`: the browser types the value, only on the application's own pages. ${usable.join(', ')}.`]
      : ['No test account of the application can be typed.']),
    ...(made.length > 0
      ? [`${made.join(', ')}: made for this try, and the application was given it when it started. When it refuses the sign-in all the same, record what needs it with could_not_try and say so: that is not what the line is about.`]
      : []),
    ...(names.later.length > 0
      ? [`${names.later.join(', ')}: nothing is typed, because nobody approved the file with the accounts as it is now. Record what needs one of them with could_not_try and say that the test account is not approved.`]
      : []),
  ].join('\n')
}

/** The fill names of the file by environment, a plain email or user name with its value: those that can be typed now, and the others. */
function accountNames(parsed: ParsedBrowserProjectFile, usableNow: (ref: SecretRef) => boolean): { usable: Array<{ environment: BrowserEnvironment; names: string[] }>; later: string[] } {
  const later: string[] = []
  const usable = parsed.environments.map((environment) => {
    const names: string[] = []
    for (const [account, config] of Object.entries(environment.accounts)) {
      for (const field of ACCOUNT_FIELDS) {
        if (config[field] === undefined) continue
        const name = fillName(environment.name, account, field)
        const ref = parseSecretRef(config[field], field)
        if (!ref.ok) continue
        if (usableNow(ref.ref)) names.push(ref.ref.kind === 'literal' ? `${name} (${ref.ref.value})` : name)
        else later.push(name)
      }
    }
    return { environment, names }
  }).filter(entry => entry.names.length > 0)
  return { usable, later }
}

/** The fill names whose value the environment's seed command would give the account. */
function seededNames(parsed: ParsedBrowserProjectFile): string[] {
  return parsed.environments.flatMap(environment => Object.entries(environment.accounts).flatMap(([account, config]) =>
    ACCOUNT_FIELDS.filter((field) => {
      const ref = parseSecretRef(config[field], field)
      return ref.ok && ref.ref.kind === 'seed'
    }).map(field => fillName(environment.name, account, field))))
}

/** A test run runs no command of the file, so no seed command gave the accounts these values: the app refuses the sign-in, and rightly so. */
const seededAccountsNote = (names: string[]): string =>
  `The environment's seed command would give the accounts these values, and a test run does not run it: ${names.join(', ')}. When the app refuses a sign-in with one of them, that is no fault of the app: try it once, record the case Blocked, not Fail, and say that a project admin has to give the account a secret value of its own (Test accounts in the project's settings).`

function notApprovedNote(project: TypedSecretsProject): string | null {
  const { usable, later } = accountNames(project.parsed, isNonSecretRef)
  const now = usable.map(({ environment, names }) => `- ${environment.name} (${environment.kind}${environment.url ? `, ${environment.url}` : ''}): ${names.join(', ')}`)
  if (now.length === 0 && later.length === 0) return null
  return [
    'Test accounts of this project (.nexgile/browser.json). A project admin has not approved the file as it is now, so only the values that are not secret can be typed.',
    ...(now.length > 0
      ? ['To fill one of these, pass its NAME as the text of `type` or `fill`: the browser types the value, only on that environment\'s pages.', ...now]
      : ['None of its values can be typed yet.']),
    ...(later.length > 0
      ? [`These fill nothing until a project admin approves the file in the project's settings (Test accounts): ${later.join(', ')}. If the case needs one of them, record it Blocked and say that the test accounts are not approved; never ask for a value.`]
      : []),
  ].join('\n')
}

/** `secret:<key>` typed whole: the key, else null. */
export function parseTypedSecretRef(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('secret:')) return null
  const parsed = parseSecretRef(trimmed, 'password')
  return parsed.ok && parsed.ref.kind === 'secret' ? parsed.ref.key : null
}

/**
 * The account fields of the file whose value is `secret:<key>`, first those of the page's environment.
 * A field whose ref is not valid is left out (its fill name reports that).
 */
export function secretRefTargets(parsed: ParsedBrowserProjectFile, key: string, pageUrl?: string): BrowserFillTarget[] {
  const out: BrowserFillTarget[] = []
  for (const environment of parsed.environments) {
    for (const [account, config] of Object.entries(environment.accounts)) {
      for (const field of ACCOUNT_FIELDS) {
        const ref = parseSecretRef(config[field], field)
        if (!ref.ok || ref.ref.kind !== 'secret' || ref.ref.key !== key) continue
        out.push({ name: fillName(environment.name, account, field), environment, account, field, ref: ref.ref })
      }
    }
  }
  const here = pageUrl ? environmentForUrl(parsed, pageUrl)?.name : undefined
  return here ? [...out.filter(t => t.environment.name === here), ...out.filter(t => t.environment.name !== here)] : out
}

/** The registry behind redaction: every value typed by name, value to name, newest kept. */
export class TypedValueRegistry {
  private readonly values = new Map<string, string>()

  constructor(readonly max = 500) {}

  remember(value: string, name: string): void {
    this.values.delete(value)
    this.values.set(value, name)
    while (this.values.size > this.max) this.values.delete(this.values.keys().next().value!)
  }

  /** Text with every value typed by name replaced by `[NAME]`. */
  redact(text: string): string {
    return redactFilledValues(text, this.values)
  }

  /** Whether `text` holds a value typed by name. */
  holdsValue(text: string): boolean {
    return this.redact(text) !== text
  }

  get size(): number {
    return this.values.size
  }

  clear(): void {
    this.values.clear()
  }
}

export const testAccountNotApprovedError = (name: string): string =>
  `${name} is a test account of this project's .nexgile/browser.json, which the user has not approved (or which changed since they did). Nothing was typed. The user approves it in Settings > Browser.`

/** #793: in a test run of the project's agent workspace, a secret account before a project admin approved the file. */
export const projectTestAccountNotApprovedError = (name: string): string =>
  `${name} is a test account of this project's .nexgile/browser.json, whose value is secret, and a project admin has not approved the file as it is now (or it changed since). Nothing was typed. A project admin approves it in the project's settings (Test accounts). Until then only accounts whose values are not secret (seed, generate, a plain email or user name) can be typed: if the case needs this sign-in, record it Blocked and say that the test accounts are not approved.`

/** CWK-4: where a change is tried out, a secret account of a file that nobody approved. */
export const tryOutAccountNotApprovedError = (name: string): string =>
  `${name} is a test account of this project's .nexgile/browser.json, whose value is secret, and nobody approved the file as it is now. Nothing was typed. Record what needs this sign-in with could_not_try and say that the test account is not approved.`

export function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}

export const testAccountWrongEnvironmentError = (target: Pick<BrowserFillTarget, 'name' | 'environment'>, pageUrl: string): string =>
  `${target.name} is for the ${target.environment.name} environment${target.environment.url ? ` (${target.environment.url})` : ''}, and this page (${originOf(pageUrl) || 'no page'}) is not on it. Nothing was typed.`

export const unknownSecretRefError = (key: string): string =>
  `secret:${key} is not a test account of this project's .nexgile/browser.json, so it fills nothing. Nothing was typed. Name the test accounts in the file's environments, and the user approves it in Settings > Browser.`

/** #793: a `secret:` the project's settings have no value for. */
export const projectSecretNotSetError = (name: string, key: string): string =>
  `${name} has no value yet: a project admin sets secret:${key} in the project's settings (Test accounts). Nothing was typed. If the case needs this sign-in, record it Blocked and say which value is missing.`

/** Why a name was refused, for the host's counters (`runner_browser_secret_types_total{result}`). */
export type TypedSecretRefusal = 'not_approved' | 'wrong_environment' | 'unknown' | 'no_value' | 'locked' | 'not_in_cloud' | 'no_right'

/** An error typing by name; `reason` says why (its message never carries a value). */
export class TypedSecretError extends Error {
  constructor(message: string, readonly reason: TypedSecretRefusal, readonly target?: BrowserFillTarget) {
    super(message)
  }
}

export interface ResolveTypedTextOptions {
  project: TypedSecretsProject | null
  text: string
  /** The page the text goes to. */
  pageUrl: string
  /** Passwords `seed` and `generate` made for this browser session. */
  generated: Map<string, string>
  registry: TypedValueRegistry
  /** Also take `secret:<key>` typed whole (the cloud; the desktop takes fill names only). */
  secretRefs?: boolean
  /** The value of a target (default: `resolveFillValue`). */
  resolveValue?: (target: BrowserFillTarget, context: ResolveFillContext) => Promise<string>
}

export interface TypedText {
  /** What to type: the value for an account, the text itself otherwise. */
  text: string
  /** The account the agent named, when it named one. */
  target: BrowserFillTarget | null
}

/**
 * The text `type` or `fill` sends: a test account's value when the agent typed its name (or, with
 * `secretRefs`, its `secret:<key>`), the text itself otherwise. Throws `TypedSecretError` without typing;
 * errors never carry a value.
 */
export async function resolveTypedText(options: ResolveTypedTextOptions): Promise<TypedText> {
  const { project, text, pageUrl } = options
  const refKey = options.secretRefs ? parseTypedSecretRef(text) : null
  if (!project) {
    if (refKey) throw new TypedSecretError(unknownSecretRefError(refKey), 'unknown')
    return { text, target: null }
  }
  let target: BrowserFillTarget | null
  if (refKey) {
    const targets = secretRefTargets(project.parsed, refKey, pageUrl)
    if (targets.length === 0) throw new TypedSecretError(unknownSecretRefError(refKey), 'unknown')
    target = targets[0]!
  } else {
    try {
      target = findFillTarget(project.parsed, text)
    } catch (error) {
      if (project.approved) throw error
      return { text, target: null }
    }
  }
  if (!target) return { text, target: null }
  if (!project.approved) {
    // #793: a test run's session types the accounts whose values are not secret before the project admin's approval
    if (!project.project || !isNonSecretRef(target.ref)) {
      const refused = project.tryOut ? tryOutAccountNotApprovedError : project.project ? projectTestAccountNotApprovedError : testAccountNotApprovedError
      throw new TypedSecretError(refused(target.name), 'not_approved', target)
    }
  }
  const environment = environmentForUrl(project.parsed, pageUrl)
  if (environment?.name !== target.environment.name) {
    throw new TypedSecretError(testAccountWrongEnvironmentError(target, pageUrl), 'wrong_environment', target)
  }
  const resolve = options.resolveValue ?? resolveFillValue
  const made = project.made?.get(target.name)
  const value = made ?? await resolve(target, { folder: project.folder, parsed: project.parsed, generated: options.generated })
  // A plain email or user name is not a secret: the agent may see it (to check "Signed in as …")
  if (target.ref.kind !== 'literal') options.registry.remember(value, target.name)
  return { text: value, target }
}
