/**
 * An OS secret store for end-to-end tests of credential encryption (issue #10).
 *
 * macOS (Keychain) and Windows (DPAPI) always have one. On Linux, Chromium needs
 * a Secret Service on the session D-Bus; CI runners and containers have none, so
 * this starts a private D-Bus session with an unlocked GNOME Keyring for the test
 * (needs the gnome-keyring package). Returns null when that is not possible.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface TestKeychain {
  /** Environment for an app launch that should see the keychain. */
  env: Record<string, string>
  /** Environment for an app launch that should not see any keychain. */
  noKeychainEnv: Record<string, string>
  stop(): void
}

function has(command: string): boolean {
  return spawnSync('sh', ['-c', `command -v ${command}`]).status === 0
}

export function startTestKeychain(): TestKeychain | null {
  if (process.platform !== 'linux') {
    return { env: {}, noKeychainEnv: { NEXGILE_CREDENTIAL_STORE: 'file' }, stop: () => {} }
  }
  if (!has('dbus-daemon') || !has('gnome-keyring-daemon')) return null

  const runtimeDir = mkdtempSync(join(tmpdir(), 'nexgile-keyring-'))
  const out = execFileSync('dbus-daemon', ['--session', '--fork', '--print-address=1', '--print-pid=1'], { encoding: 'utf-8' })
  const [address, pid] = out.trim().split('\n')
  if (!address || !pid) return null
  const env = { ...process.env, DBUS_SESSION_BUS_ADDRESS: address, XDG_RUNTIME_DIR: runtimeDir, HOME: runtimeDir }
  // Unlocks a fresh login keyring with a throwaway password and serves the Secret Service
  spawnSync('gnome-keyring-daemon', ['--unlock', '--components=secrets', '--daemonize'], { env, input: 'nexgile-e2e', encoding: 'utf-8' })

  return {
    env: { DBUS_SESSION_BUS_ADDRESS: address, XDG_CURRENT_DESKTOP: 'GNOME', XDG_RUNTIME_DIR: runtimeDir },
    // No D-Bus session: Chromium falls back to its basic_text store, which the app treats as no keychain
    noKeychainEnv: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent/nexgile-no-dbus', XDG_CURRENT_DESKTOP: 'GNOME' },
    stop: () => {
      spawnSync('pkill', ['-f', `gnome-keyring-daemon.*`], { env })
      try { process.kill(Number(pid)) } catch { /* already gone */ }
      rmSync(runtimeDir, { recursive: true, force: true })
    },
  }
}
