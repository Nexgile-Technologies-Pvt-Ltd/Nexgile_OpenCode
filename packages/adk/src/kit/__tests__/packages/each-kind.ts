/**
 * What every kind of step and every kind of trigger can say, said at each kind. The package next to it (everything.ts) has each field
 * once. The schema of the format repeats a field at each kind that takes it, so this one writes them there too: steps of its own after a
 * failure at every kind of step that can fail, the kind of error to try again after at each kind that tries again, and the limit per hour at each trigger.
 */
import { action, agent, agentPackage, judge, kept, list, money, object, policy, read, role, rule, script, text, workflow } from '@nexgile/adk'

const DESK = role('desk-lead')
const APPROVED = { state: 'approved', owner: DESK, valid: { from: '2027-01-01', until: null } } as const
const TICKET_ID = { ticketId: text({ maxLength: 40 }) } as const
const TRY = { attempts: 2, wait: '1s' } as const

export const ticket = object('ticket', { key: ['ticketId'], fields: { ticketId: 'text', status: 'text', notes: list('text') }, ...APPROVED, source: { kind: 'service', ref: 'desk' } })

export const getTicket = read('get-ticket', {
  object: ticket,
  connection: 'desk',
  call: { method: 'GET', path: '/tickets/{ticketId}' },
  input: TICKET_ID,
  output: { ticketId: 'text', status: 'text', notes: list('text') },
  ...APPROVED,
  source: { kind: 'service', ref: 'desk' },
})

export const mayClose = rule('may-close', {
  input: { status: 'text' },
  output: { yes: 'boolean' },
  table: { fits: 'first', rows: [{ id: 'solved', when: { status: 'solved' }, then: { yes: true } }, { id: 'else', when: {}, then: { yes: false } }] },
  ...APPROVED,
  source: { kind: 'person', ref: 'The lead of the desk' },
})

export const closeTicket = action('close-ticket', {
  object: ticket,
  connection: 'desk',
  call: { method: 'POST', path: '/tickets/{ticketId}/close' },
  input: TICKET_ID,
  output: { status: 'text' },
  effect: 'final',
  key: ({ run, input }) => [run.caseId, input.ticketId],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: getTicket, expect: ({ output }) => output.status.is('closed') },
  limit: { max: 'none', reason: 'A closed ticket can be opened again by hand.' },
  approval: { when: 'never', reason: 'The rule has decided before.' },
  ...APPROVED,
  source: { kind: 'service', ref: 'desk' },
})

export const sorter = agent('sorter', {
  role: 'You sort the tickets of a service desk.',
  instructions: 'Read the ticket with the tool read:get-ticket and say in one word what it is about.',
  model: 'main',
  mode: 'read',
  tools: [getTicket],
  input: TICKET_ID,
  output: { topic: 'text' },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 5,
})

