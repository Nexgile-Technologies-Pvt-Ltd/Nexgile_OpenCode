/** A workflow with each kind of step that a repeat of a run has to do with (FLW-10), for the tests through HTTP and in the browser. */
import type { Program } from '../program.ts'
import { bookingFiles } from './agent-things.ts'
import { installedRelease } from './installed-release.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface RepairOptions {
  /** What the step `sum` says, which stands before the refund. */
  sum?: string
  /** What the last step says, after it. */
  says?: string
  /** A field that the input has to have. */
  needs?: string
  /** How it can be done again although it has changed something outside. */
  safeAgain?: 'from_start' | 'from_failed_step'
  /** The lines of its starts. */
  triggers?: string
  /** How long the finance system may need until its reads show a change. Without it five minutes, for which a run waits whose answer got lost with its program. */
  late?: string
}

/** Reads a letter, looks at each of its other invoices and puts a part of them aside, books the refund, counts it and asks somebody for a word. */
const repairText = ({ sum = 'input.amount', says = 'steps.book.output.refundId', needs, safeAgain, triggers = '{ id: by-hand, kind: manual }' }: RepairOptions) => `id: repair
title: Answer a letter
${safeAgain ? `safe_again: ${safeAgain}\n` : ''}time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [${triggers}]
kept:
  letters: { schema: { type: integer }, begin: 0, keep: 30d }
input:
  type: object
  properties:
    invoiceId: { type: string, maxLength: 40 }
    amount: { type: string, format: decimal, currency: EUR }
    others: { type: array, maxItems: 9, items: { type: string, maxLength: 40 } }
    asks: { type: boolean }
${needs ? `    ${needs}: { type: string, maxLength: 40 }\n` : ''}  required: [invoiceId, amount, others, asks${needs ? `, ${needs}` : ''}]
steps:
  - { id: read, title: Read the letter, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
  - { id: sum, title: Take the amount, kind: data, results: { amount: "\${${sum}}" } }
  - id: every
    title: Each of the others
    kind: each
    items: \${input.others}
    at_once: 2
    max: 9
    steps:
      - { id: look, title: Look at it, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }
      - { id: aside, title: Put a part aside, kind: action, action: put-aside, with: { invoiceId: "\${item}", amount: "5.00" }, on_failure: stop }
  - { id: book, title: Book the refund, kind: action, action: book-refund, with: { invoiceId: "\${input.invoiceId}", amount: "\${steps.sum.output.amount}" }, on_failure: stop }
  - { id: count, title: Count it, kind: remember, name: letters, add: 1 }
  - { id: inner, title: Look in a run of its own, kind: workflow, workflow: check, with: { invoiceId: "\${input.invoiceId}" } }
  - { id: word, title: A word for the customer, kind: ask, when: "\${input.asks} == true", to: role:finance-lead, question: What do we write?, form: [{ id: text, label: Text, kind: text }], deadline: 1d }
  - { id: note, title: Write it down, kind: data, results: { refund: "\${${says}}", letters: "\${steps.count.output.value}" } }
deadline: 10d
output: { refund: "\${steps.note.output.refund}", letters: "\${steps.note.output.letters}" }
`

const VALID = 'state: approved\nsource: { kind: document, ref: refund-policy.pdf }\nowner: role:finance-head\nvalid: { from: 2026-01-01, until: null }\n'
const asideText = (id: string, title: string, method: string, undo: string | null, late?: string) => `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: ${method}, path: /aside }
input: { type: object, properties: { invoiceId: { type: string, minLength: 1, maxLength: 40 }, amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" } }, required: [invoiceId, amount] }
output: { type: object, properties: { asideId: { type: string } }, required: [asideId] }
effect: ${undo === null ? 'final' : 'reversible'}
undo: ${undo}
key: ["\${run.id}", "\${input.invoiceId}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-aside, expect: "\${output.status} == '${undo === null ? 'none' : 'aside'}'"${late ? `, late: ${late}` : ''} }
limit: { sum_of: "\${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }
approval: { when: "false", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }
${VALID}`
const GET_ASIDE = `id: get-aside
title: Read what is put aside
object: invoice
connection: ledgerly
call: { method: GET, path: /aside }
input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 }, amount: { type: string, maxLength: 40 } }, required: [invoiceId] }
output: { type: object, properties: { status: { type: string } }, required: [status] }
${VALID}`

const CHECK = `id: check
title: Look whether it is there
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: []
input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 } }, required: [invoiceId] }
steps:
  - { id: seen, title: Read it once more, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
  - { id: told, title: Say it, kind: data, results: { status: "\${steps.seen.output.status}" } }
deadline: 1d
output: { status: "\${steps.told.output.status}" }
`

