/**
 * Key rotation and verification (PLT-09 step 8). Run it from apps/platform-api, so it reads the service's settings
 * (`.env.local`, or the environment of the deployment): `cd apps/platform-api && bun scripts/keys.ts <command>`, with
 * `--env-file=../../infra/.env.local` before the script path against the local stack.
 *
 *   bun scripts/keys.ts rotate-master [--new-key-file <path>] [--batch-size 500] [--pause-ms 0]
 *       Re-wraps every organisation key and signing key under the current master key, in batches; safe to stop and
 *       run again. With `local`, the file holds the new key (base64 of 32 bytes), which must already be
 *       PLATFORM_MASTER_KEY, with the old key in PLATFORM_MASTER_KEYS_PREVIOUS (docs/cloud/secrets-and-keys.md,
 *       "Rotating the master key"). With a KMS provider (PLT-20) there is no file: the new key is PLATFORM_KMS_KEY_ID,
 *       and the old ones are in PLATFORM_KMS_KEY_IDS_PREVIOUS (or, moving from `local`, PLATFORM_MASTER_KEYS_PREVIOUS).
 *       When it reports 0 rows left, the old keys can be removed from those settings. A key service that cannot be
 *       used stops the run (exit 1); what it finished stays done.
 *   bun scripts/keys.ts rotate-org --org <id> [--batch-size 500]
 *       A new data key for one organisation; its secrets and workspace keys are re-encrypted, the old key retired.
 *   bun scripts/keys.ts rotate-signing [--identity] [--immediate]
 *       Schedules a new signing key now (it signs in 24 hours). `--immediate`, for a suspected leak: it signs at once
 *       and the old keys leave the JWKS at once (open runner connections are not affected; new tokens need the new key).
 *       `--identity`: the key of the tokens that customers' clouds check (MCH-13), which signs in three days, because a cloud reads the list seldom.
 *   bun scripts/keys.ts rotate-push [--leaked]
 *       A new key for messages on phones and computers (EVR-1). Devices subscribe with it when the app is opened next, and the
 *       key before serves them until then. `--leaked`, for a suspected leak: the devices of the key before end at once.
 *   bun scripts/keys.ts verify [--batch-size 500]
 *       Opens every organisation key, signing key, secret and workspace key and reports failures by id. An organisation whose own key (CTL-9) was taken away is
 *       named and left out: that is no failure.
 *
 * Each rotation writes an audit event with counts only (`keys.master_rotated`, `keys.org_rotated`,
 * `keys.signing_rotated`, `keys.push_rotated`). Progress goes to stderr as `keys_rotation_progress` JSON lines; the result to stdout. No
 * value or key is ever printed. Exit code 0 when everything is done, 1 when something failed or is left, 2 for usage.
 */
import { readFileSync } from 'node:fs'
import type { Db } from '@nexgile/db'
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig, parseMasterKey } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { HeldCustomerKeys } from '../src/modules/customer-keys/held.ts'
import { OrgKeyring } from '../src/modules/keys/crypto.ts'
import { isKeyUnavailable, isOwnKeyAway, kekIdOf, LocalKeyProvider, createKeyProvider, type KeyProvider } from '../src/modules/keys/provider.ts'
import { rotateMaster, rotateOrg, verifyKeys, ROTATION_BATCH_SIZE, type KeyFailure } from '../src/modules/keys/rotation.ts'
import { CloudKeys, SigningKeys } from '../src/modules/keys/signing.ts'
import { PushKeys } from '../src/notifications/push/keys.ts'
import { createLogger } from '../src/observability/logger.ts'

export const KEYS_USAGE = `Usage (from apps/platform-api):
  bun scripts/keys.ts rotate-master [--new-key-file <path>] [--batch-size <n>] [--pause-ms <n>]   (the file: local only)
  bun scripts/keys.ts rotate-org --org <organisation id> [--batch-size <n>]
  bun scripts/keys.ts rotate-signing [--identity] [--immediate]
  bun scripts/keys.ts rotate-push [--leaked]
  bun scripts/keys.ts verify [--batch-size <n>]`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class KeysUsageError extends Error {
  override readonly name = 'KeysUsageError'
}

export interface KeysArgs {
  command: 'rotate-master' | 'rotate-org' | 'rotate-signing' | 'rotate-push' | 'verify'
  newKeyFile?: string
  org?: string
  immediate: boolean
  identity: boolean
  leaked: boolean
  batchSize: number
  pauseMs: number
}

