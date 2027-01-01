/**
 * WHL-2 test data: the tree of a made-up shop for outdoor equipment as the platform answers it, one as large as somebody likes, and a
 * service that keeps a tree in memory by the rules of the real one (`apps/platform-api/src/specs/recovery/tree-service.ts`).
 */
import { RECOVERY_TREE_LIMITS as L, type ProjectModelWords, type RecoveryFeature, type RecoveryRun, type RecoveryTree, type RecoveryTreeChange, type RecoveryTreeDifference, type SetRecoveryModelBody } from '@nexgile/platform-client'
import { ASSUMED_TREE_RATES, changeTree, chosenBranches, decideTree, TREE_MODEL_FACTORS, treeCount, treeDecision, treeOfDraft, type DraftFeature } from '@nexgile/spec-model/product-tree'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { AT, run, SHOP } from './fixtures'

export const treeId = (n: number): string => `00000000-0000-4000-9000-${n.toString(16).padStart(12, '0')}`
export const HANDBOOK = treeId(0xf001)
const LIMITS = { features: L.features, levels: L.levels, sentenceChars: L.sentenceChars, places: L.places, sources: L.sources, differences: L.differences }

const place = (path: string, files: number) => ({ repositoryId: SHOP.id, repository: SHOP.fullName, path, files })
const differs = (short: string, text: string): RecoveryTreeDifference => ({ kind: 'differs', short, text })
const handbook = (at: string) => ({ kind: 'document' as const, fileId: HANDBOOK, title: 'Shop handbook', at })

const code = (path: string, files: number) => ({ places: [place(path, files)], files })
const SHOP_TREE: DraftFeature[] = [
  { name: 'Catalogue and search', code: 'CAT', sentence: 'Catalogue service, web, phone', ...code('src/catalogue/*', 6), requirements: 8, parts: [
    { name: 'Browse and filter', code: 'CAT-B', sentence: 'By brand and type, nine on a page', ...code('src/catalogue/browse/', 38), requirements: 9 },
    { name: 'Search by meaning', code: 'CAT-S', sentence: 'Only while the assistant is on', ...code('src/catalogue/search/', 21), requirements: 7 },
    { name: 'Look at one product', code: 'CAT-L', sentence: 'Pictures, price, stock', ...code('src/catalogue/product/', 24), requirements: 6 },
    { name: 'Change the catalogue', code: 'CAT-C', sentence: 'For the people of the shop', ...code('src/catalogue/admin/', 30), requirements: 8 },
  ] },
  { name: 'Basket', code: 'BSK', sentence: 'Basket service, web, phone', ...code('src/basket/*', 9), requirements: 6, sources: [handbook('page 6')], differences: [differs('handbook says 7 days', 'The handbook keeps a basket for 7 days, the code for 30.'), differs('99 or 50', 'The handbook allows 50 of one product, the code 99.')], parts: [
    { name: 'Change a basket', code: 'BSK-P', sentence: 'Quantity, remove, empty', ...code('src/basket/change/', 22), requirements: 7 },
    { name: 'Take a basket along', code: 'BSK-T', sentence: 'From the phone to the web', ...code('src/basket/sync/', 14), requirements: 5 },
  ] },
  { name: 'Checkout and orders', code: 'ORD', sentence: 'Order service, web', ...code('src/orders/*', 12), requirements: 8, sources: [handbook('page 12')], differences: [differs('no card needed', 'The handbook allows an order without a card, the code asks for one.')], parts: [
    { name: 'Place an order', code: 'ORD-P', sentence: 'Address, card, confirmation', ...code('src/orders/place/', 41), requirements: 11 },
    { name: 'Cancel an order', code: 'ORD-C', sentence: 'Refused after payment', ...code('src/orders/cancel/', 12), requirements: 5, sources: [handbook('page 14')], differences: [differs('handbook says allowed', 'The handbook lets a customer cancel after the payment, the code refuses it.')] },
    { name: 'See old orders', code: 'ORD-S', sentence: 'List, one order, its state', ...code('src/orders/history/', 16), requirements: 5 },
  ] },
  { name: 'Grace period, stock and payment', code: 'FUL', sentence: 'Two services in the background', ...code('src/fulfilment/*', 10), requirements: 7, parts: [
    { name: 'Check the stock', code: 'FUL-S', sentence: 'One item missing cancels the order', ...code('src/fulfilment/stock/', 18), requirements: 6, differences: [differs('handbook says it goes on', 'The handbook sends the other items, the code cancels the whole order.')] },
    { name: 'Take the payment', code: 'FUL-P', sentence: 'After the grace period', ...code('src/fulfilment/payment/', 20), requirements: 6 },
  ] },
  { name: 'Accounts and sign-in', code: 'ACC', sentence: 'Sign-in service', ...code('src/accounts/*', 14), requirements: 8, parts: [
    { name: 'Reset a password', code: 'ACC-R', sentence: 'By email', ...code('src/accounts/reset/', 9), requirements: 5 },
    { name: 'Use a second factor', code: 'ACC-U', sentence: 'With an app on the phone', ...code('src/accounts/second/', 11), requirements: 5 },
  ] },
  { name: 'Partner webhooks', code: 'WEB', sentence: 'Webhook service', ...code('src/webhooks/*', 11), requirements: 5, parts: [{ name: 'Send again', code: 'WEB-S', sentence: 'When a partner did not answer', ...code('src/webhooks/retry/', 6), requirements: 4 }] },
  { name: 'Shopping assistant', code: 'AST', sentence: 'Web, assistant', ...code('src/assistant/', 26), requirements: 8 },
  { name: 'Phone app', code: 'APP', sentence: 'Two systems of phones', ...code('src/phone/', 94), requirements: 7 },
  { name: 'Orders of a company', code: 'COM', sentence: 'Several people, one bill', ...code('src/company/', 28), requirements: 7 },
]

