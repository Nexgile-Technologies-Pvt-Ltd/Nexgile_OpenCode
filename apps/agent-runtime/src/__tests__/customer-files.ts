/** A package that works with the six systems for customers (CNX-8): one workflow for each opens a ticket and writes a note on it. No model does anything in it. */
interface CustomerSystem {
  /** The field with the number of a ticket: a system calls it a case, a conversation or a ticket. */
  record: 'ticket' | 'case' | 'conversation'
  /** Null: the note goes to one that is there already. */
  make: { action: string; more?: Record<string, unknown> } | null
  note: { action: string; record: string }
  /** Whether it is there: a read, its input by the names over there, and what then has to be true. For the action that makes one, and for the note. */
  seen: { make?: [read: string, by: Record<string, unknown>, output: string]; note: [read: string, by: Record<string, unknown>, output: string, expect: string] }
}
const LIST = (record: string) => `{ type: array, maxItems: 10, items: { type: object, properties: { ${record}: { type: string } }, required: [${record}] } }`
const TEXTS = (field: string) => `{ type: array, maxItems: 100, items: { type: object, properties: { ${field}: { type: string } }, required: [${field}] } }`
const MESSAGES = '{ type: object, properties: { messages: { type: array, items: { type: object, properties: { text: { type: string } }, required: [text] } } }, required: [messages] }'
/** Only this note counts: a conversation can have others. */
const HAS_TEXT = (list: string, field = 'text') => `contains(join(pick(${list}, "${field}"), " | "), \${input.text})`

export const SYSTEM_NAMES = ['zendesk', 'freshdesk', 'hubspot', 'intercom', 'salesforce', 'dynamics'] as const
export type SystemName = (typeof SYSTEM_NAMES)[number]
const SYSTEMS: Record<SystemName, CustomerSystem> = {
  zendesk: {
    record: 'ticket', make: { action: 'make-ticket' }, note: { action: 'write-note', record: 'ticket' },
    seen: { make: ['find-tickets', { words: '${input.title}' }, LIST('ticket')], note: ['read-conversation', { ticket: '${input.record}' }, TEXTS('text'), HAS_TEXT('${output}')] },
  },
  freshdesk: {
    record: 'ticket', make: { action: 'make-ticket', more: { tags: ['${input.title}'] } }, note: { action: 'write-note', record: 'ticket' },
    seen: { make: ['find-tickets', { tag: '${input.title}' }, LIST('ticket')], note: ['read-conversation', { ticket: '${input.record}' }, TEXTS('text'), HAS_TEXT('${output}')] },
  },
  hubspot: {
    record: 'ticket', make: { action: 'make-ticket', more: { stage: '1', contact: '${input.customer}' } }, note: { action: 'write-note-on-ticket', record: 'ticket' },
    seen: { make: ['find-tickets', { words: '${input.title}' }, LIST('ticket')], note: ['read-notes-of-ticket', { ticket: '${input.record}' }, TEXTS('html'), HAS_TEXT('${output}', 'html')] },
  },
  intercom: {
    record: 'conversation', make: null, note: { action: 'write-note', record: 'conversation' },
    seen: { note: ['read-conversation', { conversation: '${input.record}' }, MESSAGES, HAS_TEXT('${output.messages}')] },
  },
  salesforce: {
    record: 'case', make: { action: 'make-case' }, note: { action: 'write-note-on-case', record: 'case' },
    seen: { make: ['find-cases', { words: '${input.title}' }, LIST('case')], note: ['read-case-messages', { case: '${input.record}' }, MESSAGES, HAS_TEXT('${output.messages}')] },
  },
  dynamics: {
    record: 'case', make: { action: 'make-case' }, note: { action: 'write-note', record: 'record' },
    seen: { make: ['find-cases', { words: '${input.title}' }, LIST('case')], note: ['read-case-messages', { case: '${input.record}' }, MESSAGES, HAS_TEXT('${output.messages}')] },
  },
}

export const APPROVED = { state: 'approved', source: { kind: 'service', ref: 'the documents of the system' }, owner: 'role:support-lead', valid: { from: '2026-01-01', until: null } }
export const TEXT = { type: 'string', maxLength: 200 }
export const file = (value: unknown): string => JSON.stringify(value, null, 1)
/** Nobody has to say yes, and as many as there are: what is tested is that each of them happens once. */
export const FREE = { key_sent_as: 'connection', limit: { max: 'none', reason: 'The team counts them itself' }, approval: { when: 'never', reason: 'Only colleagues see them' } }
/** A call that never arrived is known as such after this time, and goes out again. */
export const CHECKED = { late: '3s' }
export const FINAL = { effect: 'final', undo: null }

