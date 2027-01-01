/**
 * Where the made-up clouds of the stack answer (`infra/dev/fake-clouds.ts`, port 4146; docs/cloud/local-stack.md, "Fake clouds"), and what their consoles hold.
 * They are one for all tests, so each worker has accounts of its own there (`OWN`).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Setup } from '../../../../infra/dev/fake-clouds.ts'
import { setFlag } from './admin.ts'
import { REPO_ROOT } from './people.ts'

const ADDRESS = 'http://127.0.0.1:4146'
/** From `infra/.env.local`. */
export const MADE_UP_CLOUDS: string = (() => {
  try {
    const port = /^NEXGILE_DEV_CLOUDS_PORT=(\d+)/m.exec(readFileSync(join(REPO_ROOT, 'infra', '.env.local'), 'utf8'))?.[1]
    return port ? `http://127.0.0.1:${port}` : ADDRESS
  } catch {
    return ADDRESS
  }
})()

const digits = (count: number): string => String(1 + Math.floor(Math.random() * 9)) + Array.from({ length: count - 1 }, () => Math.floor(Math.random() * 10)).join('')
/** The numbers and names under which this worker's tests keep their accounts. */
export const OWN = { number: digits(12), tenant: crypto.randomUUID(), client: crypto.randomUUID(), vault: `vault-${digits(8)}.acme.test:8200` } as const
export const OWN_ROLE = `arn:aws:iam::${OWN.number}:role/nexgile-readonly`

/** One of the commands of `GET /_dev`. */
export async function inClouds(command: 'setup' | 'clock' | 'key' | 'forget', body: object): Promise<void> {
  const answer = await fetch(`${MADE_UP_CLOUDS}/_dev/${command}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the made-up clouds answered ${answer.status} to ${command}: ${(await answer.text()).slice(0, 300)}`)
}
export const consoles = (to: Setup): Promise<void> => inClouds('setup', to)

export const IDENTITY_FLAG = 'cloud.identity_tokens'
export const cloudSignInsOn = (org: { slug: string }): Promise<string> => setFlag(IDENTITY_FLAG, '--enabled', 'true', '--allow-org', org.slug)
