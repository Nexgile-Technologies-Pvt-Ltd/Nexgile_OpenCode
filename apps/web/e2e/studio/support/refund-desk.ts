/**
 * What company A of the acceptance works with (SHP-6, docs/agents/acceptance.md): its written procedure for refunds in two versions, and a
 * model that makes a package out of it, in the language of the people. The model is a program of a few rules. Where it says an amount or a
 * sentence, it has them from the tools of Studio's assistant: another procedure gives another package.
 */
import { stringify } from 'yaml'
import type { FakeResponder, FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { pdfFile } from '../../../../platform-api/src/knowledge/__tests__/pdf-file.ts'
import { assistant, propose } from './assistant.ts'

export type Language = 'en' | 'de'
export const POLICY = 'refund-policy.pdf'

const WORDS = {
  en: {
    project: 'Refund a customer',
    pages: (limit: number) => [
      ['Refunds', '', 'This procedure holds from 1 January 2026.', '', 'A customer writes a letter. A clerk finds the invoice that it is about.'],
      ['Only paid invoices can be refunded.'],
      [`Refunds above ${limit} euros need a second person.`],
    ],
    holds: 'This procedure holds from 1 January 2026.',
    only: 'Only paid invoices can be refunded.',
    above: /Refunds above (\d+) euros need a second person\./,
    allowed: ['When a refund is allowed', 'Is the invoice paid?', 'Allowed'],
    second: ['When a second person agrees', 'Amount', 'A second person'],
    ask: 'Build an agent for our refunds out of this, please.',
    again: 'The procedure is new. Read it, and change what has to change.',
    day: ['How much may be paid back on one day?', '5,000 euros', '10,000 euros'],
    late: ['Who decides when nobody in finance answers within two days?', 'The head of finance', 'Nobody, the case waits'],
    built: 'The draft is ready. The agent reads the letter, the rule of your procedure decides, and finance agrees to large refunds.',
    changed: 'The new amount is in the draft. Everything else stays as it was.',
    titles: {
      agent: 'Reads the letter of the customer', invoice: 'Invoice', list: 'List the invoices of a customer', get: 'Read an invoice', book: 'Book a refund',
      read: 'Read the letter', found: 'Is there an invoice?', none: 'No invoice fits', look: 'Look at the invoice', decide: 'Is the refund allowed?', allowed: 'Allowed or not', yes: 'The refund is allowed', no: 'No refund', booked: 'The refund is booked', failed: 'Ask finance what happens now', stopped: 'A person goes on',
    },
    says: { none: 'We found no invoice that fits your letter.', booked: 'You get your money back.', refused: 'You do not get the money back, because the invoice is not paid.', failed: 'A person in finance goes on with your case.', question: 'The refund was not booked. What happens now?', note: 'What happens now?' },
    mailbox: 'The mailbox of the shop',
    past: { title: 'Refunds of last year', columns: ['Paid', 'Refunded'], file: 'Paid,Refunded\nyes,yes\nno,no\nyes,yes\nno,yes\n' },
    releases: { ask: 'Refunds by letter, as the procedure says.', review: 'I read every file and the tests.', wait: 'We write to the customer when the new procedure is in.' },
    letters: { small: 'The chairs came broken. I want 120 euros back for the invoice inv-1.', large: 'The sofa came broken. I want my money back for the invoice inv-1.', some: 'One part was missing. I want 300 euros back for the invoice inv-1.' },
  },
  de: {
    project: 'Kundengeld zurückgeben',
    pages: (limit: number) => [
      ['Erstattungen', '', 'Dieses Verfahren gilt ab dem 1. Januar 2026.', '', 'Ein Kunde schreibt einen Brief. Die Sachbearbeitung sucht die Rechnung dazu.'],
      ['Nur bezahlte Rechnungen können erstattet werden.'],
      [`Erstattungen über ${limit} Euro brauchen eine zweite Person.`],
    ],
    holds: 'Dieses Verfahren gilt ab dem 1. Januar 2026.',
    only: 'Nur bezahlte Rechnungen können erstattet werden.',
    above: /Erstattungen über (\d+) Euro brauchen eine zweite Person\./,
    allowed: ['Wann erstattet wird', 'Ist die Rechnung bezahlt?', 'Erlaubt'],
    second: ['Wann eine zweite Person zustimmt', 'Betrag', 'Zweite Person'],
    ask: 'Baue daraus bitte einen Agenten für unsere Erstattungen.',
    again: 'Das Verfahren ist neu. Lies es und ändere, was sich ändern muss.',
    day: ['Wie viel darf an einem Tag zurückgezahlt werden?', '5.000 Euro', '10.000 Euro'],
    late: ['Wer entscheidet, wenn im Finanzteam zwei Tage lang niemand antwortet?', 'Die Leitung Finanzen', 'Niemand, der Fall wartet'],
    built: 'Der Entwurf ist fertig. Der Agent liest den Brief, die Regel eures Verfahrens entscheidet, und das Finanzteam stimmt großen Erstattungen zu.',
    changed: 'Der neue Betrag steht im Entwurf. Alles andere bleibt, wie es war.',
    titles: {
      agent: 'Liest den Brief des Kunden', invoice: 'Rechnung', list: 'Rechnungen eines Kunden auflisten', get: 'Rechnung lesen', book: 'Erstattung buchen',
      read: 'Brief lesen', found: 'Gibt es eine Rechnung?', none: 'Keine Rechnung passt', look: 'Rechnung ansehen', decide: 'Ist die Erstattung erlaubt?', allowed: 'Erlaubt oder nicht', yes: 'Die Erstattung ist erlaubt', no: 'Keine Erstattung', booked: 'Die Erstattung ist gebucht', failed: 'Finanzteam fragen, wie es weitergeht', stopped: 'Ein Mensch macht weiter',
    },
    says: { none: 'Wir haben keine Rechnung gefunden, die zu Ihrem Brief passt.', booked: 'Sie bekommen Ihr Geld zurück.', refused: 'Sie bekommen das Geld nicht zurück, weil die Rechnung nicht bezahlt ist.', failed: 'Ein Mensch im Finanzteam macht mit Ihrem Fall weiter.', question: 'Die Erstattung wurde nicht gebucht. Wie geht es weiter?', note: 'Wie geht es weiter?' },
    mailbox: 'Der Posteingang des Ladens',
    past: { title: 'Erstattungen vom letzten Jahr', columns: ['Bezahlt', 'Erstattet'], file: 'Bezahlt;Erstattet\nja;ja\nnein;nein\nja;ja\nnein;ja\n' },
    releases: { ask: 'Erstattungen nach dem Brief, wie es im Verfahren steht.', review: 'Ich habe jede Datei und die Tests gelesen.', wait: 'Wir schreiben dem Kunden, sobald das neue Verfahren da ist.' },
    letters: { small: 'Die Stühle kamen kaputt an. Ich möchte 120 Euro für die Rechnung inv-1 zurück.', large: 'Das Sofa kam kaputt an. Ich möchte mein Geld für die Rechnung inv-1 zurück.', some: 'Ein Teil hat gefehlt. Ich möchte 300 Euro für die Rechnung inv-1 zurück.' },
  },
} as const

export const wordsOf = (language: Language) => WORDS[language]

/** The procedure as the expert has it. */
export const policyFile = (language: Language, limit: number) =>
  ({ name: POLICY, mimeType: 'application/pdf', buffer: Buffer.from(pdfFile(WORDS[language].pages(limit).map((lines) => ({ lines: [...lines], width: 1_000 })))) })
/** Its text, as the Runtime reads it. */
export const policyText = (language: Language, limit: number): string => WORDS[language].pages(limit).map((lines) => lines.join('\n')).join('\n\n')

/** Finds the rules of the procedure, each with its sentence, and nothing that contradicts another. */
function readPolicy(language: Language, piece: string): FakeTurn {
  const words = WORDS[language]
  const blocks = [...piece.matchAll(/^\[(\d+)\] ([\s\S]*?)(?=\n\[\d+\] |$(?![\s\S]))/gm)].map(([, id, text]) => ({ block: Number(id), text: text!.replaceAll(/\s+/g, ' ') }))
  if (blocks.length === 0) return { content: JSON.stringify({ same: [], against: [], exceptions: [] }) }
  const at = (quote: string) => blocks.filter(({ text }) => text.includes(quote)).map(({ block }) => ({ block, quote }))
  const above = blocks.map(({ text }) => words.above.exec(text)).find((one) => one !== null)
  const yesNo = (name: string, title: string) => ({ name, title, kind: 'yes_no', unit: null })
  const plain = { decides: null, from: null, until: null, unclear: [] }
  const rules = [
    ...at(words.only).map((quote) => ({ title: words.allowed[0], quotes: [quote], asks: [yesNo('is_paid', words.allowed[1])], gives: yesNo('allowed', words.allowed[2]), rows: [{ when: [{ ask: 'is_paid', is: 'is', values: ['yes'] }], gives: 'yes', quote: 0 }], otherwise: 'no', ...plain })),
    ...(above ? at(above[0]) : []).map((quote) => ({ title: words.second[0], quotes: [quote], asks: [{ name: 'amount', title: words.second[1], kind: 'amount', unit: 'EUR' }], gives: yesNo('second_person', words.second[2]), rows: [{ when: [{ ask: 'amount', is: 'more', values: [above![1]] }], gives: 'yes', quote: 0 }], otherwise: null, ...plain })),
  ]
  return { content: JSON.stringify({ rules, objects: [], roles: [], dates: at(words.holds).map((quote) => ({ ...quote, from: '2026-01-01', until: null })) }) }
}

const euros = { type: 'string', format: 'decimal', currency: 'EUR' }
const text = (maxLength = 80) => ({ type: 'string', minLength: 1, maxLength })
const COMMON = { owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } }
const service = (place: string) => ({ kind: 'service', ref: 'ledgerly', place })

