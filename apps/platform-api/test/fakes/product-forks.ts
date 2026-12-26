/**
 * RPO-15: a made-up product and three forks of it, one for each customer, with their Git histories. For the integration test, the
 * harness and the browser test.
 *
 * What each fork does differently (`DIFFERENCES`): five things in all. Everything else that is not the same only looks
 * different: Nordwind ran a formatter over the whole product and moved a folder, Südhafen moved a function into a file of its
 * own, Altstadt has other comments.
 *
 * Altstadt is 2,000 commits behind: the base got card payments since, which it never had.
 */

export type Files = Record<string, string>

const REFUND = `import { db } from '../shared/db'
import { round } from '../shared/money'

// A refund is a payment back to the customer.
export async function refund(order, amount, clerk) {
  if (amount > order.total) {
    throw new Error('A refund is never more than the order')
  }
  if (amount > 500 && !clerk.isManager) {
    return { state: 'waits', reason: 'A refund over 500 EUR needs a manager' }
  }
  await db.refunds.insert({ order: order.id, amount: round(amount), clerk: clerk.id })
  return { state: 'paid' }
}
`
const MAIL = `import { send } from '../shared/mail'

export function refundMail(order, amount) {
  return send(order.customer.email, 'Your refund', \`We pay back \${amount} EUR for order \${order.number}.\`)
}
`
const INVOICE = `import { db } from '../shared/db'

export async function createInvoice(order) {
  const number = await db.numbers.next('invoice')
  const net = order.lines.reduce((sum, line) => sum + line.price * line.count, 0)
  const vat = net * 0.19
  return db.invoices.insert({ number, order: order.id, net, vat, total: net + vat })
}

export function dueDate(invoice) {
  const due = new Date(invoice.createdAt)
  due.setDate(due.getDate() + 30)
  return due
}
`
const PDF = `export function invoicePdf(invoice, template) {
  const page = template.page()
  page.text(40, 60, \`Invoice \${invoice.number}\`)
  page.text(40, 80, \`Total \${invoice.total.toFixed(2)} EUR\`)
  return page.finish()
}
`
const MONTHLY = `import { db } from '../shared/db'

export async function monthlyReport(year, month) {
  const orders = await db.orders.ofMonth(year, month)
  const rows = orders.map((o) => [o.number, o.customer.name, o.total])
  return rows.map((row) => row.join(';')).join('\\n')
}
`
const YEARLY = `import { db } from '../shared/db'

export async function yearlyTotals(year) {
  const orders = await db.orders.ofYear(year)
  return Object.groupBy(orders, (o) => o.month)
}
`
const SESSION = `const MINUTES = 30

export function isOver(session, now) {
  return now - session.lastSeenAt > MINUTES * 60 * 1000
}

export function renew(session, now) {
  session.lastSeenAt = now
  return session
}
`
const CARD = `import { db } from '../shared/db'

export async function payByCard(order, card) {
  if (card.expires < new Date()) return { state: 'refused', reason: 'The card has expired' }
  const payment = await db.payments.insert({ order: order.id, way: 'card', amount: order.total })
  return { state: 'paid', payment: payment.id }
}
`
const DATEV = `import { db } from '../shared/db'

// The tax adviser imports this file every month.
export async function datevExport(year, month) {
  const invoices = await db.invoices.ofMonth(year, month)
  return invoices.map((i) => [i.number, i.total.toFixed(2).replace('.', ','), 8400, 'S'].join(';')).join('\\r\\n')
}
`
const SHARED: Files = {
  'src/shared/db.ts': "export { db } from '@kontor/db'\n",
  'src/shared/mail.ts': "export { send } from '@kontor/mail'\n",
  'src/shared/money.ts': 'export const round = (amount) => Math.round(amount * 100) / 100\n',
}