let next = 0
const featuresOf = (draft: readonly DraftFeature[], first: number): RecoveryFeature[] => {
  let n = first
  return treeOfDraft(draft, { newId: () => treeId(++n), limits: LIMITS })
}

export const tree = (over: Partial<RecoveryTree> = {}): RecoveryTree => {
  const features = over.features ?? featuresOf(SHOP_TREE, 0)
  const leftOut: RecoveryTree['leftOut'] = [
    { why: 'plan_only', text: 'Gift cards', files: 0, places: [] },
    { why: 'tests', text: 'Tests and sample data', files: 118, places: [place('tests/', 118)] },
    { why: 'tools', text: 'Build scripts', files: 23, places: [place('build/', 23)] },
  ]
  const shared: RecoveryTree['shared'] = [
    { name: 'Message bus', sentence: 'Carries what happened from service to service', files: 34, places: [place('src/bus/', 34)] },
    { name: 'Shared code', sentence: '', files: 41, places: [place('src/shared/', 41)] },
  ]
  return {
    version: 1,
    features,
    read: [
      { kind: 'repository', id: SHOP.id, name: SHOP.fullName, files: 708, read: 708, why: null },
      { kind: 'knowledge', id: HANDBOOK, name: 'Shop handbook', files: 1, read: 1, why: null, amount: { unit: 'pages', count: 24 }, date: '2023-05' },
      { kind: 'knowledge', id: null, name: 'Interview, customer service', files: 1, read: 1, why: null, amount: { unit: 'minutes', count: 18 } },
      { kind: 'tickets', id: null, name: 'Tickets of the shop', files: 212, read: 212, why: null },
      { kind: 'documents', id: null, name: 'Pages of the project', files: 9, read: 7, why: 'no_text' },
    ],
    leftOut,
    shared,
    count: treeCount(features, { leftOut, shared }),
    closed: 0,
    rates: ASSUMED_TREE_RATES,
    factors: TREE_MODEL_FACTORS,
    mayBeWeaker: false,
    model: 'recommended',
    budgetUsd: 25,
    spentUsd: 0,
    ask: null,
    approvers: [],
    allowed: ['change', 'ask', 'approve', 'budget'],
    ...over,
  }
}

