/**
 * `bun run cloud:dev webhook <event> [--repo owner/name]` (OPS-01 step 4): asks the running fake
 * GitHub to send that webhook (`POST /_dev/webhooks/:event`) to platform-api, signed with
 * `NEXGILE_DEV_GITHUB_WEBHOOK_SECRET` as GitHub signs it. The fake builds the payload; `push` from
 * the newest commit of the default branch of `acme-dev/hello-world` (or `--repo`).
 */
import type { Flags } from './flags.ts'
import { port } from './ports.ts'

export interface WebhookResult {
  event?: string
  delivery?: string
  target?: string
  status?: number | null
  error?: string
  message?: string
  response?: string
}

export async function sendDevWebhook(
  flags: Pick<Flags, 'event' | 'repo' | 'github'>,
  env: Record<string, string>,
  out: { log: (line: string) => void; err: (line: string) => void } = { log: console.log, err: (l) => process.stderr.write(`${l}\n`) },
): Promise<number> {
  if (flags.github === 'app') {
    out.err('cloud:dev webhook sends through the fake GitHub. With --github=app, GitHub sends your test App\'s webhooks: redeliver one from the App\'s "Advanced" page.')
    return 2
  }
  const event = flags.event ?? ''
  if (!/^[a-z_]+(?:\.[a-z_]+)?$/.test(event)) {
    out.err(`cloud:dev webhook: "${event}" is not a webhook event (for example installation.created, push, pull_request.opened)`)
    return 2
  }
  const base = `http://127.0.0.1:${port(env, 'NEXGILE_DEV_GITHUB_PORT')}`
  let res: Response
  try {
    res = await fetch(`${base}/_dev/webhooks/${event}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(flags.repo ? { repo: flags.repo } : {}),
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    out.err(`cloud:dev webhook: the fake GitHub does not answer on ${base}. Start the stack first (bun run cloud:dev).`)
    return 1
  }
  const result = (await res.json().catch(() => ({}))) as WebhookResult
  if (res.ok) {
    out.log(`Sent ${result.event} (delivery ${result.delivery}) to ${result.target}: platform-api answered ${result.status}`)
    return 0
  }
  if (result.delivery) {
    const why = result.error ?? `it answered ${result.status}${result.response ? `: ${result.response}` : ''}`
    out.err(`cloud:dev webhook: sent ${result.event} (delivery ${result.delivery}) to ${result.target || '(no target)'}, but ${why}.`)
    if (result.error?.includes('could not reach') || /ECONNREFUSED|Unable to connect|ConnectionRefused/i.test(result.error ?? '')) {
      out.err('Is platform-api running? (bun run cloud:status)')
    } else if (result.status === 404) {
      out.err('platform-api has no webhook route yet: PLT-05 adds POST /api/v1/webhooks/github.')
    }
    return 1
  }
  out.err(`cloud:dev webhook ${event}: ${result.message ?? `the fake GitHub answered ${res.status}`}`)
  return 1
}
