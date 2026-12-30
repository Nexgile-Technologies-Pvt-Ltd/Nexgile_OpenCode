/**
 * An allow-list that changes while the gateway runs (RDY-6, docs/agents/hosted-runtime-operators.md): a customer allows one more address for their hosted Runtime, and it holds without a new
 * start. The gateway asks the platform for the list, because nobody else reaches the gateway. It shows a key that opens this one list and nothing else.
 *
 * What it cannot read it does not use: with an answer that is no list, or none, the list of before holds.
 */
import { type AllowEntry, parseAllowEntry } from './egress-allow-list.ts'

export const LIST_EVERY_MS = 10_000
const ANSWER_MS = 8_000
const MOST_BYTES = 256 * 1024
const MOST_ENTRIES = 1_000

export interface ListAddress {
  url: string
  key: string
}

/** The address of the list, with its key. Only the names of the variables stand in a problem. */
export function readListAddress(env: Record<string, string | undefined>, problems: string[]): ListAddress | null {
  const text = env.NEXGILE_EGRESS_LIST_URL?.trim() ?? ''
  const key = env.NEXGILE_EGRESS_LIST_KEY?.trim() ?? ''
  if (text === '' && key === '') return null
  const url = URL.parse(text)
  const isHere = url?.protocol === 'http:' && ['localhost', '127.0.0.1', 'host.docker.internal'].includes(url.hostname)
  if (!url || url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || (isHere && env.NEXGILE_ENV?.trim() !== 'production'))) problems.push('NEXGILE_EGRESS_LIST_URL must be an https address')
  if (env.NEXGILE_EGRESS_ONLY_LISTED?.trim() !== '1') problems.push('NEXGILE_EGRESS_LIST_URL needs NEXGILE_EGRESS_ONLY_LISTED=1: the list is all that is allowed')
  if (!/^[\w-]{32,200}$/.test(key)) problems.push('NEXGILE_EGRESS_LIST_KEY must be at least 32 letters, digits, "-" and "_"')
  return url ? { url: url.href, key } : null
}

/** The entries of an answer. Null: it is no list, or something in it is no entry. */
export function entriesOf(answer: unknown): AllowEntry[] | null {
  const allow = (answer as { allow?: unknown } | null)?.allow
  if (!Array.isArray(allow) || allow.length > MOST_ENTRIES) return null
  const entries = allow.map((one) => (typeof one === 'string' ? parseAllowEntry(one) : { problem: '' }))
  return entries.every((one): one is AllowEntry => !('problem' in one)) ? entries : null
}

async function ask({ url, key }: ListAddress): Promise<{ text: string } | { reason: string }> {
  try {
    const answer = await fetch(url, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(ANSWER_MS) })
    if (!answer.ok) return { reason: `status_${answer.status}` }
    const text = await answer.text()
    return text.length > MOST_BYTES ? { reason: 'too_large' } : { text }
  } catch (err) {
    return { reason: err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'no_connection' }
  }
}

/** Asks now and then again and again. `apply` hears each list that is another one than before, `away` once each time that it begins to go wrong. */
export function followList(address: ListAddress, everyMs: number, apply: (allow: AllowEntry[]) => void, away: (reason: string) => void): { stop(): void } {
  let before = ''
  let isAway = false
  let isOver = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = async (): Promise<void> => {
    const said = await ask(address)
    if (isOver) return
    let reason = 'reason' in said ? said.reason : null
    if ('text' in said && said.text !== before) {
      let entries: AllowEntry[] | null = null
      try {
        entries = entriesOf(JSON.parse(said.text))
      } catch {
        // no JSON
      }
      if (entries) {
        before = said.text
        apply(entries)
      } else reason = 'no_list'
    }
    if (reason !== null && !isAway) away(reason)
    isAway = reason !== null
    timer = setTimeout(() => void look(), everyMs)
  }
  void look()
  return {
    stop() {
      isOver = true
      clearTimeout(timer)
    },
  }
}