/** WHL-7: the shop was planned here before a line of it was there. `all`: each feature has its page, and not only the orders, the basket and the assistant. */
export function plannedTree(all = false): RecoveryTree {
  const now = tree()
  const isPlanned = (f: RecoveryFeature) => all || /^(?:ORD|BSK|AST)/.test(f.code)
  const features = now.features.map((f): RecoveryFeature => {
    if (!isPlanned(f)) return f
    const own = { ...f, documentId: `${f.id.slice(0, 9)}1${f.id.slice(10)}`, documentName: f.name.toLowerCase().replaceAll(' ', '-') }
    if (f.code === 'AST') return { ...own, files: 0, places: [] }
    if (f.code === 'ORD-S') return { ...own, differences: [{ kind: 'differs', short: 'no invoice to load', text: 'The page asks for the invoice of an old order as a file, and nothing in the code makes one.', notBuilt: true }] }
    return own
  })
  return tree({ features, budgetUsd: null })
}

const paper = (title: string) => ({ kind: 'document' as const, fileId: HANDBOOK, title, at: null })
const told = { kind: 'description' as const, fileId: null, title: 'Description of the project', at: null }
const said = { kind: 'answers' as const, fileId: null, title: 'Answers in Get started', at: null }
const page = { kind: 'page' as const, fileId: null, documentId: treeId(0xf002), documentName: 'users', title: 'Users and journeys', at: null }
const INVOICE_TREE: DraftFeature[] = [
  { name: 'Handling invoices', code: 'INV', sentence: 'From the email to the ledger', requirements: 4, parts: [
    { name: 'Receiving an invoice', code: 'INV-R', sentence: 'By email, or a clerk uploads the file', requirements: 8, sources: [paper('Brief.md')] },
    { name: 'Correcting what was read', code: 'INV-C', sentence: 'A clerk sees the page beside the fields', requirements: 7, sources: [paper('Brief.md'), page] },
    { name: 'Approving an invoice', code: 'INV-A', sentence: 'Who may say yes depends on the amount', requirements: 11, sources: [told, paper('Brief.md'), paper('Minutes.vtt'), said], differences: [{ kind: 'contradicts', short: '5,000 or 10,000 euros', text: 'The brief lets one person approve up to 5,000 euros, the minutes of 10 December up to 10,000.' }] },
    { name: 'Naming a deputy', code: 'INV-D', sentence: 'For the days on which somebody is away', requirements: 5, sources: [paper('Minutes.vtt')] },
  ] },
  { name: 'Keeping the suppliers', code: 'SUP', sentence: 'New bank details need a second person', requirements: 7, sources: [paper('Brief.md')] },
  { name: 'Seeing who did what', code: 'LOG', sentence: 'An auditor reads each step, and nobody can change it', requirements: 5, idea: 'An auditor asks for it from the first day.', parts: [{ name: 'Taking the record along', code: 'LOG-E', sentence: 'As a file for the auditor', requirements: 2, idea: 'Auditors work with files.' }] },
  { name: 'Export for the tax adviser', code: 'EXP', sentence: 'Once a month, as a file', requirements: 4, later: true, sources: [paper('Brief.md')] },
]

