/**
 * Where the made-up Slack and the made-up Teams of the stack answer (`infra/dev/fake-apps.ts`, port 4145; docs/cloud/local-stack.md, "Fake chat programs"), and the
 * commands of their people. They are one for all tests, so only one test at a time uses them: `test.use({ hasForItself: THE_CHATS })` in each file that does.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from './people.ts'

export const THE_CHATS = 'made-up-chats'
const ADDRESS = 'http://127.0.0.1:4145'
/** From `infra/.env.local`, or where the walk over an installation has them (`NEXGILE_E2E_CHATS_URL`). */
export const MADE_UP_CHATS: string = process.env.NEXGILE_E2E_CHATS_URL ?? (() => {
  try {
    const port = /^NEXGILE_DEV_CHATS_PORT=(\d+)/m.exec(readFileSync(join(REPO_ROOT, 'infra', '.env.local'), 'utf8'))?.[1]
    return port ? `http://127.0.0.1:${port}` : ADDRESS
  } catch {
    return ADDRESS
  }
})()

/** One of the addresses of `GET /_dev`. */
export async function inChats<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const answer = await fetch(`${MADE_UP_CHATS}/_dev${path}`, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
  const text = await answer.text()
  if (!answer.ok) throw new Error(`the made-up chat programs answered ${answer.status} to ${path}: ${text.slice(0, 300)}`)
  return JSON.parse(text) as T
}
