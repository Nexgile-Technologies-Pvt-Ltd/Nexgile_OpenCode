/** WIS-2: a made-up shop in three repositories, and the answers of a server about them, for the questions about code in the chat that needs no workspace. */
import type { Page, Route } from '@playwright/test'
import type { CoworkCodePlace, CoworkCodeSaid, HostedCodeIndex, HostedCodeSettings, RouteResponse, ROUTES } from '@nexgile/platform-client'

const lines = (n: number, text: string) => Array.from({ length: n }, () => text)
/** `n` lines, and then these: so what is meant stands at a line that a test can name. */
const after = (n: number, text: string, ...code: string[]) => `${[...lines(n, text), ...code].join('\n')}\n`

export const CONFIRM = 'src/orders/confirm.ts'
export const SEND = 'src/send.ts'
export const REFUND = 'refund.py'
/** Where mails to customers are sent: orders over a queue, refunds on their own. */
export const SHOP: Readonly<Record<'shop-demo' | 'warehouse' | 'mail-worker', Record<string, string>>> = {
  'shop-demo': {
    [CONFIRM]: after(54, '// The way of an order, step by step.', '/** Confirms an order, and tells the customer by mail. */', 'export async function confirm(order: Order) {', "  await orders.set(order.id, 'confirmed')", "  await queue.add('mail', { to: order.customer, template: 'confirmed' })", '}'),
    'src/queue.ts': 'export const queue = { add: async (kind: string, job: object) => jobs.insert({ kind, job, tries: 0 }) }\n',
  },
  warehouse: {
    [REFUND]: after(136, '# How a refund is made, step by step.', 'def refund(order):', '    """Pays back, and tells the customer by mail."""', '    bank.pay_back(order.payment)', '    smtp.send(order.customer, "Your refund is on its way")'),
    'stock.py': 'def left(article):\n    return shelf.count(article)\n',
  },
  'mail-worker': {
    [SEND]: after(18, '// Takes the mails out of the queue.', 'export async function send(job: Mail) {', '  const text = render(job.template, job.data)', '  await smtp.sendMail({ to: job.to, text })', '  await done(job.id)', '}'),
  },
}

const COMMITS = { 'shop-demo': '9f3ab21', warehouse: '77c01de', 'mail-worker': '9f3ab21' } as const
const idOf = (n: number) => `01a2cd67-0000-7000-8000-${String(n).padStart(12, '0')}`

export const settings = (over: Partial<HostedCodeSettings> = {}): HostedCodeSettings => ({ scope: 'all', limit: null, counts: { waiting: 0, working: 0, ready: 3, failed: 0, off: 0, over_limit: 0 }, supported: true, mayManage: true, ...over })
export const indexed = (n: number, fullName: string, over: Partial<HostedCodeIndex> = {}): HostedCodeIndex => ({
  repositoryId: idOf(n), fullName, htmlUrl: `https://github.example.test/${fullName}`, state: 'ready', choice: null, step: null,
  index: { commit: '9f3ab21'.padEnd(40, '0'), commitUrl: null, pushedAt: null, builtAt: new Date(Date.now() - 120_000).toISOString(), files: 12, filesTotal: 12, bytes: 1_000, hasGraph: true }, isBehind: false, error: null, graphError: null, againAt: null, ...over,
})
export const THREE = (['shop-demo', 'warehouse', 'mail-worker'] as const).map((name, i) => indexed(i + 1, `acme/${name}`))

export function place(repository: keyof typeof SHOP, path: string, line: number, over: Partial<CoworkCodePlace> = {}): CoworkCodePlace {
  const commit = COMMITS[repository].padEnd(40, '0')
  const from = Math.max(1, line - 8)
  return {
    at: `${repository}/${path}:${line}`, repositoryId: THREE.find((one) => one.fullName === `acme/${repository}`)!.repositoryId, provider: 'github', repository: `acme/${repository}`, path, line, commit, branch: 'main',
    url: `https://github.example.test/acme/${repository}/blob/${commit}/${path}#L${line}`, from, text: SHOP[repository][path]!.replace(/\n$/, '').split('\n').slice(from - 1, line + 12).join('\n'), ...over,
  }
}
export const PLACES = [place('shop-demo', CONFIRM, 58), place('mail-worker', SEND, 21), place('warehouse', REFUND, 140)]
export const said = (over: Partial<CoworkCodeSaid> = {}): CoworkCodeSaid => ({ pieces: 9, repositories: 3, seconds: 4, usd: 0.02, places: PLACES, lost: [], missing: [], missingCount: 0, gone: [], old: [], heldBack: 0, problem: null, ...over })
export const ANSWER = `In two places. Orders put a job into a queue \`${PLACES[0]!.at}\`, and the mail worker sends it \`${PLACES[1]!.at}\`. Refunds do it on their own and skip the queue \`${PLACES[2]!.at}\`, so they are not tried again when it fails.`

export type Line = Record<string, unknown>
/** What the server says to a question about code, line by line. */
export const answered = (text: string, code: CoworkCodeSaid | null = said(), steps: Line[] = [{ do: 'search', of: 'mail customer' }, { do: 'read', of: SEND, repository: 'mail-worker' }]): Line[] =>
  [{ model: 'made-up' }, ...steps.map((step) => ({ step })), { text }, { done: true, scope: null, ...(code && { code }) }]
export const stream = (route: Route, all: Line[]) => route.fulfill({ contentType: 'application/x-ndjson', body: `${all.map((one) => JSON.stringify(one)).join('\n')}\n` })

export interface MadeUp {
  /** The bodies of the questions, in their order. */
  asked: Array<{ message: string; turns: unknown[]; code?: { depth: string; repositoryIds?: string[] } }>
  /** What each question gets. */
  says: (body: MadeUp['asked'][number], n: number, route: Route) => Line[] | Promise<Line[] | null>
  repositories: HostedCodeIndex[]
  settings: HostedCodeSettings
  problem: 'not_linked' | 'host_unavailable' | null
}
/** The index and the chat of the page answer from here; everything else is the stack's. */
export async function madeUpCode(page: Page, over: Partial<MadeUp> = {}): Promise<MadeUp> {
  const now: MadeUp = { asked: [], says: () => answered(ANSWER), repositories: THREE, settings: settings(), problem: null, ...over }
  await page.route('**/api/v1/orgs/*/ai/cowork/models', (route) => route.fulfill({ json: { models: ['made-up'], defaultModel: 'made-up', answers: 'here' } }))
  await page.route('**/api/v1/orgs/*/ai/cowork', async (route) => {
    const body = route.request().postDataJSON() as MadeUp['asked'][number]
    now.asked.push(body)
    const says = await now.says(body, now.asked.length, route)
    if (says) await stream(route, says)
  })
  await page.route(/\/api\/v1\/orgs\/[^/]+\/code-index(\?|$)/, (route) => {
    const at = new URL(route.request().url()).searchParams
    const words = (at.get('query') ?? '').toLowerCase()
    const all = now.repositories.filter((one) => one.fullName.toLowerCase().includes(words))
    const [from, limit] = [Number(at.get('cursor') ?? 0), Number(at.get('limit') ?? 50)]
    const json: RouteResponse<(typeof ROUTES)['codeIndex.list']> = { items: all.slice(from, from + limit), nextCursor: from + limit < all.length ? String(from + limit) : null, problem: now.problem, settings: now.settings }
    return route.fulfill({ json })
  })
  return now
}