function filesOf(name: SystemName): Record<string, string> {
  const { record, make, note, seen } = SYSTEMS[name]
  const input = (...fields: string[]) => ({ type: 'object', properties: Object.fromEntries(fields.map((field) => [field, TEXT])), required: fields })
  const read = (id: string, [action, values, output]: readonly [string, Record<string, unknown>, string, ...string[]], ...fields: string[]) =>
    ({ [`ontology/reads/${id}.yaml`]: file({ id, title: `Look: ${id}`, object: 'ticket', connection: name, call: { action, version: '1', ...(output.startsWith('{ type: array') && { limit: output === LIST(record) ? 10 : 100 }), values }, input: input(...fields), output: '@output', ...APPROVED }).replace('"@output"', output) })
  const step = (id: string, action: string, values: Record<string, string>) => ({ id, title: id, kind: 'action', action, with: values, retry: { attempts: 5, wait: '1s' }, on_failure: 'stop' })
  return {
    ...(make && seen.make && {
      ...read(`${name}-tickets`, seen.make, 'title'),
      [`ontology/actions/open-in-${name}.yaml`]: file({
        id: `open-in-${name}`, title: `Open a ticket in ${name}`, object: 'ticket', connection: name, call: { action: make.action, version: '1', values: { subject: '${input.title}', text: 'Please help.', ...make.more } },
        input: input('title', 'customer'), output: JSON.parse(`{"type":"object","properties":{"${record}":{"type":"string"}},"required":["${record}"]}`), key: ['${input.title}'], check: { read: `${name}-tickets`, expect: 'len(${output}) > 0', ...CHECKED }, effect: 'reversible', undo: `delete-in-${name}`, ...FREE, ...APPROVED,
      }),
      // else no note could come after it
      [`ontology/actions/delete-in-${name}.yaml`]: file({
        id: `delete-in-${name}`, title: `Delete a ticket in ${name}`, object: 'ticket', connection: name, call: { action: `delete-${record}`, version: '1' },
        input: input('title', record), key: [`\${input.${record}}`], check: { read: `${name}-tickets`, expect: 'len(${output}) == 0', ...CHECKED }, ...FINAL, ...FREE, ...APPROVED,
      }),
    }),
    ...read(`${name}-notes`, seen.note, 'record'),
    [`ontology/actions/note-in-${name}.yaml`]: file({
      id: `note-in-${name}`, title: `Write a note in ${name}`, object: 'ticket', connection: name, call: { action: note.action, version: '1', values: { [note.record]: '${input.record}', text: '${input.text}' } },
      input: input('record', 'text'), key: ['${input.text}'], check: { read: `${name}-notes`, expect: seen.note[3], ...CHECKED }, ...FINAL, ...FREE, ...APPROVED,
    }),
    [`workflows/${name}.yaml`]: file({
      id: name, title: `A ticket in ${name}`, time_zone: 'Europe/Berlin', case: { key: '${input.title}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: input('title', 'customer'),
      steps: [
        ...(make ? [step('open', `open-in-${name}`, { title: '${input.title}', customer: '${input.customer}' })] : []),
        step('note', `note-in-${name}`, { record: make ? `\${steps.open.output.${record}}` : '${input.customer}', text: 'Note of ${input.title}.' }),
        { id: 'done', title: 'Done', kind: 'end', result: 'taken' },
      ],
      deadline: '1d',
    }),
  }
}
export const CUSTOMER_FILES: Record<string, string> = {
  'connections.yaml': file({ connections: Object.fromEntries(SYSTEM_NAMES.map((name) => [name, { kind: 'app', app: name, title: `Tickets in ${name}`, access: 'itself' }])) }),
  'ontology/objects/ticket.yaml': file({ id: 'ticket', title: 'Ticket', description: 'What a customer wants.', key: ['ticket'], fields: { ticket: { type: 'string' }, title: { type: 'string' } }, ...APPROVED }),
  'policies/tickets.cedar': 'permit (principal is Workflow, action, resource);\n',
  ...Object.assign({}, ...SYSTEM_NAMES.map(filesOf)),
}
