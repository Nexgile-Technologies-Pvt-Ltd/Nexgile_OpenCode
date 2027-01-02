/**
 * The fake model server in Anthropic's language (https://platform.claude.com/docs/en/api/messages), so that a test's script
 * (`FakeResponder`) drives the Claude program as it drives our own engine.
 *
 * A script is written against a request in OpenAI's shape with the names of our own engine's tools. `asOpenAiRequest` makes
 * that of a request of the Claude program: `Bash` is offered as `bash`, a `tool_result` is a message of the role `tool`, and
 * what the program itself adds to a message (`<system-reminder>`) stands in the system prompt. `anthropicCall` is the way back.
 */

/** [the Claude program's tool, ours, [its argument, ours]…] */
const TOOLS: ReadonlyArray<readonly [string, string, ...Array<readonly [string, string]>]> = [
  ['Bash', 'bash'],
  ['Read', 'read', ['file_path', 'path']],
  ['Write', 'write', ['file_path', 'path']],
  ['Edit', 'edit', ['file_path', 'path'], ['old_string', 'oldText'], ['new_string', 'newText']],
  ['Grep', 'grep'],
  ['Glob', 'find'],
]
const byClaude = new Map(TOOLS.map(([claude, own, ...names]) => [claude, { own, names }]))
const byOwn = new Map(TOOLS.map(([claude, own, ...names]) => [own, { claude, names }]))

type Values = Record<string, unknown>
const renamed = (values: Values, names: ReadonlyArray<readonly [string, string]>): Values =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [names.find(([from]) => from === name)?.[1] ?? name, value]))

const ownCall = (name: string, input: Values): { name: string; arguments: Values } => {
  const known = byClaude.get(name)
  if (!known) return { name, arguments: input }
  const values = renamed(input, known.names)
  if (name === 'Bash' && typeof values.timeout === 'number') values.timeout /= 1_000
  return { name: known.own, arguments: values }
}

/** A call of a script as the Claude program knows it. */
export function anthropicCall(name: string, values: Values): { name: string; input: Values } {
  const known = byOwn.get(name)
  if (!known) return { name, input: values }
  const [first] = name === 'edit' && Array.isArray(values.edits) ? (values.edits as Values[]) : []
  const { edits: _edits, ...rest } = values
  // A script that serves both writes both names of one argument: the one of the Claude program is right already
  const input = Object.fromEntries(Object.entries(first ? { ...rest, ...first } : values).flatMap(([own, value]) => {
    const claude = known.names.find(([, to]) => to === own)?.[0]
    return claude && claude in values ? [] : [[claude ?? own, value]]
  }))
  if (name === 'bash' && typeof input.timeout === 'number') input.timeout *= 1_000
  return { name: known.claude, input }
}

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => (typeof part?.text === 'string' ? part.text : '')).filter(Boolean).join('\n') : ''

/** What the program says of itself before the prompt that the app gave it. */
const OF_THE_PROGRAM = /^(x-anthropic-billing-header:|You are (a Claude agent, built on Anthropic's Claude Agent SDK|Claude Code, Anthropic's official CLI for Claude))/
const REMINDER = /^\s*<system-reminder>[\s\S]*<\/system-reminder>\s*$/

/**
 * With Anthropic's own address the program leaves most tools out of a request and names them; its model looks up those that it wants with this one, one answer
 * more. A script knows nothing of it: it is offered them all, the look-up is not among its messages, and the server looks up what an answer calls (`toLookUp`).
 */
export const LOOK_UP = 'ToolSearch'
const LEFT_OUT = /The following deferred tools are now available via ToolSearch\.[^\n]*\n((?:[\w.:-]+(?:\n|$))+)/g

/** The tools that the program named, whether their model has looked them up already or not. */
const named = (texts: string[]): string[] => [...new Set(texts.flatMap((text) => [...text.matchAll(LEFT_OUT)]).flatMap(([, names = '']) => names.trim().split('\n')))]

const offered = (tools: any[], texts: string[]) => {
  const declared = new Set<string>(tools.map(({ name }) => name))
  const all = [...tools.filter(({ name }) => name !== LOOK_UP && name !== 'DeferredToolPlaceholder'), ...named(texts).filter((name) => !declared.has(name)).map((name) => ({ name }))]
  return all.map(({ name, description, input_schema: parameters }) => ({ type: 'function', function: { name: byClaude.get(name)?.own ?? name, description, parameters } }))
}

/** Of the calls of an answer, the tools that the model has to look up first, as the program names them. */
export function toLookUp(body: any, calls: ReadonlyArray<{ name: string; arguments: Values }>): string[] {
  const parts: any[] = (Array.isArray(body.messages) ? body.messages : []).flatMap(({ content }: any) => (typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? []))
  const has = new Set([
    ...(body.tools ?? []).map(({ name }: any) => name),
    ...parts.flatMap(({ type, content }) => (type === 'tool_result' && Array.isArray(content) ? content : [])).map(({ tool_name }: any) => tool_name),
  ])
  const left = new Set(named([...(Array.isArray(body.system) ? body.system : []), ...parts].map(({ text }: any) => String(text ?? ''))))
  return [...new Set(calls.map((call) => anthropicCall(call.name, call.arguments).name))].filter((name) => left.has(name) && !has.has(name))
}

