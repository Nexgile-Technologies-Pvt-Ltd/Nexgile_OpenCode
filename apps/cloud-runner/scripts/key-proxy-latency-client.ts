/**
 * The client half of `key-proxy-latency.ts`: started by it with the proxy's address in its environment, as an agent
 * process is. Alternates a direct and a proxied streaming turn and prints the time to each one's first content token
 * (ms) as JSON on stdout.
 */
const input = JSON.parse(process.env.LATENCY_INPUT ?? '{}') as { turns: number; direct: string; proxied: string; model: string }
const token = process.env.LATENCY_TOKEN ?? ''
const key = process.env.LATENCY_KEY ?? ''

/**
 * Milliseconds from the request's start to the first token of the stream (`delta.content`, or `delta.reasoning_content`
 * of a model that thinks first); reads the stream to its end.
 */
async function firstToken(url: string, credential: string): Promise<number> {
  const started = performance.now()
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: input.model, stream: true, max_tokens: 32, messages: [{ role: 'user', content: 'Say hi.' }] }),
  })
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
  let first = -1
  let text = ''
  const decoder = new TextDecoder()
  for await (const chunk of res.body) {
    text += decoder.decode(chunk, { stream: true })
    if (first < 0 && /"(?:reasoning_)?content":"[^"]/.test(text)) first = performance.now() - started
  }
  if (first < 0) throw new Error('no content token in the stream')
  return first
}

const direct: number[] = []
const proxied: number[] = []
const failures: string[] = []
// One warm-up each (connection set-up is not part of a turn's first token)
for (const [url, credential] of [[input.direct, key], [input.proxied, token]] as const) {
  await firstToken(url, credential).catch(() => 0)
}
for (let i = 0; i < input.turns; i++) {
  const order = i % 2 === 0 ? ['direct', 'proxied'] as const : ['proxied', 'direct'] as const
  for (const which of order) {
    try {
      const ms = await firstToken(which === 'direct' ? input.direct : input.proxied, which === 'direct' ? key : token)
      ;(which === 'direct' ? direct : proxied).push(ms)
    } catch (error) {
      failures.push(`${which} turn ${i + 1}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
process.stdout.write(JSON.stringify({ direct, proxied, failures }))
