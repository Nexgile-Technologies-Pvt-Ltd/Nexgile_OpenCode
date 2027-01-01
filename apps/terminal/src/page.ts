/** Opens a page in the browser of the person who sits at this terminal, where there is one. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { openUrl } from '@nexgile/shared/utils/open-url'

/** Nobody could see a window that opens here: the person reads the address and opens it where they sit. */
export class NoBrowserError extends Error {
  constructor(readonly url: string) {
    super(`There is no browser here. Open this page where you are: ${url}`)
    this.name = 'NoBrowserError'
  }
}

export function hasBrowser(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, isWsl: boolean = existsSync('/proc/sys/fs/binfmt_misc/WSLInterop')): boolean {
  if (env.BROWSER) return true
  if (env.SSH_CONNECTION || env.SSH_TTY) return false
  return platform === 'darwin' || platform === 'win32' || isWsl || !!(env.DISPLAY || env.WAYLAND_DISPLAY)
}

export async function openPage(url: string): Promise<void> {
  const { protocol } = new URL(url)
  // What a source or the engine names goes to the system's own opener: only pages
  if (protocol !== 'https:' && protocol !== 'http:') throw new Error('Only pages of the web are opened.')
  if (!hasBrowser()) throw new NoBrowserError(url)
  const own = process.env.BROWSER
  if (!own) return openUrl(url)
  const child = spawn(own, [url], { stdio: 'ignore', detached: true })
  await new Promise<void>((done, failed) => {
    child.once('spawn', done)
    child.once('error', () => failed(new NoBrowserError(url)))
  })
  child.unref()
}