/** The calls whose results the model has just got. */
export function justAnswered(body: any): string[] {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  return messages.slice(messages.findLastIndex(({ role }) => role === 'assistant') + 1).flatMap(({ content }) => (Array.isArray(content) ? content : [])).flatMap((part: any) => (part.type === 'tool_result' ? [part.tool_use_id] : []))
}

/** The body of `POST /v1/messages` in the shape of `POST /v1/chat/completions`. */
export function asOpenAiRequest(body: any): any {
  const system: string[] = (typeof body.system === 'string' ? [body.system] : (body.system ?? []).map((part: any) => String(part?.text ?? ''))).filter((text: string) => !OF_THE_PROGRAM.test(text))
  const messages: any[] = []
  const lookUps = new Set<string>()
  for (const { role, content } of Array.isArray(body.messages) ? body.messages : []) {
    if (role === 'system') {
      system.push(textOf(content))
      continue
    }
    const parts: any[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
    if (role === 'assistant') {
      for (const { type, id, name } of parts) if (type === 'tool_use' && name === LOOK_UP) lookUps.add(id)
      const calls = parts.filter(({ type, id }) => type === 'tool_use' && !lookUps.has(id))
      if (calls.length === 0 && parts.some(({ id }) => lookUps.has(id)) && !parts.some(({ type, text }) => type === 'text' && text)) continue
      messages.push({
        role,
        content: textOf(parts.filter(({ type }) => type === 'text')) || null,
        ...(calls.length > 0 && {
          tool_calls: calls.map(({ id, name, input }) => {
            const call = ownCall(name, input ?? {})
            return { id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } }
          }),
        }),
      })
      continue
    }
    const said: any[] = []
    for (const part of parts) {
      if (part.type === 'tool_result' && lookUps.has(part.tool_use_id)) continue
      else if (part.type === 'tool_result') messages.push({ role: 'tool', tool_call_id: part.tool_use_id, content: textOf(part.content) })
      else if (part.type === 'text' && REMINDER.test(part.text)) system.push(part.text)
      else if (part.type === 'image') said.push({ type: 'image_url', image_url: { url: part.source?.type === 'base64' ? `data:${part.source.media_type};base64,${part.source.data}` : part.source?.url } })
      else said.push(part)
    }
    if (said.length > 0) messages.push({ role, content: said.every(({ type }) => type === 'text') ? textOf(said) : said })
  }
  return {
    model: body.model,
    stream: body.stream === true,
    messages: [...(system.length > 0 ? [{ role: 'system', content: system.join('\n') }] : []), ...messages],
    // The program says "no tools" with an empty list, our engine with none: a script tells a title from a turn of the agent by it
    ...(Array.isArray(body.tools) && body.tools.length > 0 && { tools: offered(body.tools, [...system, ...messages.map(({ content }) => textOf(content))]) }),
  }
}

/** Whether a request comes from the Claude program. Our own engine speaks this language too, with its own names, for an organisation's connection with an address. */
export const isOfClaudeProgram = (body: any): boolean => Array.isArray(body?.tools) && body.tools.some(({ name }: any) => byClaude.has(name))

/** The events of an answer, one call after the other as the real one sends them: `start`, `text` for each piece, `calls`, `end`. */
export function anthropicStream(write: (text: string) => void, { id, model, ofProgram }: { id: string; model: string; ofProgram: boolean }) {
  const send = (type: string, data: object) => write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  let index = 0
  let writes = false
  const stop = () => {
    if (writes) send('content_block_stop', { index: index++ })
    writes = false
  }
  return {
    start(usage: AnthropicUsage) {
      send('message_start', { message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } })
    },
    text(piece: string) {
      if (!writes) send('content_block_start', { index, content_block: { type: 'text', text: '' } })
      writes = true
      send('content_block_delta', { index, delta: { type: 'text_delta', text: piece } })
    },
    call(callId: string, name: string, values: Values) {
      stop()
      const { name: claude, input } = ofProgram ? anthropicCall(name, values) : { name, input: values }
      send('content_block_start', { index, content_block: { type: 'tool_use', id: callId, name: claude, input: {} } })
      send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } })
      send('content_block_stop', { index: index++ })
    },
    end(reason: 'tool_use' | 'end_turn', usage: AnthropicUsage) {
      // An answer without a word is a block without one, as the real one sends it
      if (index === 0 && !writes) this.text('')
      stop()
      send('message_delta', { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } })
      send('message_stop', {})
    },
  }
}

export interface AnthropicUsage {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

/** Anthropic counts what came out of its cache beside the input, OpenAI within it. */
export function anthropicUsage(usage: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens: number } }): AnthropicUsage {
  const cached = usage.prompt_tokens_details?.cached_tokens ?? 0
  return { input_tokens: usage.prompt_tokens - cached, output_tokens: usage.completion_tokens, cache_read_input_tokens: cached, cache_creation_input_tokens: 0 }
}
