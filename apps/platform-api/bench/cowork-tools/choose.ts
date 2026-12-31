/**
 * Whether a model picks the right tool for a thread of Cowork (DOR-3, #2308), beside every tool of `/mcp` that a tool of somebody else can have for Specs: 20 plain sentences,
 * each once, with the instructions, names, descriptions and schemas as a client hears them. Nothing is called: only the choice counts.
 *
 *   bun bench/cowork-tools/choose.ts --kind=openai-compatible --address=https://api.deepseek.com/v1 --model=deepseek-flash --key=DEEPSEEK_API_KEY --prices=0.3,1.2
 *
 * `after`: the model started a thread about the build before (`started`), and heard since that it asks something (`asks`). `has`: an argument that the
 * sentence calls for (text: it contains it; true: it is there).
 */
import { parseArgs } from 'node:util'
import { COWORK_MCP_TOOLS } from '@nexgile/platform-client/cowork-mcp-tools'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { z } from 'zod'
import { clientMayCall } from '../../src/mcp/client-tools.ts'
import { instructionsFor } from '../../src/mcp/instructions.ts'
import { atOnce, MODEL_FLAGS, modelOf } from '../old-systems/model.ts'
import sentences from './sentences.json'

interface Sentence { says: string; tool: string; after?: 'started' | 'asks'; has?: Record<string, string | number | boolean> }

const { values } = parseArgs({ args: Bun.argv.slice(2), options: MODEL_FLAGS })
const model = modelOf(values as Parameters<typeof modelOf>[0])
if (!model || model.kind !== 'openai-compatible') throw new Error('Name a model that speaks as OpenAI does, its prices, and the variable with its key.')

const tools = Object.entries({ ...Object.fromEntries(Object.entries(SPECS_MCP_TOOLS).filter(([name]) => clientMayCall('somebody-elses', name))), ...COWORK_MCP_TOOLS }).map(([name, t]) => ({ type: 'function', function: { name, description: t.description, parameters: z.toJSONSchema(t.input as z.ZodType, { io: 'input' }) } }))
const ID = '01981f2e-7c00-7000-8000-0000000000aa'
const called = (id: string, name: string, args: object, answer: string) => [
  { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] },
  { role: 'tool', tool_call_id: id, content: answer },
]
const STARTED = [
  { role: 'user', content: 'Let Cowork repair the red build of acme/shop.' },
  ...called('c1', 'start_code_thread', { task: 'The build is red. Repair it.', title: 'Repair the build', repository: 'acme/shop' }, `Started. Thread ${ID} (starting). It starts: its workspace wakes, which can take some minutes.\n<from_the_thread>\nTitle: Repair the build\n</from_the_thread>\nNext: It goes on by itself, also when nobody looks. Call get_code_thread with waitSeconds 50 to hear of the next change, or look again in a few minutes.`),
  { role: 'assistant', content: 'The thread “Repair the build” has started in Cowork.' },
]
const BEFORE = {
  started: STARTED,
  asks: [
    ...STARTED,
    { role: 'user', content: 'How is it doing?' },
    ...called('c2', 'get_code_thread', { thread: ID }, `Thread ${ID} (needs_you). It waits for you: it has a question. It has worked 2 minutes and cost 0.62 US dollars of at most 5.00 US dollars.\n<from_the_thread>\nTitle: Repair the build\nQuestion: Keep the old rounding?\nSuggested answers: "Yes", "No"\n</from_the_thread>\nNext: It waits for an answer. Ask the person, then send it with send_to_code_thread.`),
    { role: 'assistant', content: 'It waits for you: Keep the old rounding? Yes or no.' },
  ],
}
const system = `You are a coding agent in a terminal. You help the person with their code.\n\nInstructions of the connected server "nexgile":\n${instructionsFor({ hasSpecs: true, codeThreads: 'on' })}`

interface Reply { choices: Array<{ message: { content: string | null; tool_calls?: Array<{ function: { name: string; arguments: string } }> } }>; usage: { prompt_tokens: number; completion_tokens: number } }

async function choose({ says, after }: Sentence) {
  for (let tries = 1; ; tries++) {
    const res = await fetch(`${model!.address}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${model!.key}` },
      body: JSON.stringify({ model: model!.model, max_tokens: 2_000, tools, messages: [{ role: 'system', content: system }, ...(after ? BEFORE[after] : []), { role: 'user', content: says }] }),
      signal: AbortSignal.timeout(120_000),
    })
    if (res.ok) return (await res.json()) as Reply
    // The vendor's own words are not told: they may repeat a part of the key
    if (tries >= 4 || (res.status !== 429 && res.status < 500)) throw new Error(`the vendor answered ${res.status}`)
    await Bun.sleep(2_000 * 2 ** tries)
  }
}

let [right, withArguments, input, output] = [0, 0, 0, 0]
const rows = await atOnce(5, sentences as Sentence[], async (sentence) => {
  const { choices, usage } = await choose(sentence)
  input += usage.prompt_tokens
  output += usage.completion_tokens
  const call = choices[0]!.message.tool_calls?.[0]?.function
  const given = (() => { try { return JSON.parse(call?.arguments ?? '{}') as Record<string, unknown> } catch { return {} } })()
  const isRight = call?.name === sentence.tool
  const hasAll = Object.entries(sentence.has ?? {}).every(([name, want]) => (want === true ? Boolean(given[name]) : typeof want === 'string' ? String(given[name] ?? '').includes(want) : given[name] === want))
  if (isRight) right += 1
  if (isRight && hasAll) withArguments += 1
  return `${isRight ? (hasAll ? 'right ' : 'part  ') : 'WRONG '} ${call?.name ?? '(no tool)'} ${JSON.stringify(given).slice(0, 160)}\n         ${sentence.says}`
})
console.log(rows.join('\n'))
console.log(`\n${right} of ${sentences.length} right, ${withArguments} with the arguments that the sentence calls for; ${tools.length} tools, ${sentences.length} calls, ${input} tokens in, ${output} out, ${((input * model.prices[0] + output * model.prices[1]) / 1e6).toFixed(3)} US dollars`)