interface FromPolicy {
  /** The id of the rule that decides. */
  rule: string
  /** The sentence about large refunds, its place, and the amount in it. */
  above: string
  place: string
  limit: string
  /** What a person answered: at most so much on one day. */
  day: string
}

/** The files that the model writes itself. The rule comes from the document. */
function packageFiles(language: Language, { rule, above, place, limit, day }: FromPolicy): Array<{ path: string; content: string }> {
  const { titles, says, letters, late, built, allowed } = WORDS[language]
  const invoice = { id: { type: 'string' }, total: { ...euros, currency: undefined, currency_field: 'currency' }, currency: { type: 'string', enum: ['EUR', 'USD', 'GBP'] }, status: { type: 'string', enum: ['open', 'paid', 'cancelled'] }, description: { type: 'string' } }
  const required = Object.keys(invoice)
  const letter = { invoiceId: '${steps.read-letter.output.invoiceId}', amount: '${steps.read-letter.output.amount}' }
  const end = (id: string, title: string, result: string, message: string) => ({ id, title, kind: 'end', result, message })
  const test = (id: string, total: string, letterText: string, expect: object, more: object = {}) => ({
    id, title: `${titles.book}: ${total} EUR`, workflow: 'refund', start: { ledgerly: { customers: [{ id: 'cus-1' }], invoices: [{ id: 'inv-1', customerId: 'cus-1', total, description: titles.invoice, ...more }] } },
    input: { letterId: `letter-${id}`, customerId: 'cus-1', letter: letterText }, ...expect,
  })
  const files: Record<string, object | string> = {
    'agent-package.yaml': { format: 'nexgile.agents/v1', name: 'refund', version: '1.0.0', title: WORDS[language].project, description: built, owner: 'role:finance-head' },
    'connections.yaml': { connections: { ledgerly: { kind: 'http', title: 'Ledgerly', access: 'itself' } } },
    'models.yaml': { models: { main: { description: titles.agent } } },
    'agents/letter-reader.yaml': {
      id: 'letter-reader', title: titles.agent, role: 'You work in the finance team of a shop. You prepare refunds, and you never decide about them.',
      instructions: 'Look at the invoices of this customer with the tool read:list-invoices. Take the invoice that the letter names. Write down the amount that the customer wants back, or the whole total when the letter names none, and the reason in one word.\nWhen no invoice fits, write "none" as the invoice and "0.00" as the amount.\n',
      model: 'main', mode: 'read', tools: ['read:list-invoices'], knows: ['object:invoice'],
      input: { type: 'object', properties: { customerId: text(), letter: text(20_000) }, required: ['customerId', 'letter'] },
      output: { type: 'object', properties: { invoiceId: text(), amount: { ...euros, minimum: '0.00' }, reason: { type: 'string', enum: ['broken', 'late', 'wrong-item', 'other'] } }, required: ['invoiceId', 'amount', 'reason'] },
      budget: { money: { amount: '0.20', currency: 'EUR' } }, max_model_calls: 8, max_tool_calls: 5, timeout: '5m',
    },
    'ontology/objects/invoice.yaml': { id: 'invoice', title: titles.invoice, key: ['id'], fields: invoice, source: service('Invoice'), state: 'draft', ...COMMON },
    'ontology/reads/list-invoices.yaml': {
      id: 'list-invoices', title: titles.list, object: 'invoice', connection: 'ledgerly', call: { method: 'GET', path: '/invoices' },
      input: { type: 'object', properties: { customerId: text() }, required: ['customerId'] }, output: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: invoice, required } } }, required: ['items'] }, source: service('GET /invoices'), state: 'draft', ...COMMON,
    },
    'ontology/reads/get-invoice.yaml': {
      id: 'get-invoice', title: titles.get, object: 'invoice', connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{invoiceId}' },
      input: { type: 'object', properties: { invoiceId: text() }, required: ['invoiceId'] },
      output: { type: 'object', properties: { ...invoice, customerId: { type: 'string' }, refunded: invoice.total }, required: [...required, 'customerId', 'refunded'] }, source: service('GET /invoices/{invoiceId}'), state: 'draft', ...COMMON,
    },
    'ontology/actions/book-refund.yaml': {
      id: 'book-refund', title: titles.book, object: 'invoice', connection: 'ledgerly',
      call: { method: 'POST', path: '/refunds', body: { invoiceId: '${input.invoiceId}', amount: '${input.amount}', currency: 'EUR', reason: '${input.reason}' } },
      input: { type: 'object', properties: { invoiceId: text(), amount: { ...euros, minimum: '0.01' }, reason: text() }, required: ['invoiceId', 'amount', 'reason'] },
      output: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      effect: 'final', undo: null, key: ['${input.invoiceId}'], key_sent_as: { header: 'Idempotency-Key' }, check: { read: 'get-invoice', expect: 'decimal(${output.refunded}) == decimal(${input.amount})' },
      limit: { sum_of: '${input.amount}', currency: 'EUR', max: day, per: 'day', for: 'area' }, approval: { when: `decimal(\${input.amount}) > ${limit}`, by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' },
      source: { kind: 'document', ref: POLICY, place, quote: above }, state: 'draft', ...COMMON,
    },
    // The procedure says "paid" in the language of the company, and Ledgerly has a word of its own for it
    'ontology/rules/is-paid.yaml': {
      id: 'is-paid', title: allowed[1], input: { type: 'object', properties: { status: invoice.status }, required: ['status'] }, output: { type: 'object', properties: { is_paid: { type: 'boolean' } }, required: ['is_paid'] },
      expressions: { is_paid: "${input.status} == 'paid'" }, source: service('GET /invoices/{invoiceId}'), state: 'draft', ...COMMON,
    },
    'policies/refund.cedar': [['Workflow::"refund"', 'book-refund'], ['Workflow::"refund"', 'get-invoice'], ['Agent::"letter-reader"', 'list-invoices']].map(([who, what]) => `permit (principal == ${who}, action == Action::"${what}", resource);\n`).join(''),
    'workflows/refund.yaml': {
      id: 'refund', title: WORDS[language].project, time_zone: 'Europe/Berlin', case: { key: '${input.letterId}', keep: '30d' },
      triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-mailbox', kind: 'api', limit: { at_once: 10 } }],
      input: { type: 'object', properties: { letterId: text(), customerId: text(), letter: text(20_000) }, required: ['letterId', 'customerId', 'letter'] },
      steps: [
        { id: 'read-letter', title: titles.read, kind: 'agent', agent: 'letter-reader', with: { customerId: '${input.customerId}', letter: '${input.letter}' } },
        { id: 'found', title: titles.found, kind: 'choose', branches: [{ id: 'none', title: titles.none, when: "${steps.read-letter.output.invoiceId} == 'none'", steps: [end('not-found', titles.none, 'no-invoice', says.none)] }], otherwise: { steps: [] } },
        { id: 'invoice', title: titles.look, kind: 'read', read: 'get-invoice', with: { invoiceId: letter.invoiceId } },
        { id: 'paid', title: allowed[1], kind: 'rule', rule: 'is-paid', with: { status: '${steps.invoice.output.status}' } },
        { id: 'decide', title: titles.decide, kind: 'rule', rule, with: { is_paid: '${steps.paid.output.is_paid}' } },
        {
          id: 'allowed', title: titles.allowed, kind: 'choose',
          branches: [{
            id: 'yes-book', title: titles.yes, when: '${steps.decide.output.allowed}',
            steps: [
              {
                id: 'book', title: titles.book, kind: 'action', action: 'book-refund', with: { ...letter, reason: '${steps.read-letter.output.reason}' },
                on_failure: {
                  steps: [
                    { id: 'ask-finance', title: titles.failed, kind: 'ask', to: 'role:finance-lead', question: says.question, form: [{ id: 'note', label: says.note, kind: 'text', required: true, max_length: 1_000 }], deadline: '48h', stand_in: 'role:finance-head' },
                    end('not-booked', titles.stopped, 'not-booked', says.failed),
                  ],
                  then: 'stop',
                },
              },
              end('booked', titles.booked, 'booked', says.booked),
            ],
          }],
          otherwise: { steps: [end('refused', titles.no, 'refused', says.refused)] },
        },
      ],
      output: { invoiceId: letter.invoiceId, refundId: '${steps.book.output.id}' }, deadline: '10d',
      decides_about: { person: WORDS[language].titles.invoice, review: { by: 'role:finance-head', how: late[1] } },
    },
    'tests/small-refund.yaml': test('small-refund', '480.00', letters.small, { expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { amount: '120.00' } }] } }),
    'tests/large-refund.yaml': test('large-refund', '900.00', letters.large, { answers: [{ step: 'book', by: 'role:finance-lead', answer: 'yes', after: '3h' }], expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { amount: '900.00' } }] } }),
    'tests/open-invoice.yaml': test('open-invoice', '240.00', letters.small, { expect: { result: 'refused' } }, { status: 'open' }),
  }
  return Object.entries(files).map(([path, value]) => ({ path, content: typeof value === 'string' ? value : stringify(value, { aliasDuplicateObjects: false }) }))
}