/** WHL-7: a product that nobody built yet, made of what people wrote for it. */
export const newTree = (over: Partial<RecoveryTree> = {}): RecoveryTree => ({
  ...tree({ features: featuresOf(INVOICE_TREE, 0x3000) }),
  isNew: true,
  productPages: 4,
  read: [
    { kind: 'description', id: null, name: 'Description of the project', files: 1, read: 1, why: null },
    { kind: 'page', id: treeId(0xf002), name: 'Users and journeys', files: 1, read: 1, why: null, date: '2026-12-01' },
    { kind: 'answers', id: null, name: 'Answers in Get started', files: 1, read: 1, why: null, date: '2026-12-20' },
    { kind: 'knowledge', id: HANDBOOK, name: 'Brief.md', files: 1, read: 1, why: null, date: '2026-11-24' },
    { kind: 'knowledge', id: treeId(0xf003), name: 'Minutes.vtt', files: 1, read: 1, why: null, amount: { unit: 'minutes', count: 30 }, date: '2026-12-10' },
  ],
  leftOut: [{ why: 'not_wanted', text: 'Paying the invoices', files: 0, places: [] }],
  shared: [],
  count: { files: 0, inFeatures: 0, shared: 0, leftOut: 0 },
  questions: [
    { id: 'q1', text: 'Shall invoices on paper be scanned?', why: 'It adds a feature with its own screen.', options: [{ label: 'No, email only', pro: 'Less to build', con: 'Paper is typed by hand' }, { label: 'Yes, at the post desk', pro: 'Everything is in one place', con: 'Somebody has to scan every day' }], recommended: 0, answer: null },
    { id: 'q2', text: 'May a supplier see the state of an invoice?', why: 'It opens the product to people outside.', options: [{ label: 'No', pro: 'Nobody outside signs in', con: 'Suppliers go on calling' }, { label: 'Yes, with a link', pro: 'Fewer calls', con: 'The link can be passed on' }], recommended: 0, answer: null },
    { id: 'q3', text: 'Who enters the cost centre?', why: '', options: [{ label: 'The clerk', pro: '', con: '' }, { label: 'Whoever ordered', pro: 'They know it', con: '' }], recommended: 1, answer: { option: 1, text: 'Whoever ordered', person: { id: treeId(0xe2), name: 'Olivia Owner' }, at: AT } },
  ],
  needs: ['Who approves when a manager is away for months?', 'How long the invoices are kept'],
  allowed: ['change', 'ask', 'answer', 'approve', 'budget'],
  ...over,
})

/** `tops` features with nine parts each. */
export const bigTree = (features: number): RecoveryTree => {
  const draft: DraftFeature[] = Array.from({ length: Math.ceil(features / 10) }, (_, i) => ({
    name: `Feature ${i + 1}`,
    sentence: `What people do with number ${i + 1}`,
    ...code(`src/feature${i + 1}/*`, 5),
    parts: Array.from({ length: 9 }, (_, j) => ({ name: `Part ${j + 1} of ${i + 1}`, sentence: `The part ${j + 1} of the feature ${i + 1}, in one sentence of a usual length`, ...code(`src/feature${i + 1}/part${j + 1}/`, 12) })),
  }))
  return tree({ features: featuresOf(draft, 0x1000).slice(0, features) })
}

export const treeRun = (over: Partial<RecoveryRun> = {}): RecoveryRun =>
  run({ state: 'planned', treeVersion: 1, startedAt: null, startedBy: null, areas: { waiting: 0, running: 0, done: 0, failed: 0, left_out: 0 }, files: 0, filesDone: 0, budgetUsd: 25, spentUsd: 0, estimate: null, timeLeft: null, documents: 0, created: 0, questions: 0, toReview: { areas: 0, documents: 0 }, allowed: ['stop', 'budget'], ...over })

/** An answer that is no success, as the platform client throws it. */
export const refusedWith = (code: string, reason?: string, status = 409) => Object.assign(new Error(code), { code, status, ...(reason ? { details: { reason } } : {}) })

/** TIM-3: an organisation with a strong model and a quick one. */
export const TWO_MODELS: ProjectModelWords = { canChoose: true, isSet: true, words: { recommended: { model: 'middle-model', insteadOf: null }, strong: { model: 'large-model', insteadOf: null }, quick: { model: 'small-model', insteadOf: null } } }

/** The service with one tree. `before` runs ahead of each call: it can wait, throw (nothing is done then) or return `lost` (it is done, and the answer does not come). */
export class TreeService {
  now: RecoveryTree
  run: RecoveryRun
  words: ProjectModelWords = { canChoose: false, isSet: false, words: null }
  readonly calls: Array<{ name: string; body?: unknown }> = []
  before: (name: string) => Promise<'lost' | void> | 'lost' | void = () => {}
  private readonly answered = new Map<string, unknown>()
  private readonly undoable: Array<Pick<RecoveryTree, 'features' | 'questions'>> = []

