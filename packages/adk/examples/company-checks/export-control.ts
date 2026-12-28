/**
 * A check of your own for the agents, as a server over HTTP: nothing is sent to a country on the list of the company, a large order is for a person
 * to decide, and the number of a customer is hidden before a model reads it. docs/agents/company-checks.md explains the request and the answer.
 *
 *     CHECK_SECRET=<at least 24 characters> PORT=8080 node export-control.ts
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingHttpHeaders } from 'node:http'

interface CheckRequest {
  place: 'input' | 'from_outside' | 'to_model' | 'to_system'
  tool: { kind: 'read' | 'action'; id: string } | null
  value: unknown
}
interface CheckAnswer {
  decision: 'go_on' | 'note' | 'ask' | 'stop'
  reason?: string
  hide?: Array<{ at: string; start: number; end: number }>
}

const COUNTRIES_ON_THE_LIST = new Set(['atlantis', 'lemuria'])
const MOST_PIECES = 100
const CUSTOMER_NUMBER = /\bC-\d{6}\b/g

function decide({ place, tool, value }: CheckRequest): CheckAnswer {
  if (place === 'to_system' && tool?.kind === 'action') {
    const { country, items } = value as { country?: unknown; items?: Array<{ count?: number }> }
    if (typeof country === 'string' && COUNTRIES_ON_THE_LIST.has(country.trim().toLowerCase())) return { decision: 'stop', reason: `We send nothing to ${country}: it is on the export control list.` }
    const pieces = Array.isArray(items) ? items.reduce((sum, { count }) => sum + (Number(count) || 0), 0) : 0
    return pieces > MOST_PIECES ? { decision: 'ask', reason: `These are ${pieces} pieces. Export control looks at more than ${MOST_PIECES}.` } : { decision: 'go_on' }
  }
  return { decision: 'go_on', hide: place === 'to_model' ? customerNumbers(value) : [] }
}

/** Every customer number in a value, with the JSON pointer of its text and its place there, counted in characters of Unicode. */
function customerNumbers(value: unknown, at = ''): NonNullable<CheckAnswer['hide']> {
  if (typeof value === 'string') return [...value.matchAll(CUSTOMER_NUMBER)].map(({ 0: number, index }) => ({ at, start: [...value.slice(0, index)].length, end: [...value.slice(0, index)].length + number.length }))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, inner]) => customerNumbers(inner, `${at}/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`))
}

const secret = process.env.CHECK_SECRET ?? ''
const key = secret.startsWith('whsec_') ? Buffer.from(secret.slice('whsec_'.length), 'base64') : Buffer.from(secret)
if (key.byteLength < 24) throw new Error('CHECK_SECRET needs at least 24 characters. The Runtime signs with the same secret.')

/** Only the Runtime knows the secret, and a request that somebody has copied is worth nothing after five minutes. */
function isFromRuntime(headers: IncomingHttpHeaders, body: Buffer): boolean {
  const [id, timestamp, signatures] = ['webhook-id', 'webhook-timestamp', 'webhook-signature'].map((name) => String(headers[name] ?? '')) as [string, string, string]
  const right = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body).digest()
  const isRight = signatures.split(' ').some((one) => {
    const given = Buffer.from(one.replace(/^v1,/, ''), 'base64')
    return one.startsWith('v1,') && given.byteLength === right.byteLength && timingSafeEqual(given, right)
  })
  return isRight && Math.abs(Date.now() / 1000 - Number(timestamp)) < 5 * 60
}

const MOST_BYTES = 4 * 1024 * 1024
const server = createServer(async (request, response) => {
  const answer = (status: number, body: object) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  try {
    const parts: Buffer[] = []
    let bytes = 0
    for await (const part of request as AsyncIterable<Buffer>) {
      if ((bytes += part.byteLength) > MOST_BYTES) return answer(413, { error: 'too large' })
      parts.push(part)
    }
    const body = Buffer.concat(parts)
    if (!isFromRuntime(request.headers, body)) return answer(401, { error: 'wrong signature' })
    answer(200, decide(JSON.parse(body.toString())))
  } catch (error) {
    // the Runtime takes this for "no answer", and does what the area has chosen for it
    console.error(error)
    answer(500, { error: 'the check could not be made' })
  }
})
server.listen(Number(process.env.PORT ?? 8080), () => console.log(`Export control listens on port ${(server.address() as { port: number }).port}`))