const ACTION = 'ontology/actions/book-refund.yaml'
const HEAD = 'agent-package.yaml'
/** A file out of the answer of `read_package`. */
function fileIn(read: readonly string[], path: string): string {
  const inside = read.map((one) => one.split(`${path}\n\`\`\`\n`)[1]?.split('\n```')[0]).findLast((one) => one !== undefined)
  if (inside === undefined) throw new Error(`The model did not read ${path}`)
  return `${inside}\n`
}

/** The model of Studio for both versions of the procedure. */
export function refundAssistant(language: Language): FakeResponder {
  const words = WORDS[language]
  const questions = [words.day, words.late].map(([question, first, second]) => ({ question, options: [first, second], recommended: 0, other: true }))
  /** What `read_documents` said about the sentence with the amount, and the names of the rules. */
  const found = (read: readonly string[]) => {
    // the package has the sentence too, and no names of the rules in the document
    const said = read.findLast((one) => words.above.test(one) && one.includes('rule/')) ?? ''
    const [above, limit] = words.above.exec(said) ?? []
    const place = /\((?:refund-policy\.pdf), ([^)]+)\)/.exec(said.slice(said.indexOf(above ?? '')))?.[1]
    const rule = new RegExp(`rule/([a-z0-9-]+): ${words.allowed[0]}`).exec(said)?.[1]
    if (!above || !limit || !place || !rule) throw new Error(`The rules of the procedure are not in what the assistant read: ${said.slice(0, 2_000)}`)
    return { above, limit, place, rule }
  }
  const documents = { call: { name: 'read_documents', arguments: {} } }
  return assistant({
    [words.ask]: [documents, { call: { name: 'ask_questions', arguments: { questions } } }],
    // the answers come back as the next message of the person
    [words.day[0]]: [
      documents,
      (read) => {
        const { rule, ...policy } = found(read)
        return propose(words.built, packageFiles(language, { rule, ...policy, day: '5000.00' }), { found: { entries: [`rule/${rule}`], owner: COMMON.owner, valid_from: COMMON.valid.from } })
      },
      { content: words.built },
    ],
    [words.again]: [
      documents,
      { call: { name: 'read_package', arguments: { paths: [ACTION, HEAD] } } },
      (read) => {
        const { above, limit } = found(read)
        const action = fileIn(read, ACTION).replace(words.above, above).replace(/(\$\{input\.amount\}\) > )\d+/, `$1${limit}`)
        return propose(words.changed, [{ path: ACTION, content: action }, { path: HEAD, content: fileIn(read, HEAD).replace(/version: .*/, 'version: "1.1.0"') }])
      },
      { content: words.changed },
    ],
  }, (piece) => readPolicy(language, piece))
}