export const tell = workflow('tell', { timeZone: 'UTC', case: { key: ({ input }) => input.ticketId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: TICKET_ID, deadline: '1d' }, (w) => {
  w.end('told')
})

export const addOne = script('add-one', { language: 'javascript', text: 'export const run = ({ a }) => a + 1\n', input: { a: 'integer' }, output: 'integer' })

export const clear = judge('clear', { question: 'Is the word clear?', scale: 'yes_no', model: 'judge' })

const done = kept('done', { holds: 'integer', keep: '30d' })

export const eachKind = workflow(
  'each-kind',
  {
    title: 'Each kind of step and of trigger',
    timeZone: 'UTC',
    case: { key: ({ input }) => input.ticketId },
    triggers: [
      { id: 'by-hand', kind: 'manual', limit: { atOnce: 1, perHour: 10 } },
      { id: 'by-program', kind: 'api', limit: { atOnce: 2, perHour: 20 } },
      { id: 'by-event', kind: 'event', proof: 'access_key', limit: { atOnce: 3, perHour: 30 } },
      { id: 'at-night', kind: 'schedule', cron: '30 2 * * *', input: { ticketId: 'all' }, limit: { atOnce: 4, perHour: 40 } },
    ],
    input: TICKET_ID,
    kept: [done],
    deadline: '7d',
  },
  (w) => {
    const with_ = { ticketId: w.input.ticketId }
    const sort = w.agent('sort', sorter, with_, { sources: { everySentence: true, below: 'person' }, retry: { ...TRY, errors: 'any_error' }, onFailure: { steps: (f) => f.end('sort-failed'), then: 'stop' } })
    const look = w.read('look', getTicket, with_, { retry: { ...TRY, errors: 'before_effect' }, onFailure: { steps: (f) => f.end('look-failed'), then: 'stop' } })
    const judge = w.rule('judge', mayClose, { status: look.output.status }, { onFailure: { steps: (f) => f.end('judge-failed'), then: 'stop' } })
    w.action('close', closeTicket, with_, { when: judge.output.yes, retry: { ...TRY, errors: 'before_effect' }, onFailure: { steps: (f) => f.end('close-failed'), then: 'continue' } })
    w.ask('ask', { to: DESK, question: `Is ${sort.output.topic} the right topic?`, form: [{ id: 'right', label: 'Right', kind: 'choice', options: [{ value: 'yes', label: 'Yes' }] }], deadline: '1d', onFailure: { steps: (f) => f.end('ask-failed'), then: 'continue' } })
    w.choose('fork', {
      branches: { solved: { when: look.output.status.is('solved'), steps: (b) => { b.read('fork-look', getTicket, with_) } } },
      otherwise: () => {},
      onFailure: { steps: (f) => f.end('fork-failed'), then: 'continue' },
    })
    w.parallel('both', { branches: { one: (b) => { b.read('both-look', getTicket, with_) } }, onFailure: { steps: (f) => f.end('both-failed'), then: 'continue' } })
    w.each('every', look.output.notes, { atOnce: 1, max: 10, onFailure: { steps: (f) => f.end('every-failed'), then: 'continue' } }, (b) => {
      b.read('every-look', getTicket, with_)
    })
    w.repeat('again', { max: 2, onFailure: { steps: (f) => f.end('again-failed'), then: 'continue' } }, (b) => {
      const one = b.read('again-look', getTicket, with_)
      return { until: one.output.status.is('closed') }
    })
    w.wait('rest', { for: '1h', onFailure: { steps: (f) => f.end('rest-failed'), then: 'continue' } })
    w.data('count', () => ({ notes: look.output.notes.length() }), { onFailure: { steps: (f) => f.end('count-failed'), then: 'continue' } })
    w.script('add', addOne, { a: 1 }, { retry: TRY, onFailure: { steps: (f) => f.end('add-failed'), then: 'continue' } })
    w.writeFile('note', { name: 'Note', content: 'Ticket {{id}}', with: { id: w.input.ticketId }, as: 'pdf', retry: TRY, onFailure: { steps: (f) => f.end('note-failed'), then: 'continue' } })
    w.classify('topic', w.input.ticketId, {
      classes: { bug: { title: 'Bug', description: 'Something is broken.' }, other: { title: 'Other', description: 'Everything else.' } },
      model: 'main', budget: { money: money('0.05', 'EUR') }, retry: { ...TRY, errors: 'any_error' }, onFailure: { steps: (f) => f.end('topic-failed'), then: 'continue' },
    })
    w.rank('order', look.output.notes, { by: 'The newest note first.', max: 10, model: 'main', budget: { money: money('0.05', 'EUR') }, retry: { ...TRY, errors: 'before_effect' }, onFailure: { steps: (f) => f.end('order-failed'), then: 'continue' } })
    w.improve('best', sorter, with_, { score: { judges: [clear] }, goodFrom: '1', atOnce: 1, max: 2, budget: { money: money('0.50', 'EUR') }, onFailure: { steps: (f) => f.end('best-failed'), then: 'continue' } })
    w.plan('shared', sorter, with_, { goal: 'Every note is sorted.', atOnce: 2, max: 4, budget: { money: money('0.50', 'EUR') }, onFailure: { steps: (f) => f.end('shared-failed'), then: 'continue' } })
    w.computer('desk', sorter, with_, { goal: 'Look at the page.', browser: { connection: 'pages', sites: ['notes.example.test'], signIn: 'vault' }, budget: { money: money('0.50', 'EUR') }, timeout: '5m', onFailure: { steps: (f) => f.end('desk-failed'), then: 'continue' } })
    w.workbench('repaired', sorter, with_, { goal: 'Repair the note.', workbench: { image: 'general', keep: '1d' }, budget: { money: money('0.50', 'EUR') }, timeout: '5m', onFailure: { steps: (f) => f.end('repaired-failed'), then: 'continue' } })
    w.remember('how-many', done, { look: true, onFailure: 'continue' })
    w.remember('one-more', done, { add: 1, onFailure: { steps: (f) => f.end('one-more-failed'), then: 'continue' } })
    w.keepInKnowledge('kept', { connection: 'solved', key: `ticket-${w.input.ticketId}`, text: 'It works again.', onFailure: { steps: (f) => f.end('kept-failed'), then: 'continue' } })
    w.encrypt('locked', { value: w.input.ticketId, way: 'aes-256-gcm', key: 'notes', onFailure: { steps: (f) => f.end('locked-failed'), then: 'continue' } })
    w.code('compute', { connection: 'own', function: 'sum', version: '1', with: { a: 1 }, output: 'integer', retry: { ...TRY, errors: 'any_error' }, onFailure: { steps: (f) => f.end('compute-failed'), then: 'continue' } })
    w.workflow('more', tell, with_, { onFailure: { steps: (f) => f.end('more-failed'), then: 'continue' } })
    w.end('done')
    return { topic: sort.output.topic }
  },
)

const POLICY = `permit (principal == Workflow::"each-kind", action == Action::"get-ticket", resource);
permit (principal == Workflow::"each-kind", action == Action::"close-ticket", resource);
permit (principal == Agent::"sorter", action == Action::"get-ticket", resource);
`

export default agentPackage({
  name: 'each-kind',
  version: '1.0.0',
  title: 'Each kind',
  description: 'What every kind of step and of trigger can say, said at each kind.',
  owner: DESK,
  contentRules: { hiddenAs: { date: 'whole' }, onlyTopics: { topics: [{ name: 'Orders', about: 'Orders and what became of them' }], sure: 'usual' } },
  connections: { desk: { kind: 'http', access: 'itself' }, own: { kind: 'worker', access: 'itself' }, pages: { kind: 'web', access: 'itself' }, solved: { kind: 'knowledge', base: 'solved', access: 'itself' } },
  models: { main: { testedWith: 'maker/model-large-1' }, judge: {} },
  contents: [eachKind, policy('desk', POLICY)],
})
