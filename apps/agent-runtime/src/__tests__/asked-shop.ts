/** The shop of `http-shop.ts` behind workflows that agents of other platforms ask for (OPN-4), with people, a sign-in service and two partners. */
import type { AreaFeature } from '../features.ts'
import { type AskedWorld, askedWorld, callerKey, serve } from './asked-world.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HTTP_FILES, type HttpShop, startHttpShop } from './http-shop.ts'
import { TokenService } from './token-service.ts'
import { openFilesIn } from './worker-shop.ts'

/** A person of the shop floor starts it, and so does a program. */
export const TRIGGERS = 'triggers:\n  - { id: by-hand, kind: manual, open_to: [role:shop-floor] }\n  - { id: from-shop, kind: api }\n'
export const flow = (id: string, { input, steps, more = '', key = '${input.order}', triggers = TRIGGERS }: { input: string; steps: string; more?: string; key?: string; triggers?: string }): Record<string, string> => ({
  [`workflows/${id}.yaml`]: `id: ${id}\ntitle: ${id}\ntime_zone: Europe/Berlin\ncase: { key: "${key}" }\n${triggers}input: ${input}\n${more}steps:\n${steps}deadline: 1d\n`,
})
export const ORDER = '{ type: object, properties: { order: { type: string, maxLength: 2000 }, pieces: { type: integer, minimum: 1 }, note: { type: string, maxLength: 100000 } }, required: [order] }'
export const DONE = '  - { id: done, title: Done, kind: end, result: taken }\n'
/** Over at once. */
export const RETURNS = flow('returns', { input: ORDER, steps: DONE, more: 'output: { note: "${input.note}", order: "${input.order}" }\n' })
/** Books a refund in the shop. The number of the order is its price, and from 500 euros on it needs a yes. */
export const PAYS = flow('pays', {
  input: ORDER, more: 'output: { refund: "${steps.book.output.refundId}" }\n',
  steps: `  - { id: order, title: Read the order, kind: read, read: get-order, with: { order: "\${input.order}" } }\n  - { id: book, title: Pay it back, kind: action, action: book-refund, with: { order: "\${input.order}", amount: "\${steps.order.output.amount}" }, retry: { attempts: 3, wait: 1s, errors: before_effect }, on_failure: stop }\n${DONE}`,
})
/** Takes files, and writes one. */
export const CLAIMS = flow('claims', {
  input: '{ type: object, properties: { photo: { type: string, format: file, types: [image/png] }, papers: { type: array, maxItems: 3, items: { type: string, format: file } }, sender: { type: object, properties: { letter: { type: string, format: file } } }, words: { type: string, maxLength: 200 } }, required: [words] }',
  key: '${run.id}', steps: `  - { id: letter, title: Write a letter, kind: write-file, name: letter, content: "We have read: {{words}}", with: { words: "\${input.words}" }, as: txt }\n${DONE}`,
})
/** The files of the shop, without its agent, which would need a model. */
const SYSTEM = Object.fromEntries(Object.entries(HTTP_FILES).filter(([path]) => !path.startsWith('agents/') && path !== 'models.yaml'))

export interface AskedShop extends AskedWorld {
  shop: HttpShop
  service: TokenService
  /** The settings as they stand in the file. */
  settingsText: string
  ada: TestCaller
  /** Answers and approves, and may start what the shop floor starts. */
  lena: TestCaller
  olga: TestCaller
  /** Two programs with a key. */
  partner: TestCaller
  rival: TestCaller
  /** A program of the sign-in service that comes with a token for this person. */
  inTheNameOf(person: TestCaller): Promise<TestCaller>
  /** `/api/v1/areas/finance/<path>`. Throws unless it is taken. */
  api(caller: TestCaller, method: string, path: string, body?: unknown): Promise<any>
}

/** The first of `flows` takes an order. All of them are switched on, for all three programs. */
export async function askedShop(flows: Record<string, string>, { features = [], change = (text) => text }: { features?: AreaFeature[]; change?: (text: string) => string } = {}): Promise<AskedShop> {
  const shop = startHttpShop('key-1')
  const service = await TokenService.start()
  let settingsText = ''
  const w = await askedWorld((text) => (settingsText = change(service.settings(text).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n'))), undefined, ['a2a', 'files', 'connections', 'settings', ...features])
  const { program } = w
  const api: AskedShop['api'] = async (caller, method, path, body) => {
    const answer = await call(program, caller, method, `/api/v1/areas/finance/${path}`, body)
    if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const lena = await addPerson(program, 'Lena', { finance: ['finance-lead', 'shop-floor', 'operator'] })
  const olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  await api(ada, 'PUT', 'connections/shop', { kind: 'http', settings: { url: shop.url, sign_in: 'bearer', test_path: '/me' }, secret: null, test: false, replaces: null, reason: 'We need the orders' })
  await api(ada, 'PUT', 'connections/shop/secret', { value: 'key-1' })
  await openFilesIn('finance', program, SYSTEM, [flows])
  const [partner, rival] = [await callerKey(program), await callerKey(program)]
  const { id: client } = await api(ada, 'POST', 'access-keys', { name: 'The shop', role: 'caller', client: { id: 'shop' }, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
  await serve(program, Object.keys(flows).map((path) => path.slice('workflows/'.length, -'.yaml'.length)), [partner, rival, { id: client, headers: {} }])
  return {
    ...w, shop, service, settingsText, ada, lena, olga, partner, rival, api,
    inTheNameOf: async ({ id }) => ({ id: client, headers: { authorization: `Bearer ${await service.personToken(id)}` } }),
    async drop() {
      await w.drop()
      await Promise.all([shop.stop(), service.stop()])
    },
  }
}