/** The product when Altstadt was forked. */
const FIRST: Files = {
  'README.md': '# Kontor\n\nOrders and invoices for shops.\n',
  'CHANGELOG.md': '1\n',
  'src/refunds/refund.ts': REFUND,
  'src/refunds/mail.ts': MAIL,
  'src/refunds/refund.test.ts': "import { refund } from './refund'\ntest('waits', () => refund({ total: 900 }, 600, {}))\n",
  'src/invoices/invoice.ts': INVOICE,
  'src/invoices/pdf.ts': PDF,
  'src/reports/monthly.ts': MONTHLY,
  'src/reports/yearly.ts': YEARLY,
  'src/session/session.ts': SESSION,
  ...SHARED,
}

/** What a formatter with other rules makes of a file: four spaces, semicolons, double quotes, braces on lines of their own. */
export const formatted = (text: string): string =>
  text
    .split('\n')
    .flatMap((line) => {
      const deep = /^ */.exec(line)![0].length
      const body = line.slice(deep)
      const indent = ' '.repeat(deep * 2)
      const quoted = body.includes('`') || body.includes('"') ? body : body.replaceAll("'", '"')
      if (/\)? \{$/.test(quoted) && !quoted.includes('=>')) return [indent + quoted.slice(0, -2), `${indent}{`]
      return [quoted === '' ? '' : indent + quoted + (/[\w)'"`\]]$/.test(quoted) && !/^\/\/|^\}/.test(quoted) ? ';' : '')]
    })
    .join('\n')

export interface MadeFork {
  /** The customer. */
  name: string
  /** Commits of the base that it has. */
  from: 'first' | 'head'
  /** What its own commits change; null takes a file away. */
  changes: Array<Record<string, string | null>>
}

export const NORDWIND: MadeFork = {
  name: 'Nordwind',
  from: 'head',
  changes: [
    // a formatter over the whole product, and the invoices in another folder
    Object.fromEntries([...Object.entries({ ...FIRST, 'src/cards/card.ts': CARD }).flatMap(([path, text]) => (!path.endsWith('.ts') ? [] : path.startsWith('src/invoices/') ? [[path, null], [path.replace('src/invoices/', 'src/billing/'), formatted(text)]] : [[path, formatted(text)]]))]),
    { 'src/refunds/refund.ts': formatted(REFUND.replaceAll('500', '200')) },
  ],
}
export const SUEDHAFEN: MadeFork = {
  name: 'Südhafen',
  from: 'head',
  changes: [
    { 'src/invoices/datev.ts': DATEV },
    { 'src/reports/monthly.ts': null },
    { 'src/session/session.ts': SESSION.replace('const MINUTES = 30', 'const MINUTES = 8 * 60') },
    // the due date in a file of its own
    { 'src/invoices/invoice.ts': INVOICE.slice(0, INVOICE.indexOf('\nexport function dueDate')), 'src/invoices/due.ts': INVOICE.slice(INVOICE.indexOf('export function dueDate')) },
  ],
}
export const ALTSTADT: MadeFork = {
  name: 'Altstadt',
  from: 'first',
  changes: [{ 'src/refunds/mail.ts': `// Altstadt GmbH, 2024\n${MAIL}`, 'src/reports/yearly.ts': `/* Asked for by the board. */\n${YEARLY}` }],
}
export const FORKS = [NORDWIND, SUEDHAFEN, ALTSTADT] as const

/** The features that the project describes, by what they link; nobody described the session. */
export const FEATURES = [
  { name: 'refunds', title: 'Refunds', folder: 'src/refunds', rules: ['REQ-REF-001 A refund over 500 EUR waits for a manager.', 'REQ-REF-002 The customer gets a mail about the refund.'] },
  { name: 'invoices', title: 'Invoices', folder: 'src/invoices', rules: ['REQ-INV-001 An invoice has 19% VAT.', 'REQ-INV-002 An invoice is due after 30 days.'] },
  { name: 'reports', title: 'Reports', folder: 'src/reports', rules: ['REQ-REP-001 The orders of a month are exported as a CSV file.', 'REQ-REP-002 The orders of a year are added up by month.'] },
  { name: 'card-payments', title: 'Card payments', folder: 'src/cards', rules: ['REQ-CAR-001 A card that has expired is refused.'] },
] as const

/** The five things that are really different, with where they are said. */
export const DIFFERENCES = [
  { fork: 'Nordwind', row: 'refunds', about: 'the limit of a refund: 200 EUR', verdict: 'different', cause: 'fork' },
  { fork: 'Südhafen', row: 'invoices', about: 'an export for DATEV', verdict: 'different', cause: 'fork' },
  { fork: 'Südhafen', row: 'reports', about: 'no monthly report', verdict: 'different', cause: 'fork' },
  { fork: 'Südhafen', row: '/src/session', about: 'a session of 8 hours', verdict: 'different', cause: 'fork' },
  { fork: 'Altstadt', row: 'card-payments', about: 'no card payments yet', verdict: 'missing', cause: 'base' },
] as const

/** Commits of the base after Altstadt was forked. */
export const BEHIND = 2_000

/** The commits of the base, each with what it changes. */
function baseCommits(count: number): Array<Record<string, string | null>> {
  return [FIRST, ...Array.from({ length: count }, (_, i) => ({ 'CHANGELOG.md': `${i + 2}\n`, ...(i === Math.floor(count / 2) ? { 'src/cards/card.ts': CARD } : {}) }))]
}

export const headOf = (commits: ReadonlyArray<Record<string, string | null>>): Files => {
  const files: Record<string, string | null> = Object.assign({}, ...commits)
  return Object.fromEntries(Object.entries(files).flatMap(([path, text]) => (text === null ? [] : [[path, text]])))
}

/** A repository's commits, oldest first. The ones it shares with the others are the same, so they get the same ids. */
export const historyOf = (fork: MadeFork | null, behind = BEHIND): Array<Record<string, string | null>> => {
  const base = baseCommits(behind)
  return fork === null ? base : [...(fork.from === 'first' ? base.slice(0, 1) : base), ...fork.changes]
}

/** Writes a history to the branch `main` of a bare repository, in one go: 2,000 commits take less than a second. */
export function writeHistory(gitDir: string, commits: ReadonlyArray<Record<string, string | null>>, opts: { message?: string } = {}): string {
  const encode = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`
  const stream = commits.map((files, i) => {
    const changes = Object.entries(files).map(([path, text]) => (text === null ? `D ${path}\n` : `M 100644 inline ${path}\n${encode(text)}`))
    return `commit refs/heads/main\nmark :${i + 1}\ncommitter Kontor <dev@kontor.test> ${1_700_000_000 + i * 3_600} +0000\n${encode(opts.message ?? 'a change')}${i > 0 ? `from :${i}\n` : ''}${changes.join('')}\n`
  })
  const git = (args: string[], stdin?: string) => {
    const done = Bun.spawnSync(['git', '-C', gitDir, ...args], { stdin: stdin === undefined ? undefined : Buffer.from(stdin) })
    if (done.exitCode !== 0) throw new Error(`git ${args[0]}: ${done.stderr.toString()}`)
    return done.stdout.toString().trim()
  }
  git(['fast-import', '--quiet', '--force'], stream.join(''))
  return git(['rev-parse', 'refs/heads/main'])
}

// ── who reads it ────────────────────────────────────────────────────────────

/** What the model knows about code: the lines of a subject, what they say of the product, and which rule of a feature is about it. */
const KNOWS: Array<{ title: string; lines: RegExp; says: (line: string) => string; rule?: RegExp; value?: string }> = [
  { title: 'Lower limit for refunds', lines: /amount > \d+|refund over \d+/, says: (l) => `A refund over ${/\d+/.exec(l)![0]} EUR waits for a manager.`, rule: /refund over \d+ EUR/, value: 'Refund limit' },
  { title: 'Export for DATEV', lines: /datevExport|invoices\.ofMonth|invoices\.map|join\('\\r\\n'\)/, says: () => 'The invoices of a month are exported for DATEV.' },
  { title: 'Monthly report', lines: /monthlyReport|orders\.ofMonth|o\.customer\.name|join\('\\n'\)/, says: () => 'The orders of a month are exported.', rule: /orders of a month/ },
  { title: 'Longer session', lines: /MINUTES =/, says: (l) => `A session ends after ${l.split('=')[1]!.trim()} minutes.` },
]
interface Line {
  base: string | null
  fork: string | null
  mark: string
  baseLine: number | null
  forkLine: number | null
  text: string
}
/** The lines that a prompt shows, as a reader of it finds them. */
function linesIn(prompt: string): Line[] {
  let file = { base: null as string | null, fork: null as string | null }
  return prompt.slice(prompt.indexOf('<untrusted_difference>'), prompt.indexOf('</untrusted_difference>')).split('\n').flatMap((line): Line[] => {
    const head = /^### (\S+?)(?:, in the fork (\S+))? \((.*)\)$/.exec(line)
    if (head) {
      file = { base: head[3]!.startsWith('only in the fork') ? null : head[1]!, fork: head[3]!.startsWith('not in the fork') ? null : (head[2] ?? head[1]!) }
      return []
    }
    const code = /^([ \d]{6}) ([ \d]{6}) (base|fork| {4}) \| (.*)$/.exec(line)
    if (!code) return []
    const number = (s: string) => (s.trim() === '' ? null : Number(s))
    return [{ ...file, baseLine: number(code[1]!), forkLine: number(code[2]!), mark: code[3]!, text: code[4]! }]
  })
}
const SAYS_NOTHING = /^[\s{}()\];,]*$|^\s*import |^\s*\/\//
/**
 * A model that is a script: it reads nothing but the prompt, knows what a few lines of code do, as a model does, and calls every
 * other line that it is shown a difference of its own.
 */
export function scriptedModel(prompt: string): string {
  const shown = linesIn(prompt).filter((l) => l.mark.trim() !== '')
  const rules = [...(/<untrusted_feature [^>]*>\n([\s\S]*?)<\/untrusted_feature>/.exec(prompt)?.[1] ?? '').matchAll(/^(REQ-[\w-]+|#\d+): (.*)$/gm)].map((m) => ({ name: m[1]!, text: m[2]! }))
  const known = KNOWS.flatMap(({ title, lines, says, rule, value }) => {
    const [base, fork] = (['base', 'fork'] as const).map((mark) => shown.filter((l) => l.mark === mark && lines.test(l.text)))
    if (base!.length + fork!.length === 0) return []
    const side = (of: Line[], which: 'base' | 'fork') => (of.length === 0 ? null : { line: of[0]!.text, says: says(of[0]!.text), path: of[0]![which], from: of[0]![`${which}Line`], to: of.at(-1)![`${which}Line`] })
    const about = rule && rules.find((r) => rule.test(r.text))
    return [{ title, rule: about?.name ?? null, rule_in_fork: about && fork!.length > 0 ? about.text.replace(/\d+(?= EUR)/, /\d+/.exec(fork![0]!.text)?.[0] ?? '$&') : null, value_name: value ?? null, base: side(base!, 'base'), fork: side(fork!, 'fork') }]
  })
  // a line it cannot place is something that a person would have to look at
  const other = shown.filter((l) => !SAYS_NOTHING.test(l.text) && !KNOWS.some((k) => k.lines.test(l.text)))
  const strange = other.map((l) => ({ title: `Unknown: ${l.text}`, base: l.mark === 'base' ? { line: l.text, says: l.text, path: l.base, from: l.baseLine, to: l.baseLine } : null, fork: l.mark === 'fork' ? { line: l.text, says: l.text, path: l.fork, from: l.forkLine, to: l.forkLine } : null }))
  return `\`\`\`fork-differences\n${JSON.stringify({ differences: [...known, ...strange] })}\n\`\`\`\n`
}