  constructor(first: RecoveryTree = tree(), firstRun: RecoveryRun = treeRun()) {
    this.now = first
    this.run = firstRun
  }

  /** What somebody else does. */
  change(change: RecoveryTreeChange, by: 'person' | 'agent' = 'person'): string[] {
    if (change.do === 'use_document') {
      const { fileId, use } = change
      if (!this.now.read.some((r) => r.id === fileId && r.otherProduct)) throw refusedWith('conflict', 'tree_document_gone')
      this.now = { ...this.now, read: this.now.read.map((r) => (r.id === fileId && r.otherProduct ? { ...r, otherProduct: { ...r.otherProduct, isUsed: use } } : r)) }
      return []
    }
    const made = changeTree(this.now.features, change, { by, newId: () => treeId(0x9000 + ++next), limits: LIMITS })
    if (!made.ok) throw made.reason === 'version' ? refusedWith('version_conflict') : refusedWith('conflict', `tree_${made.reason === 'gone' ? 'feature_gone' : made.reason}`)
    this.undoable.push(this.now)
    this.put({ features: made.features, allowed: [...new Set([...this.now.allowed, 'undo' as const])] })
    return made.touched
  }

  /** All of it or nothing, and one step to take back. */
  private changeAll(changes: readonly RecoveryTreeChange[]): void {
    const [before, tree, run] = [this.undoable.length, this.now, this.run]
    try {
      for (const change of changes) this.change(change)
    } catch (error) {
      this.undoable.length = before
      Object.assign(this, { now: tree, run })
      throw error
    }
    this.undoable.length = before + 1
  }

  put(over: Partial<RecoveryTree>): void {
    const next = { ...this.now, ...over }
    this.now = { ...next, version: this.now.version + 1, count: treeCount(next.features, next) }
    this.run = { ...this.run, treeVersion: this.now.version }
  }

