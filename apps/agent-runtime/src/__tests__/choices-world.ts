/**
 * One agent and three accounts at made-up shops (TOL-2, #2151). Each shop takes a key of its own and remembers what it was asked, so a test sees with whose
 * account a run worked. The package `orders` calls its connection `shop`, and knows none of the three.
 */
import type { Program } from '../program.ts'
import { HTTP_FILES } from './http-shop.ts'
import { openFilesIn, shopWorkflow } from './worker-shop.ts'

export const ACCOUNTS = ['north', 'south', 'west'] as const
export type Account = (typeof ACCOUNTS)[number]

export interface AccountShop {
  url: string
  /** `read A-1`, `booked A-1`, in their order. */
  did: string[]
  /** How often somebody came with a key that is not the one of this shop. */
  refused: number
  /** It does not answer. */
  isAway: boolean
  /** It takes nothing, and nothing helps to ask again. */
  isBroken: boolean
  /** Each answer takes so long. */
  slowMs: number
  stop(): Promise<void>
}

export const keyOf = (account: Account): string => `the-key-of-${account}`
function accountShop(account: Account): AccountShop {
  const refunds = new Set<string>()
  const shop: AccountShop = { url: '', did: [], refused: 0, isAway: false, isBroken: false, slowMs: 0, stop: () => server.stop(true) }
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const [, what, id = ''] = new URL(request.url).pathname.split('/')
      if (request.headers.get('authorization') !== `Bearer ${keyOf(account)}`) {
        shop.refused++
        return new Response('No.', { status: 401 })
      }
      if (shop.slowMs > 0) await Bun.sleep(shop.slowMs)
      if (shop.isAway) return new Response('Away.', { status: 503 })
      if (shop.isBroken) return new Response('No such thing.', { status: 400 })
      if (what === 'orders') {
        shop.did.push(`read ${id}`)
        return Response.json({ order: id, amount: `${/\d+/.exec(id)?.[0] ?? '1'}.00` })
      }
      if (request.method === 'GET') return Response.json({ state: refunds.has(id) ? 'booked' : 'none' })
      const { order } = (await request.json()) as { order: string }
      shop.did.push(`booked ${order}`)
      refunds.add(order)
      return Response.json({ refundId: `${account} ${order}` })
    },
  })
  shop.url = server.url.origin
  return shop
}

/** `south` is there for the role `buyer` too, `west` only for `purchasing-head`, and `north` is the usual one. */
export const CHOICES = {
  title: 'Shop', usual: 'north',
  choices: { north: { title: 'North', connection: 'shop-north' }, south: { title: 'South', connection: 'shop-south' }, west: { title: 'West', connection: 'shop-west', for: { roles: ['purchasing-head'] } } },
}

export class ChoicesWorld {
  readonly shops = Object.fromEntries(ACCOUNTS.map((account) => [account, accountShop(account)])) as Record<Account, AccountShop>
  readonly env = Object.fromEntries(ACCOUNTS.map((account) => [`KEY_OF_${account.toUpperCase()}`, keyOf(account)]))

  /** The three accounts, as lines of the settings file. */
  readonly connections = ACCOUNTS.map((account) => `      shop-${account}: { kind: http, settings: { url: "${this.shops[account].url}", sign_in: bearer }, secret: { env: KEY_OF_${account.toUpperCase()} } }\n`).join('')

  /** An area with the three accounts, these new parts, and `choices` in its settings file. `more`: other lines of the area. */
  settings = ({ features = ['connections', 'settings'] as readonly string[], choices = { orders_shop: CHOICES } as object | null, more = '' } = {}) => (text: string): string =>
    text.replace('  finance:\n', `  finance:\n    features: [${features.join(', ')}]\n    connections:\n${this.connections}${choices ? `    connectionChoices: ${JSON.stringify(choices)}\n` : ''}${more}`)

  /** With which accounts somebody read this order, or booked a refund for it. */
  who = (did: 'read' | 'booked', order: string): Account[] => ACCOUNTS.filter((account) => this.shops[account].did.includes(`${did} ${order}`))
  forget(): void {
    for (const shop of Object.values(this.shops)) Object.assign(shop, { did: [], refused: 0, isAway: false, isBroken: false, slowMs: 0 })
  }
  stop = (): Promise<unknown> => Promise.all(Object.values(this.shops).map((shop) => shop.stop()))
}

/** No agent works in it, so the area needs no model. */
export const ORDER_FILES = Object.fromEntries(Object.entries(HTTP_FILES).filter(([path]) => path !== 'models.yaml' && !path.startsWith('agents/')))
/** `returns`: reads the order, pays it back, and says the number of the refund, which names the account. */
export const returns = (id = 'returns', { triggers = '[{ id: by-hand, kind: manual }, { id: by-shop, kind: api }]' } = {}): Record<string, string> =>
  Object.fromEntries(Object.entries(shopWorkflow(id, ['read', 'action'], '{ refund: "${steps.book.output.refundId}" }')).map(([path, text]) => [path, text.replace('[{ id: by-hand, kind: manual }]', triggers)]))
/** The same without a step that changes something. */
export const reads = (id: string, triggers = '[{ id: by-hand, kind: manual }, { id: by-shop, kind: api }]'): Record<string, string> =>
  Object.fromEntries(Object.entries(shopWorkflow(id, ['read'], '{ amount: "${steps.order.output.amount}" }')).map(([path, text]) => [path, text.replace('[{ id: by-hand, kind: manual }]', triggers)]))

/** The first of `files` is a workflow. A file of theirs takes the place of the one of the shop. */
export const openAccounts = (program: Program, ...files: Array<Record<string, string>>): Promise<void> => openFilesIn('finance', program, { ...ORDER_FILES, ...Object.assign({}, ...files) }, files)