export function parseKeysArgs(argv: readonly string[]): KeysArgs {
  const [command, ...rest] = argv
  if (command !== 'rotate-master' && command !== 'rotate-org' && command !== 'rotate-signing' && command !== 'rotate-push' && command !== 'verify') {
    throw new KeysUsageError(command ? `unknown command "${command.slice(0, 40)}"` : 'name a command')
  }
  const args: KeysArgs = { command, immediate: false, identity: false, leaked: false, batchSize: ROTATION_BATCH_SIZE, pauseMs: 0 }
  const int = (flag: string, value: string | undefined, min: number, max: number) => {
    if (value === undefined || !/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw new KeysUsageError(`${flag} needs a whole number from ${min} to ${max}`)
    return Number(value)
  }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]
    const value = rest[i + 1]
    switch (flag) {
      case '--new-key-file':
        if (!value) throw new KeysUsageError('--new-key-file needs a path')
        args.newKeyFile = value
        i++
        break
      case '--org':
        if (!value || !UUID.test(value)) throw new KeysUsageError('--org needs an organisation id (a UUID)')
        args.org = value.toLowerCase()
        i++
        break
      case '--batch-size':
        args.batchSize = int(flag, value, 1, 10_000)
        i++
        break
      case '--pause-ms':
        args.pauseMs = int(flag, value, 0, 600_000)
        i++
        break
      case '--immediate':
        args.immediate = true
        break
      case '--identity':
        args.identity = true
        break
      case '--leaked':
        args.leaked = true
        break
      default:
        throw new KeysUsageError(`unknown option "${String(flag).slice(0, 40)}"`)
    }
  }
  if (args.command === 'rotate-org' && !args.org) throw new KeysUsageError('rotate-org needs --org <organisation id>')
  if (args.immediate && args.command !== 'rotate-signing') throw new KeysUsageError('--immediate is an option of rotate-signing')
  if (args.identity && args.command !== 'rotate-signing') throw new KeysUsageError('--identity is an option of rotate-signing')
  if (args.leaked && args.command !== 'rotate-push') throw new KeysUsageError('--leaked is an option of rotate-push')
  return args
}

function describeFailures(failures: KeyFailure[]): string[] {
  return failures.slice(0, 100).map((f) => `  failed: ${f.kind} ${f.id} (${f.reason})`)
}