  private answer(name: string, input: { body?: unknown; query?: { path?: string; file?: string } }): unknown {
    const body = input.body as never
    switch (name) {
      case 'specs.recovery.tree.get':
        return this.now
      case 'specs.modelWords.get':
        return this.words
      case 'specs.recovery.setModel': {
        const { word, mayBeWeaker, was } = body as SetRecoveryModelBody
        const model = this.run.model!
        if (model.word !== was.word || model.mayBeWeaker !== was.mayBeWeaker) throw refusedWith('conflict', 'recovery_model_changed')
        this.run = { ...this.run, model: { ...model, word: word ?? model.word, mayBeWeaker: mayBeWeaker ?? model.mayBeWeaker } }
        return this.run
      }
      case 'specs.recovery.get':
        return this.run
      case 'specs.automations.overview':
        return { lines: [{ id: 'compare', on: false, missing: null, adminsOnly: false, plan: { firstCheck: null }, month: { cost: { each: 0.1, runs: 20, usd: 2, basis: 'usual', mostUsd: 20, withoutPrice: false }, would: { runs: 0, usd: 0 } } }], canManage: true, canSetRisky: true }
      case 'specs.automations.switchLine':
        if (this.run.state !== 'running') throw refusedWith('conflict')
        return {}
      case 'specs.recovery.areas':
        return { items: [], next: null }
      case 'specs.recovery.tree.change':
        this.changeAll((body as { changes: RecoveryTreeChange[] }).changes)
        return this.now
      case 'specs.recovery.tree.undo': {
        if ((body as { version: number }).version !== this.now.version) throw refusedWith('version_conflict')
        const before = this.undoable.pop()
        if (!before) throw refusedWith('conflict', 'tree_no_change')
        this.put({ features: before.features.map((f) => ({ ...f, version: f.version + 2 })), questions: before.questions, allowed: this.now.allowed.filter((a) => a !== 'undo' || this.undoable.length > 0) })
        return this.now
      }
      case 'specs.recovery.tree.ask':
        this.now = { ...this.now, allowed: this.now.allowed.filter((a) => a !== 'ask'), ask: { id: treeId(0x8000 + ++next), text: (body as { text: string }).text, person: { id: treeId(0xe1), name: 'Eddie Editor' }, at: AT, state: 'working', answer: null, error: null, featureIds: [], skipped: 0, jobId: treeId(0x7000) } }
        return this.now
      case 'specs.recovery.tree.answer': {
        const { questionId, option, text } = body as { questionId: string; option?: number; text?: string }
        const question = this.now.questions?.find((q) => q.id === questionId)
        if (!question || (option !== undefined && !question.options[option])) throw refusedWith('conflict', 'tree_question_gone')
        if (this.now.ask?.state === 'working') throw refusedWith('conflict', 'tree_asked')
        const said = text ?? question.options[option!]!.label
        const isAsMade = option === question.recommended && question.answer === null
        const wants = isAsMade ? (question.options[option!]!.wants ?? []) : []
        if (wants.length > 0) {
          this.undoable.push(this.now)
          this.put({ features: decideTree(this.now.features, treeDecision(question.text, said, wants), { by: 'person', newId: () => treeId(0x9000 + ++next), limits: LIMITS }), allowed: [...new Set([...this.now.allowed, 'undo' as const])] })
        }
        this.now = {
          ...this.now,
          questions: this.now.questions!.map((q) => (q === question ? { ...q, answer: { option: option ?? null, text: said, person: { id: treeId(0xe1), name: 'Eddie Editor' }, at: AT } } : q)),
          ...(isAsMade ? {} : { ask: { id: treeId(0x8000 + ++next), text: `${question.text}\n→ ${said}`, person: { id: treeId(0xe1), name: 'Eddie Editor' }, at: AT, state: 'working', answer: null, error: null, featureIds: [], skipped: 0, jobId: null }, allowed: this.now.allowed.filter((a) => a !== 'ask' && a !== 'answer') }),
        }
        return this.now
      }
      case 'specs.recovery.tree.approve': {
        const { version, only } = body as { version: number; only?: string[] }
        if (version !== this.now.version) throw refusedWith('version_conflict')
        const chosen = new Set((only ? chosenBranches(this.now.features, only) : this.now.features).map((f) => f.id))
        this.now = { ...this.now, features: this.now.features.map((f) => (chosen.has(f.id) && f.state === 'in' ? { ...f, approvedAt: AT } : f)) }
        this.run = { ...this.run, state: 'running', startedAt: AT, areas: { ...this.run.areas, waiting: chosen.size }, allowed: ['pause', 'stop'], areasMark: `${version}` }
        return this.run
      }
      case 'specs.recovery.tree.place': {
        const files = [`${input.query!.path!.replace(/\*$/, '')}one.ts`, `${input.query!.path!.replace(/\*$/, '')}two.ts`]
        const { file } = input.query!
        return { repository: SHOP.fullName, commitSha: 'a'.repeat(40), files, more: 0, file: file ? { path: file, text: `export const name = '${file}'\n`, cut: false, url: `https://github.com/acme/shop/blob/main/${file}` } : null, error: null }
      }
      default:
        throw refusedWith('not_found', undefined, 404)
    }
  }

  readonly client = {
    call: async (name: string, input: { body?: unknown; query?: { path?: string; file?: string } }, options?: { idempotencyKey?: string }) => {
      this.calls.push({ name, ...(input.body ? { body: input.body } : {}) })
      const key = options?.idempotencyKey && `${name} ${options.idempotencyKey}`
      const how = await this.before(name)
      const answer = key && this.answered.has(key) ? this.answered.get(key) : this.answer(name, input)
      if (key) this.answered.set(key, answer)
      if (how === 'lost') throw Object.assign(new Error('the line is gone'), { code: 'network', status: 0 })
      return structuredClone(answer)
    },
  } as unknown as SpecsClient
}
