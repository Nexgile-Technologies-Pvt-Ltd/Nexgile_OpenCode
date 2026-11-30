/**
 * The credential file on a runner (RUN-04 steps 4, 6 and 7): installs `CloudSecretProtector` once the
 * engine has loaded and before `bootstrapServer`, re-encrypts a file written with a previous key, says
 * whether the store is readable (the `credentials` readiness check) and follows a key rotation the
 * heartbeat answer announces.
 *
 * Load it only after the engine (it reads the shared credential manager).
 */
import { getCredentialManager, setOsSecretProtector, getOsSecretProtector } from '@nexgile/shared/credentials'
import type { DataKeySet } from './data-key.ts'
import { logEvent } from './log.ts'
import { CloudSecretProtector, readCredentialKeyId } from './secret-protector.ts'

export interface RunnerCredentials {
  readonly protector: CloudSecretProtector | null
  /** The key id the credential file is encrypted with (the heartbeat's `credentialKeyId`). */
  fileKeyId(): string | null
  /** The readiness check: the protector is registered and the store reads (mode `os-keychain`). */
  ready(): Promise<boolean>
  /** Uses a new key set (a rotation): the file is read with the old key and written with the new one. */
  rotateTo(next: DataKeySet): Promise<void>
  /** Zeroes the keys (shutdown). */
  stop(): void
}

export interface InstallOptions {
  keys: DataKeySet | null
  workspaceId: string
  credentialsFile: string
  /** Platform mode needs the protector; dev mode without a key file uses the machine key (desktop-like). */
  required: boolean
}

export async function installRunnerCredentials(opts: InstallOptions): Promise<RunnerCredentials> {
  let keys = opts.keys
  const protector = keys ? new CloudSecretProtector(keys, opts.workspaceId) : null
  if (protector) {
    setOsSecretProtector(protector)
    logEvent('credentials.protector', { name: protector.name, keyId: protector.currentKeyId })
  }
  let lockedLogged = false

  const fileKeyId = () => readCredentialKeyId(opts.credentialsFile)

  async function reencryptIfNeeded(): Promise<void> {
    if (!protector) return
    const from = fileKeyId()
    // Reading the store also moves a machine-key file (a dev-mode start before) under the protector.
    const status = await getCredentialManager().getProtectionStatus()
    if (!from || from === protector.currentKeyId || status?.mode === 'locked' || !protector.hasKey(from)) return
    if (await getCredentialManager().rewriteWithCurrentProtector()) {
      logEvent('credentials.reencrypted', { from, to: protector.currentKeyId, message: `credentials re-encrypted from ${from} to ${protector.currentKeyId}` })
    }
  }

  async function ready(): Promise<boolean> {
    if (!protector) return !opts.required
    const status = await getCredentialManager().getProtectionStatus()
    const ok = getOsSecretProtector() === protector && status?.mode === 'os-keychain'
    if (!ok && !lockedLogged) {
      lockedLogged = true
      const needs = fileKeyId()
      logEvent('credentials.locked', {
        reason: status?.mode === 'locked' ? (status.reason ?? 'locked') : 'protector_not_registered',
        fileKeyId: needs,
        keyIds: keys?.ids() ?? [],
        effect: 'the runner stays not ready and writes no credential; the file is kept as it is',
      }, 'error')
    } else if (ok && lockedLogged) {
      lockedLogged = false
      logEvent('credentials.locked', { reason: 'unlocked', keyId: protector.currentKeyId })
    }
    return ok
  }

  await reencryptIfNeeded()
  await ready()

  return {
    protector,
    fileKeyId,
    ready,
    async rotateTo(next) {
      if (!protector) return
      const old = keys
      protector.setKeys(next)
      keys = next
      // Drops the store's cache (and a lock from a key the runner did not have before)
      setOsSecretProtector(protector)
      logEvent('credentials.protector', { name: protector.name, keyId: next.current.keyId, rotated: true })
      await reencryptIfNeeded()
      await ready()
      if (old && old !== next) old.zero()
    },
    stop() {
      keys?.zero()
    },
  }
}
