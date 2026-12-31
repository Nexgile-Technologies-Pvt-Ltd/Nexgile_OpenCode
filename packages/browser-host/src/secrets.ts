/**
 * Test accounts typed by name in the cloud (RUN-18 step 3, BRW-12 on desktop).
 *
 * - The agent types a test account's fill name (`STAGING_ADMIN_PASSWORD`) or the `secret:<key>` its
 *   `.nexgile/browser.json` names (`secret:staging-admin`) with `type` or `fill`. The value is typed
 *   only when the project file is approved (and unchanged since) and the page is on that account's
 *   environment: server-core's `resolveTypedText`, the desktop's checks. Otherwise nothing is typed and
 *   the agent gets the desktop's error, which never carries a value.
 * - `secret:<key>` values come from RUN-04's credential store (`credentials.enc`). While the store is
 *   locked nothing is read and the agent is told "the workspace's secrets are locked". In a test run's session of a
 *   project's agent workspace (#793) they come from the project's settings instead: the values the platform sent with
 *   the turn (`TypedSecretsProject.project.secrets`), never the store.
 * - An `env:` ref reads the workspace's secrets, which are the variables its terminal and the agent's commands have,
 *   then the project's `.env.local` and `.env`.
 * - What the runner never does for a project file: read its own environment variables (they hold its own
 *   credentials), or run `op` or a vault command (those would run in the runner's process, outside the
 *   sandbox for commands).
 * - Every value typed this way is remembered in one list for the runner's workspace (the desktop keeps
 *   one for the app), and `redact` replaces it with `[NAME]` in any text: every result the agent gets
 *   (`redactBrowserSecretsAsync`), the panel's title and address, and the browser host's log lines.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'
import {
  projectSecretNotSetError,
  resolveTypedText,
  TypedSecretError,
  TypedValueRegistry,
  type TypedSecretRefusal,
  type TypedSecretsProject,
  type TypedText,
} from '@nexgile/server-core/browser/typed-secrets'
import { getSecretCommandEnv } from '@nexgile/shared/agent/extra-env'
import { getBrowserSecret } from '@nexgile/shared/config/browser-credentials'
import { parseDotEnv, resolveFillValue, totpCode, type BrowserFillTarget, type ResolveFillContext } from '@nexgile/shared/config/browser-test-accounts'
import { getCredentialManager } from '@nexgile/shared/credentials'
import type { BrowserHostLog } from './log'
import type { BrowserMetrics } from './metrics'

/** Where `secret:<key>` values live (RUN-04's store on the runner). */
export interface BrowserSecretStore {
  /** The value saved for the key, or null. Called only while `locked()` answers false. */
  get(key: string): Promise<string | null>
  /** True while the credential store cannot be read (RUN-04: no key for its protector). */
  locked(): Promise<boolean>
}

/** The credential store of this process (`credentials.enc` on the runner). */
export const STORED_BROWSER_SECRETS: BrowserSecretStore = {
  get: key => getBrowserSecret(key),
  locked: async () => (await getCredentialManager().getProtectionStatus())?.mode === 'locked',
}

/** How many typed values the list keeps (the oldest goes first), as on desktop. */
export const TYPED_VALUES_KEPT = 500

export const NOTHING_TYPED = 'Nothing was typed.'

export const secretsLockedError = (name: string): string =>
  `${name} cannot be typed: the workspace's secrets are locked, so the runner cannot read its test accounts now. ${NOTHING_TYPED}`

export const secretNotSetError = (name: string, key: string): string =>
  `${name} has no value yet: set secret:${key} in Settings > Browser > Test accounts. ${NOTHING_TYPED}`

export const slashKeyError = (name: string, key: string): string =>
  `${name} names secret:${key}, and the cloud keeps test accounts under keys without a slash. ${NOTHING_TYPED} Name it with letters, digits, dots, dashes and underscores in .nexgile/browser.json (such as secret:${key.replaceAll('/', '-')}).`

export const notInCloudError = (name: string, kind: 'op' | 'vault'): string =>
  `${name} comes from ${kind === 'op' ? 'a 1Password reference (op:)' : 'a vault command'}, which the cloud browser never runs. ${NOTHING_TYPED} Save its value as a test account (secret:<key>) in Settings > Browser instead.`

export const projectEnvMissingError = (name: string, variable: string): string =>
  `${name} has no value: save it as a secret named ${variable} for this workspace or its organisation, or add ${variable} to the project's .env file. ${NOTHING_TYPED}`

/** How a typing by name ended (`runner_browser_secret_types_total{result}`, `browser.secret_typed`). */
export type SecretTypeResult = 'typed' | TypedSecretRefusal

/** One typing by name, for the runner's log: names and the result, never a value. */
export interface SecretTypedEvent {
  /** The account's fill name (`STAGING_ADMIN_PASSWORD`) or the `secret:` ref the agent typed. */
  account: string
  /** The `secret:` key behind it, when the value comes from the store. */
  testAccount?: string
  environment?: string
  result: SecretTypeResult
}

export interface TestAccountsOptions {
  store?: BrowserSecretStore
  /** The workspace's secrets by variable name (default: what its commands get). */
  workspaceSecrets?: () => Readonly<Record<string, string>>
  metrics?: BrowserMetrics
  /** Each typing by name (`browser.secret_typed`). */
  onTyped?: (event: SecretTypedEvent) => void
}

/** The value a `.env.local` or `.env` file of the project folder gives `name`. */
function projectEnvValue(folder: string, name: string): string | undefined {
  for (const file of ['.env.local', '.env']) {
    try {
      const values = parseDotEnv(readFileSync(join(folder, file), 'utf8'))
      if (values[name] !== undefined) return values[name]
    } catch {
      // no such file
    }
  }
  return undefined
}

