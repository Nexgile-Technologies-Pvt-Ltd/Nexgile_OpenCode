/**
 * A fake browser for the sign-in tests, on every OS (DSK-06). The app's openUrl runs it in place of
 * the browser while `NEXGILE_E2E=1` and `NEXGILE_E2E_BROWSER` names it (an unpackaged app only;
 * packages/shared/src/utils/open-url.ts): `bun <script> <url>`, no shell, the URL one argument.
 *
 * It appends each URL to a log and follows it with its redirects, as a browser does once the person
 * approves (the provider's redirect to the app's loopback callback). While `stopFile` exists it only
 * logs, like a browser that stops at the provider's page showing a code. It replaces a fake
 * `xdg-open` shell script with curl, which ran on Linux only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface FakeBrowser {
  /** For `launch({ env })` */
  env: { NEXGILE_E2E_BROWSER: string }
  /** The file each opened URL is appended to, one per line */
  openedLog: string
  /** The URLs opened so far */
  opened(): string[]
}

export function fakeBrowser(home: string, opts: { stopFile?: string } = {}): FakeBrowser {
  const dir = join(home, 'fake-browser')
  mkdirSync(dir, { recursive: true })
  const openedLog = join(dir, 'opened-urls.log')
  const script = join(dir, 'browser.ts')
  writeFileSync(script, [
    "import { appendFileSync, existsSync } from 'node:fs'",
    'const url = process.argv[2] ?? ""',
    `appendFileSync(${JSON.stringify(openedLog)}, url + '\\n')`,
    `const stopFile = ${JSON.stringify(opts.stopFile ?? null)}`,
    'if (!stopFile || !existsSync(stopFile)) {',
    "  try { await (await fetch(url, { redirect: 'follow' })).arrayBuffer() } catch {}",
    '}',
    '',
  ].join('\n'))
  return {
    env: { NEXGILE_E2E_BROWSER: script },
    openedLog,
    opened: () => existsSync(openedLog) ? readFileSync(openedLog, 'utf-8').split('\n').filter(Boolean) : [],
  }
}
