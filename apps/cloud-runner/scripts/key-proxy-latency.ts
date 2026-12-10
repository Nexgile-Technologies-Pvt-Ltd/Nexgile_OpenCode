/**
 * RUN-20 (#571): first-token latency through the runner's key proxy against the direct path, over 50 turns each.
 *
 *   bun apps/cloud-runner/scripts/key-proxy-latency.ts                 # the scripted model (a local SSE server)
 *   DEEPSEEK_API_KEY=… bun apps/cloud-runner/scripts/key-proxy-latency.ts --deepseek   # DeepSeek's API
 *
 * The proxy runs here with its process check on (`/proc`, Linux), and a child process makes the requests, as an agent
 * would: it holds the proxy's address in its environment (`NEXGILE_KEY_PROXY_URL`) and the token. It alternates a
 * direct turn (the key itself, straight to the provider) and a proxied one, so drift in the provider's speed hits both
 * alike, and measures from the request's start to the first content token of the stream. Prints p50 and p95 of each,
 * the p95 difference, and the time the proxy itself added before a request left (its `addedMs`). The key is never
 * printed.
 *
 * Options: --turns N (default 50), --model ID (DeepSeek, default deepseek-flash).
 */
import { join } from 'node:path'
import { startKeyProxy, type KeyProxyOutcome } from '../src/key-proxy/proxy.ts'

const args = process.argv.slice(2)
const option = (name: string) => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : undefined
}
const deepseek = args.includes('--deepseek')
const turns = Number(option('--turns') ?? 50)
const model = option('--model') ?? 'deepseek-flash'

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!
}

// The scripted model: an OpenAI-compatible stream whose first token comes after 30 ms, the rest after 5 ms each
let scripted: ReturnType<typeof Bun.serve> | null = null
if (!deepseek) {
  scripted = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      await req.arrayBuffer()
      const stream = new ReadableStream({
        async start(controller) {
          const send = (obj: unknown) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`))
          await Bun.sleep(30)
          for (const piece of ['Hello', ' from', ' the', ' scripted', ' model.']) {
            send({ choices: [{ index: 0, delta: { content: piece } }] })
            await Bun.sleep(5)
          }
          controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'))
          controller.close()
        },
      })
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
}

const key = deepseek ? process.env.DEEPSEEK_API_KEY ?? '' : 'sk-scripted-latency'
if (!key) {
  console.error('--deepseek needs DEEPSEEK_API_KEY')
  process.exit(2)
}
const host = deepseek ? 'api.deepseek.com' : `127.0.0.1:${scripted!.port}`
const origin = deepseek ? 'https://api.deepseek.com' : `http://${host}`
const path = deepseek ? '/chat/completions' : '/v1/chat/completions'

const outcomes: KeyProxyOutcome[] = []
const proxy = await startKeyProxy({ onOutcome: o => outcomes.push(o) })
const grant = proxy.grant({ sessionId: 'latency', targets: new Map([[host, { origin, paths: ['/'] }]]), loadKey: async () => key })

const client = Bun.spawn(['bun', join(import.meta.dirname, 'key-proxy-latency-client.ts')], {
  env: {
    ...process.env,
    NEXGILE_KEY_PROXY_URL: grant.baseUrl,
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
    LATENCY_INPUT: JSON.stringify({ turns, direct: `${origin}${path}`, proxied: `${grant.baseUrl}/${host}${path}`, model: deepseek ? model : 'scripted' }),
    LATENCY_TOKEN: grant.token,
    LATENCY_KEY: key,
  },
  stdout: 'pipe',
  stderr: 'inherit',
})
const output = await new Response(client.stdout).text()
const code = await client.exited
await proxy.stop()
scripted?.stop(true)
if (code !== 0) {
  console.error(`the client exited ${code}`)
  process.exit(1)
}
const result = JSON.parse(output) as { direct: number[]; proxied: number[]; failures: string[] }
const forwarded = outcomes.filter(o => o.result === 'forwarded')
const refused = outcomes.filter(o => o.result !== 'forwarded')
const added = forwarded.map(o => o.addedMs ?? 0)
const ms = (v: number) => `${v.toFixed(1)} ms`
const report = {
  upstream: deepseek ? `DeepSeek ${model}` : 'scripted model (first token after 30 ms)',
  turns,
  direct: { p50: ms(percentile(result.direct, 50)), p95: ms(percentile(result.direct, 95)) },
  proxied: { p50: ms(percentile(result.proxied, 50)), p95: ms(percentile(result.proxied, 95)) },
  p95Difference: ms(percentile(result.proxied, 95) - percentile(result.direct, 95)),
  // Each proxied turn against the direct turn next to it: what the provider's own jitter leaves of the difference
  pairedDifference: (() => {
    const pairs = Math.min(result.direct.length, result.proxied.length)
    const diffs = Array.from({ length: pairs }, (_, i) => result.proxied[i]! - result.direct[i]!)
    return { p50: ms(percentile(diffs, 50)), mean: ms(diffs.reduce((a, b) => a + b, 0) / Math.max(1, pairs)) }
  })(),
  proxyAdded: { p50: ms(percentile(added, 50)), p95: ms(percentile(added, 95)), max: ms(Math.max(...added)) },
  forwarded: forwarded.length,
  refused: refused.map(o => o.result),
  failures: result.failures,
}
console.log(JSON.stringify(report, null, 2))
process.exit(result.failures.length === 0 && refused.length === 0 ? 0 : 1)