function withNothingTyped(message: string): string {
  return message.includes(NOTHING_TYPED) ? message : `${message} ${NOTHING_TYPED}`
}

/** Test accounts of the runner's browsers: typing by name, and the list of what was typed. */
export class TestAccounts {
  readonly typedValues = new TypedValueRegistry(TYPED_VALUES_KEPT)
  /** Passwords `seed` and `generate` made, per browser. */
  private readonly generated = new Map<string, Map<string, string>>()
  private readonly store: BrowserSecretStore

  constructor(private readonly options: TestAccountsOptions = {}) {
    this.store = options.store ?? STORED_BROWSER_SECRETS
  }

  /**
   * What `type` or `fill` sends on `pageUrl` for browser `browserId`: a test account's value when the
   * text names one, the text itself otherwise. Throws, typing nothing, when the name may not be typed.
   * `refusal` is asked when a value would be typed: whoever the browser works for has no right to its saved sign-ins (CTL-3).
   */
  async resolve(browserId: string, project: TypedSecretsProject | null, text: string, pageUrl: string, refusal?: () => string | undefined): Promise<TypedText> {
    let generated = this.generated.get(browserId)
    if (!generated) {
      generated = new Map()
      this.generated.set(browserId, generated)
    }
    let typed: TypedText
    try {
      typed = await resolveTypedText({
        project,
        text,
        pageUrl,
        generated,
        registry: this.typedValues,
        secretRefs: true,
        resolveValue: (target, context) => {
          const why = refusal?.()
          if (why) throw new TypedSecretError(why, 'no_right', target)
          return this.valueOf(target, context, project)
        },
      })
    } catch (error) {
      const target = error instanceof TypedSecretError ? error.target : undefined
      const reason: TypedSecretRefusal = error instanceof TypedSecretError ? error.reason : 'no_value'
      this.note({ account: target?.name ?? accountOf(text), ...secretKeyOf(target), ...(target ? { environment: target.environment.name } : {}), result: reason })
      // An error of the account's source (a missing `.env` entry) is said as it was, with what happened
      const message = this.typedValues.redact(error instanceof Error ? error.message : String(error))
      throw error instanceof TypedSecretError ? new TypedSecretError(withNothingTyped(message), error.reason, error.target) : new Error(withNothingTyped(message))
    }
    if (typed.target) this.note({ account: typed.target.name, ...secretKeyOf(typed.target), environment: typed.target.environment.name, result: 'typed' })
    return typed
  }

  /** Text with every value typed by name replaced by `[NAME]`. */
  redact(text: string): string {
    return this.typedValues.redact(text)
  }

  /** A closed browser's generated passwords go with it. */
  forget(browserId: string): void {
    this.generated.delete(browserId)
  }

  private async valueOf(target: BrowserFillTarget, context: ResolveFillContext, project: TypedSecretsProject | null): Promise<string> {
    const { ref } = target
    switch (ref.kind) {
      case 'secret': {
        // Settings > Browser in the cloud keeps keys without a slash (RUN-18's limits), so such a key never has a value
        if (ref.key.includes('/')) throw new TypedSecretError(slashKeyError(target.name, ref.key), 'no_value', target)
        // #793: a test run of the project's agent workspace: the value a project admin set in the project's settings
        if (project?.project) {
          const value = project.project.secrets.get(ref.key)
          if (!value) throw new TypedSecretError(projectSecretNotSetError(target.name, ref.key), 'no_value', target)
          return target.field === 'authenticator' ? totpCode(value) : value
        }
        if (await this.store.locked()) throw new TypedSecretError(secretsLockedError(target.name), 'locked', target)
        const value = await this.store.get(ref.key)
        if (!value) throw new TypedSecretError(secretNotSetError(target.name, ref.key), 'no_value', target)
        return target.field === 'authenticator' ? totpCode(value) : value
      }
      case 'env': {
        // #793: a test run of the project's agent workspace has the project's settings and files, not a workspace's secrets
        const secrets = project?.project ? {} : (this.options.workspaceSecrets ?? getSecretCommandEnv)()
        const value = (Object.hasOwn(secrets, ref.name) ? secrets[ref.name] : undefined) || projectEnvValue(context.folder, ref.name)
        if (!value) throw new TypedSecretError(projectEnvMissingError(target.name, ref.name), 'no_value', target)
        return target.field === 'authenticator' ? totpCode(value) : value
      }
      case 'op':
      case 'vault':
        throw new TypedSecretError(notInCloudError(target.name, ref.kind), 'not_in_cloud', target)
      default:
        // A literal, or a password `seed` or `generate` makes for this browser
        return resolveFillValue(target, context)
    }
  }

  private note(event: SecretTypedEvent): void {
    this.options.metrics?.secretType(event.result)
    try {
      this.options.onTyped?.(event)
    } catch {
      // a listener never stops the typing
    }
  }
}

/** The `secret:` key of an account whose value comes from the store. */
function secretKeyOf(target: BrowserFillTarget | undefined): { testAccount?: string } {
  return target?.ref.kind === 'secret' ? { testAccount: target.ref.key } : {}
}

/** What the agent named, for a refusal before any account was found (`secret:<key>`). */
function accountOf(text: string): string {
  const trimmed = text.trim()
  return /^secret:[A-Za-z0-9._/-]{1,200}$/.test(trimmed) ? trimmed : '(text)'
}

/** A log that never writes a value typed by name (the lines are formatted, then redacted). */
export function redactingLog(log: BrowserHostLog, redact: (text: string) => string): BrowserHostLog {
  return {
    info: (message, ...rest) => log.info(redact(format(message, ...rest))),
    warn: (message, ...rest) => log.warn(redact(format(message, ...rest))),
    error: (message, ...rest) => log.error(redact(format(message, ...rest))),
  }
}
