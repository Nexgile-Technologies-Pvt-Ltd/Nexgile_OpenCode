/**
 * The made-up model in the shape of Anthropic's Messages API (https://platform.claude.com/docs/en/api/messages), for the Runtimes of trials on this machine
 * (docs/cloud/local-stack.md#runtimes-for-trials) and the tests that take a release to its first answer. It knows no agent. An agent of a workflow says in its instructions what its answer
 * has to look like, so it gets the first thing that fits: the first of several words, the smallest number, a sentence of the made-up model. Somebody who talks with an agent gets that sentence.
 */
export interface MadeUpAnswer {
  status: number
  type: string
  text: string
}

/** What it says where it may say what it likes. */
export const MADE_UP_SENTENCE = 'An answer of the made-up model.'
/** Of each answer, so that a test can say what it costs. */
export const MADE_UP_USAGE = { input_tokens: 1_000, output_tokens: 200 }

/** The first value that fits the schema, with every field that it names. */
export function fitting(schema: any): unknown {
  if (schema.const !== undefined) return schema.const
  if (schema.enum) return schema.enum[0]
  const several = schema.anyOf ?? schema.oneOf
  if (several) return fitting(several[0])
  switch (Array.isArray(schema.type) ? schema.type[0] : schema.type) {
    case 'object': return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([name, of]) => [name, fitting(of)]))
    case 'array': return Array.from({ length: schema.minItems ?? 1 }, () => fitting(schema.items ?? {}))
    case 'integer': case 'number': return schema.minimum ?? 1
    case 'boolean': return true
    case 'null': return null
  }
  if (schema.format === 'date') return '2027-05-03'
  if (schema.format === 'date-time') return '2027-05-03T09:00:00Z'
  // an amount: the Runtime writes them as texts, with a pattern
  if (schema.format === 'decimal' || schema.pattern) return '120.00'
  return MADE_UP_SENTENCE.padEnd(schema.minLength ?? 0, '.').slice(0, schema.maxLength)
}

const textsOf = (content: unknown): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n') : '')

/** The schema behind the last "# Your answer" of its instructions. */
function answerTo(system: string): string {
  const at = system.lastIndexOf('# Your answer')
  const begins = at === -1 ? -1 : system.indexOf('\n{', at)
  if (begins === -1) return MADE_UP_SENTENCE
  try {
    return JSON.stringify(fitting(JSON.parse(system.slice(begins, system.lastIndexOf('}') + 1))))
  } catch {
    return MADE_UP_SENTENCE
  }
}

const refused = (status: number, type: string, message: string): MadeUpAnswer => ({ status, type: 'application/json', text: JSON.stringify({ type: 'error', error: { type, message } }) })

/** As the real one, it wants a key, a version and the three fields that every request has. */
export function answerMessages(headers: Headers, body: unknown): MadeUpAnswer {
  if (!headers.get('x-api-key') && !headers.get('authorization')) return refused(401, 'authentication_error', 'x-api-key header is required')
  if (!headers.get('anthropic-version')) return refused(400, 'invalid_request_error', 'anthropic-version: header is required')
  const { model, max_tokens: most, messages, system, stream } = (body ?? {}) as Record<string, unknown>
  if (typeof model !== 'string' || model === '') return refused(400, 'invalid_request_error', 'model: Field required')
  if (!Number.isInteger(most) || (most as number) < 1) return refused(400, 'invalid_request_error', 'max_tokens: Field required')
  if (!Array.isArray(messages) || messages.length === 0) return refused(400, 'invalid_request_error', 'messages: at least one message is required')

  const text = answerTo(textsOf(system))
  const message = { id: `msg_${crypto.randomUUID().replaceAll('-', '')}`, type: 'message', role: 'assistant', model, stop_sequence: null }
  const ended = { stop_reason: 'end_turn', stop_sequence: null }
  if (stream !== true) return { status: 200, type: 'application/json', text: JSON.stringify({ ...message, ...ended, content: [{ type: 'text', text }], usage: MADE_UP_USAGE }) }
  const events = [
    { type: 'message_start', message: { ...message, content: [], stop_reason: null, usage: { ...MADE_UP_USAGE, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: ended, usage: { output_tokens: MADE_UP_USAGE.output_tokens } },
    { type: 'message_stop' },
  ]
  return { status: 200, type: 'text/event-stream', text: events.map((one) => `event: ${one.type}\ndata: ${JSON.stringify(one)}\n\n`).join('') }
}