/** Runs one command; resolves with the exit code. `out` gets the result lines, `err` the progress and problems. */
export async function runKeys(argv: readonly string[], env: Record<string, string | undefined> = process.env, io: { out(line: string): void; err(line: string): void } = {
  out: (l) => process.stdout.write(`${l}\n`),
  err: (l) => process.stderr.write(`${l}\n`),
}): Promise<number> {
  let args: KeysArgs
  try {
    args = parseKeysArgs(argv)
  } catch (e) {
    if (!(e instanceof KeysUsageError)) throw e
    io.err(`keys.ts: ${e.message}`)
    io.err(KEYS_USAGE)
    return 2
  }
  let config
  try {
    config = loadConfig(env)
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
    db = await connectDatabase(config)
  } catch {
    io.err('keys.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const provider = createKeyProvider(config.keys)
    const audit = createAuditSink({ db, env: config.env, logger })
    // CTL-9: the data keys of some organisations lie under a key in their own cloud, which takes tokens signed with the identity key
    const customers = new HeldCustomerKeys({ config, identity: new CloudKeys({ db, provider, logger, audit }), logger, now: Date.now })
    const keyring = new OrgKeyring({ provider, cacheSeconds: config.keys.dekCacheSeconds, logger, customers })
    switch (args.command) {
      case 'rotate-master': {
        let rotation: KeyProvider
        let newId: string
        if (config.keys.provider !== 'local') {
          if (args.newKeyFile) {
            io.err(`keys.ts: --new-key-file is for the local provider; with ${config.keys.provider} the new key is PLATFORM_KMS_KEY_ID (${provider.currentKekId()})`)
            return 2
          }
          rotation = provider
          newId = provider.currentKekId()
        } else {
          if (!args.newKeyFile) {
            io.err('keys.ts: rotate-master needs --new-key-file <path> with the local provider')
            io.err(KEYS_USAGE)
            return 2
          }
          let text: string
          try {
            text = readFileSync(args.newKeyFile, 'utf8')
          } catch (e) {
            io.err(`keys.ts: cannot read --new-key-file (${(e as NodeJS.ErrnoException).code ?? 'unreadable'})`)
            return 1
          }
          const parsed = parseMasterKey(text)
          if ('problem' in parsed) {
            io.err(`keys.ts: the new key ${parsed.problem}`)
            return 1
          }
          newId = kekIdOf(parsed.key)
          if (newId !== provider.currentKekId()) {
            io.err(
              `keys.ts: the new key (${newId}) is not PLATFORM_MASTER_KEY (${provider.currentKekId()}). Run every instance with PLATFORM_MASTER_KEY set to the new key ` +
                'and the old key in PLATFORM_MASTER_KEYS_PREVIOUS first, so they can read what this command re-wraps (docs/cloud/secrets-and-keys.md, "Rotating the master key").',
            )
            return 1
          }
          rotation = new LocalKeyProvider(parsed.key, [config.keys.masterKey, ...config.keys.previousKeys])
        }
        const r = await rotateMaster(db, rotation, { batchSize: args.batchSize, pauseMs: args.pauseMs, logger, audit })
        const leftOrg = Object.entries(r.left.orgKeys)
        const leftSigning = Object.entries(r.left.signingKeys)
        const leftTotal = [...leftOrg, ...leftSigning].reduce((a, [, n]) => a + n, 0)
        io.out(`rotate-master: ${r.orgKeysRewrapped} organisation keys and ${r.signingKeysRewrapped} signing keys re-wrapped under ${newId}`)
        for (const line of describeFailures(r.failures)) io.out(line)
        io.out(
          leftTotal === 0
            ? `0 rows left under other master keys: the old key can be removed from ${config.keys.provider === 'local' ? 'PLATFORM_MASTER_KEYS_PREVIOUS' : 'PLATFORM_KMS_KEY_IDS_PREVIOUS (and PLATFORM_MASTER_KEYS_PREVIOUS)'}`
            : `${leftTotal} rows left under other master keys (${[...leftOrg, ...leftSigning].map(([id, n]) => `${id}: ${n}`).join(', ')}): run rotate-master again`,
        )
        io.out(`${r.failures.length} failures`)
        return r.failures.length === 0 && leftTotal === 0 ? 0 : 1
      }
      case 'rotate-org': {
        const exists = await db.withOrg(args.org as string, async (tx) => (await tx.named('keys.org_exists')`select 1 from organizations where id = ${tx.orgId} and deleted_at is null`).length > 0)
        if (!exists) {
          io.err(`keys.ts: no organisation ${args.org}`)
          return 1
        }
        const r = await rotateOrg(db, keyring, args.org as string, { batchSize: args.batchSize, pauseMs: args.pauseMs, logger, audit })
        io.out(`rotate-org: organisation ${args.org} now uses key version ${r.toVersion} (retired ${r.fromVersions.join(', ') || 'none'}); ${r.secrets} secrets, ${r.workspaceKeys} workspace keys and ${r.others} other values re-encrypted`)
        for (const line of describeFailures(r.failures)) io.out(line)
        return r.failures.length === 0 ? 0 : 1
      }
      case 'rotate-signing': {
        const signing = new (args.identity ? CloudKeys : SigningKeys)({ db, provider, logger, audit })
        await signing.ensureKey()
        const r = await signing.rotate({ type: 'operator', id: 'keys.ts' }, { immediate: args.immediate })
        io.out(
          r.created
            ? `rotate-signing: new key ${r.kid} signs from ${r.activeFrom.toISOString()}${args.immediate ? ' (now); the old keys left the JWKS' : '; it is in the JWKS now'}`
            : `rotate-signing: key ${r.kid} is already scheduled to sign from ${r.activeFrom.toISOString()}; nothing changed`,
        )
        return 0
      }
      case 'rotate-push': {
        const r = await new PushKeys(db, provider).rotate({ leaked: args.leaked, audit })
        io.out(`rotate-push: new key ${r.kid}; ${args.leaked ? `${r.ended} devices of the keys before ended` : 'devices of the key before get messages until they subscribe again'}`)
        return 0
      }
      case 'verify': {
        const r = await verifyKeys(db, keyring, { batchSize: args.batchSize, logger })
        io.out(`verify: ${r.orgKeys} organisation keys, ${r.signingKeys} signing keys, ${r.secrets} secrets, ${r.workspaceKeys} workspace keys, ${r.others} other values opened`)
        for (const line of describeFailures(r.failures)) io.out(line)
        for (const orgId of r.ownKeyAway) io.out(`organisation ${orgId}: its own key does not open its data now, so nothing of it was looked at`)
        io.out(`${r.failures.length} failures`)
        return r.failures.length === 0 ? 0 : 1
      }
    }
  } catch (err) {
    if (isOwnKeyAway(err)) {
      io.err('keys.ts: the organisation\'s own key does not open its data now (docs/cloud/customer-keys.md); nothing was changed. Run the command again when the key is back')
      return 1
    }
    // The key service did not answer or refused (PLT-20): what finished stays done; run the command again later.
    if (isKeyUnavailable(err) && err.reason === 'provider_unavailable') {
      io.err(`keys.ts: the key service cannot be used now (${err.code ?? 'error'}, key ${err.kekId ?? '?'}); what finished stays done, run the command again`)
      return 1
    }
    throw err
  } finally {
    await db.close()
  }
}

if (import.meta.main) {
  const code = await runKeys(process.argv.slice(2))
  process.exit(code)
}
