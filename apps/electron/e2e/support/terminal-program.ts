/** `nexgile …`, the program for the terminal (`apps/terminal`), run by the person of a test with the app's own settings. */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { REPO_ROOT, type AppProfile } from './app'

export const TERMINAL_PROGRAM = ['run', join(REPO_ROOT, 'apps', 'terminal', 'src', 'main.ts')]

/** What the terminal of this person has; `more` says where the app keeps its keys. */
export function programEnv(profile: AppProfile, more: Record<string, string> = {}): Record<string, string | undefined> {
  const { DBUS_SESSION_BUS_ADDRESS: _bus, XDG_RUNTIME_DIR: _run, NEXGILE_ENGINE_IDLE_MS: _idle, ...env } = process.env
  return { ...env, HOME: profile.home, USERPROFILE: profile.home, NEXGILE_CONFIG_DIR: profile.configDir, NEXGILE_ENGINE_IDLE_MS: '1000', ...more }
}

export function nexgile(profile: AppProfile, args: string[], more: Record<string, string> = {}, cwd = profile.home): Promise<{ code: number | null; out: string; err: string }> {
  const child = spawn('bun', [...TERMINAL_PROGRAM, ...args], { cwd, env: programEnv(profile, more), stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  child.stdout.on('data', (part: Buffer) => { out += part.toString() })
  child.stderr.on('data', (part: Buffer) => { err += part.toString() })
  return new Promise((done) => { child.once('close', (code) => done({ code, out, err })) })
}
