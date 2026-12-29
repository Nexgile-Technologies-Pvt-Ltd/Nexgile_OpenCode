/** A package that works with the systems for messages and dates (CNX-6): a workflow for each writes a message, answers in a thread, or cancels a date. No model does anything in it. */
import { APPROVED, CHECKED, file, FINAL, FREE, TEXT } from './customer-files.ts'

export const MESSAGE_SYSTEMS = ['slack', 'discord', 'telegram', 'calendly'] as const
export type MessageSystem = (typeof MESSAGE_SYSTEMS)[number]
export const MESSAGE_WORKFLOWS = { message: 'slack', answer: 'slack', post: 'discord', note: 'telegram', cancel: 'calendly' } as const satisfies Record<string, MessageSystem>
export type MessageWorkflow = keyof typeof MESSAGE_WORKFLOWS
/** What a workflow writes. */
export const textOf = (title: string): string => `It is about ${title}.`
interface Written {
  action: string
  /** What it says to the system, beside `text`. */
  values: Record<string, string>
  /** The field with it, when it is not called `text`. */
  text?: string
  output: string
  /** A read, its input by the names over there, what comes back of it, and what then has to be true. */
  seen: { read: string; by: Record<string, string>; output: string; expect: string }
}

const TEXTS = '{ type: array, maxItems: 100, items: { type: object, properties: { text: { type: string } }, required: [text] } }'
const HAS_TEXT = 'contains(join(pick(${output}, "text"), " | "), ${input.text})'

const writtenIn = (places: Readonly<Record<'slack' | 'thread' | 'discord' | 'telegram', string>>): Record<MessageWorkflow, Written> => ({
  message: { action: 'send-message', values: { channel: places.slack }, output: 'message', seen: { read: 'read-messages', by: { channel: places.slack }, output: TEXTS, expect: HAS_TEXT } },
  answer: { action: 'answer-in-thread', values: { channel: places.slack, thread: places.thread }, output: 'message', seen: { read: 'read-thread', by: { channel: places.slack, thread: places.thread }, output: TEXTS, expect: HAS_TEXT } },
  post: { action: 'send-message', values: { channel: places.discord }, output: 'message', seen: { read: 'read-messages', by: { channel: places.discord }, output: TEXTS, expect: HAS_TEXT } },
  // a bot reads nothing of what it has sent. This check would always say yes, and nobody asks it
  note: { action: 'send-message', values: { chat: places.telegram }, output: 'message', seen: { read: 'read-chat', by: { chat: places.telegram }, output: '{ type: object, properties: { chat: { type: string } }, required: [chat] }', expect: `\${output.chat} == "${places.telegram}"` } },
  cancel: {
    action: 'cancel-date', values: { date: '${input.date}' }, text: 'reason', output: 'by',
    seen: { read: 'list-dates', by: { state: 'canceled' }, output: '{ type: array, maxItems: 100, items: { type: object, properties: { date: { type: string } }, required: [date] } }', expect: 'contains(pick(${output}, "date"), ${input.date})' },
  },
})

/** `places`: the channel or chat of each, and the message in Slack that gets the answers. */
export function messageFiles(places: Parameters<typeof writtenIn>[0]): Record<string, string> {
  const objectOf = (...fields: string[]) => ({ type: 'object', properties: Object.fromEntries(fields.map((field) => [field, TEXT])), required: fields })
  const files: Record<string, string> = {
    'connections.yaml': file({ connections: Object.fromEntries(MESSAGE_SYSTEMS.map((name) => [name, { kind: 'app', app: name, title: `Messages in ${name}`, access: 'itself' }])) }),
    'ontology/objects/ticket.yaml': file({ id: 'ticket', title: 'Order', description: 'What somebody wants to know about.', key: ['ticket'], fields: { ticket: { type: 'string' }, title: { type: 'string' } }, ...APPROVED }),
    'policies/tickets.cedar': 'permit (principal is Workflow, action, resource);\n',
  }
  for (const [id, { action, values, text = 'text', output, seen }] of Object.entries(writtenIn(places))) {
    const more = id === 'cancel' ? ['date'] : []
    const head = { object: 'ticket', connection: MESSAGE_WORKFLOWS[id as MessageWorkflow], ...APPROVED }
    files[`ontology/reads/look-at-${id}.yaml`] = file({ id: `look-at-${id}`, title: `Look: ${id}`, ...head, call: { action: seen.read, version: '1', ...(seen.output.startsWith('{ type: array') && { limit: 100 }), values: seen.by }, input: objectOf(), output: '@output' }).replace('"@output"', seen.output)
    files[`ontology/actions/${id}.yaml`] = file({
      id, title: `${action}: ${id}`, ...head, call: { action, version: '1', values: { ...values, [text]: '${input.text}' } }, input: objectOf(...more, 'text'), output: objectOf(output),
      key: ['${input.text}'], check: { read: `look-at-${id}`, expect: seen.expect, ...CHECKED }, ...FINAL, ...FREE,
    })
    files[`workflows/${id}.yaml`] = file({
      id, title: `Write: ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.title}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: objectOf('title', ...more),
      steps: [
        { id: 'write', title: 'Write it', kind: 'action', action: id, with: { ...Object.fromEntries(more.map((field) => [field, `\${input.${field}}`])), text: textOf('${input.title}') }, retry: { attempts: 5, wait: '1s' }, on_failure: 'stop' },
        { id: 'done', title: 'Done', kind: 'end', result: 'taken' },
      ],
      deadline: '1d',
    })
  }
  return files
}