export function repairFiles(options: RepairOptions = {}): Map<string, Uint8Array> {
  const { late } = options
  const files = bookingFiles({ name: 'repairs', title: 'Repairs', ...(late && { late }) })
  files.set('workflows/repair.yaml', encoder.encode(repairText(options)))
  files.set('workflows/check.yaml', encoder.encode(CHECK))
  files.set('ontology/actions/put-aside.yaml', encoder.encode(asideText('put-aside', 'Put a part aside', 'POST', 'give-free', late)))
  files.set('ontology/actions/give-free.yaml', encoder.encode(asideText('give-free', 'Give the part free', 'PUT', null, late)))
  files.set('ontology/reads/get-aside.yaml', encoder.encode(GET_ASIDE))
  const policies = 'policies/refund.cedar'
  files.set(policies, encoder.encode(`${decoder.decode(files.get(policies))}\npermit (principal == Workflow::"repair", action, resource);\npermit (principal == Workflow::"check", action == Action::"get-invoice", resource);\npermit (principal is Person, action, resource);\n`))
  return files
}

/** Installs it and makes it the active one. Returns the id of the release. */
export async function activeRepairs(program: Program, options: RepairOptions = {}, areaId = 'finance'): Promise<string> {
  const releaseId = await installedRelease(program, { files: repairFiles(options) }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}

/** Who answers for the workflows, as an area needs it before they may act. */
export async function sponsorRepairs(program: Program, sponsor: string, areaId = 'finance'): Promise<void> {
  const until = new Date(program.runtime.clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const id of ['repair', 'check']) {
    await program.runtime.identities.put(areaId, { kind: 'workflow', package: 'repairs', id, sponsor, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
  }
}

export interface Ledgerly {
  origin: string
  /** Every request to change something, in its order. The same key a second time stands here too, and changes nothing. */
  asked: Array<{ what: 'refund' | 'aside' | 'free'; invoiceId: string; amount: string; key: string }>
  /** What stands in the books, by the invoice. */
  refunds: Map<string, string>
  aside: Map<string, string>
  /** What each invoice says when somebody reads it. Usually it is paid. */
  statuses: Map<string, string>
  /** While it is set, a request to change something gets this status and changes nothing. */
  says: number | null
  /** The same for a refund alone. */
  refusesRefunds: boolean
  /** The same for the refund of these invoices alone. */
  refuses: Set<string>
  /** Asked at each request, also at one that only reads: `before` answers that it is away and does nothing, `after` does what is asked and answers the same, and `refused` says no. */
  isAway: ((what: { method: string; path: string; invoiceId: string }) => 'before' | 'after' | 'refused' | null) | null
  /** Every answer waits for this. */
  hold: Promise<unknown> | null
  /** How long a change takes, before it is done and again after it. */
  slowMs: number
  /** How often each invoice was read. */
  reads: Map<string, number>
  stop(): Promise<void>
}

const AWAY = () => Response.json({ error: 'made up' }, { status: 503 })

/** A finance system that takes no request without a key, and answers one that it has seen as it did the first time. */
export function startLedgerly(): Ledgerly {
  const keys = new Map<string, object>()
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, searchParams } = new URL(request.url)
      await books.hold
      if (request.method === 'GET') {
        const invoiceId = searchParams.get('invoiceId') ?? decodeURIComponent(pathname.split('/').at(-1)!)
        if (books.isAway?.({ method: 'GET', path: pathname, invoiceId })) return AWAY()
        if (pathname === '/ledgerly/refunds') return Response.json(books.refunds.has(invoiceId) ? { refundId: `R-${invoiceId}`, status: 'booked' } : { status: 'none' })
        if (pathname === '/ledgerly/aside') return Response.json({ status: books.aside.has(invoiceId) ? 'aside' : 'none' })
        books.reads.set(invoiceId, (books.reads.get(invoiceId) ?? 0) + 1)
        return Response.json({ invoiceId, amount: '900.00', status: books.statuses.get(invoiceId) ?? 'paid' })
      }
      const key = request.headers.get('idempotency-key')
      const { invoiceId, amount } = (await request.json()) as { invoiceId: string; amount: string }
      if (key === null) return Response.json({ error: 'A request to change something has a key.' }, { status: 400 })
      const what = pathname === '/ledgerly/refunds' ? 'refund' : request.method === 'PUT' ? 'free' : 'aside'
      const away = books.isAway?.({ method: request.method, path: pathname, invoiceId }) ?? null
      if (away === 'before') return AWAY()
      books.asked.push({ what, invoiceId, amount, key })
      await Bun.sleep(books.slowMs)
      if (away === 'refused' || ((books.refusesRefunds || books.refuses.has(invoiceId)) && what === 'refund')) return Response.json({ error: 'made up' }, { status: 422 })
      if (books.says !== null) return Response.json({ error: 'made up' }, { status: books.says })
      const known = keys.get(key)
      if (known) return Response.json(known)
      const answer = what === 'refund' ? { refundId: `R-${invoiceId}` } : { asideId: `A-${invoiceId}` }
      if (what === 'free') books.aside.delete(invoiceId)
      else (what === 'refund' ? books.refunds : books.aside).set(invoiceId, amount)
      keys.set(key, answer)
      await Bun.sleep(books.slowMs)
      return away ? AWAY() : Response.json(answer, { status: 201 })
    },
  })
  const books: Ledgerly = { origin: server.url.origin, asked: [], refunds: new Map(), aside: new Map(), statuses: new Map(), says: null, refusesRefunds: false, refuses: new Set(), isAway: null, hold: null, slowMs: 0, reads: new Map(), stop: () => server.stop(true) }
  return books
}
