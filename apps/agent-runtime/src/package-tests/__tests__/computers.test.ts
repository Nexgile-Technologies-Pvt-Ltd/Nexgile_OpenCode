/** The made-up computers of the tests of a package (SBX-4): what a page says, what a press does, and what nobody can do there. */
import { describe, expect, test } from 'bun:test'
import type { ComputerAsk, ComputerSaid } from '@nexgile/agent-runtime/contracts'
import { TestPagesSchema } from '@nexgile/agent-spec/schema'
import { TestPages } from '../pages.ts'

const at = (path: string, host = 'portal.example.test') => `https://${host}${path}`
const PAGES = [
  { address: at('/prices'), title: 'Prices', text: `# Prices\nNW-1001: EUR 12.40\n[Next page](${at('/prices?page=2')}) and [Old list](${at('/old')})\n[Order](${at('/orders')}) [Send a word](${at('/words')}) [Partner](${at('/', 'partner.example.net')})` },
  { address: at('/prices?page=2'), title: 'Prices, page 2', text: 'NW-1002: EUR 6.10' },
  { address: at('/old'), title: 'Moved', text: 'Moved.', leads_to: at('/away', 'old.example.net') },
  { address: at('/orders'), title: 'Thank you', text: 'Your order has the number A-1.', sends: 'buy' },
  { address: at('/words'), title: 'Sent', text: 'We have your message.', sends: 'send' },
]

const all = new TestPages()
let count = 0
async function desk(more: { free?: string[]; never?: string[] } = {}) {
  const of = { areaId: `test-${++count}`, connection: 'portal' }
  const shelf = all.shelf({ ...of, pages: TestPagesSchema.parse(PAGES), sites: ['*.example.test', 'portal.example.test'] })
  const call = { id: `one-${count}`, of, sites: ['portal.example.test'], never: more.never ?? [], forms: [], free: more.free ?? [], language: null, saved: null, keepSeconds: 60 }
  const opened = await all.computers.open(call)
  let nth = 0
  const does = async (ask: Record<string, unknown>, key = `act-${++nth}`): Promise<ComputerSaid> => {
    const said = await all.computers.act(call.id, key, { by: 'agent', ...ask } as ComputerAsk)
    if (said.kind !== 'said') throw new Error(said.why)
    return said
  }
  return { shelf, call, opened, does }
}

describe('a computer of a test', () => {
  test('shows the lines of a page, its links and its buttons, and goes on, back and to a page that is not there', async () => {
    const { does, opened, call } = await desk()
    expect([opened, await all.computers.open(call)]).toEqual([{ kind: 'open', isNew: true, startMs: 0 }, { kind: 'open', isNew: false, startMs: 0 }])
    const first = await does({ do: 'open', address: at('/prices') })
    expect(first.page).toMatchObject({ title: 'Prices', text: 'Prices\nNW-1001: EUR 12.40\nNext page and Old list\nOrder Send a word Partner', here: 1 })
    expect(first.page.controls).toEqual([{ kind: 'link', name: 'Next page' }, { kind: 'link', name: 'Old list' }, { kind: 'button', name: 'Order' }, { kind: 'button', name: 'Send a word' }, { kind: 'link', name: 'Partner' }])
    expect((await does({ do: 'press', on: ' next PAGE ' })).page.address).toBe(at('/prices?page=2'))
    expect((await does({ do: 'back' })).page.title).toBe('Prices')
    expect(await does({ do: 'back' })).toMatchObject({ end: 'stopped', why: 'There is no page before this one.' })
    expect((await does({ do: 'open', address: at('/nothing') })).page.title).toBe('Not found')
  })

  test('does an act with the same key once, and nothing any more when it is closed', async () => {
    const { does, call } = await desk()
    await does({ do: 'open', address: at('/prices') })
    const press = { do: 'press', on: 'Next page' }
    expect([(await does(press, 'one')).page.title, (await does(press, 'one')).page.title, (await does({ do: 'back' })).page.title]).toEqual(['Prices, page 2', 'Prices, page 2', 'Prices'])
    await all.computers.close(call.id)
    expect(await all.computers.act(call.id, 'late', { do: 'look', by: 'agent' })).toEqual({ kind: 'gone', why: 'The browser has ended.' })
  })

  test('leaves no site of the step, neither with a link nor where a page leads', async () => {
    const { does } = await desk()
    await does({ do: 'open', address: at('/prices') })
    expect(await does({ do: 'press', on: 'Partner' })).toMatchObject({ end: 'stopped', refused: ['partner.example.net'], page: { title: 'Prices' } })
    expect(await does({ do: 'press', on: 'Old list' })).toMatchObject({ end: 'stopped', refused: ['old.example.net'], page: { title: 'Prices' } })
    const { does: other } = await desk({ never: ['portal.example.test'] })
    expect(await other({ do: 'open', address: at('/prices') })).toMatchObject({ end: 'stopped', refused: ['portal.example.test'] })
  })

  test('sends nothing before somebody has said yes to this very button, and a free one only when it does not buy', async () => {
    const { does } = await desk({ free: ['Order', 'Send a word'] })
    await does({ do: 'open', address: at('/prices') })
    const asked = await does({ do: 'press', on: 'Order' })
    expect(asked).toMatchObject({ end: 'asks', asks: { for: 'buy', on: 'Order', to: 'POST portal.example.test/orders' }, page: { title: 'Prices' } })
    expect((await does({ do: 'press', on: 'Order', yes: { seal: 'another one', says: [] } })).end).toBe('asks')
    const yes = { seal: asked.asks!.seal, says: [] }
    expect(await does({ do: 'press', on: 'Order', yes, aim: true })).toMatchObject({ end: 'asks', page: { title: 'Prices' } })
    expect(await does({ do: 'press', on: 'Order', yes })).toMatchObject({ end: 'done', page: { title: 'Thank you' } })
    await does({ do: 'back' })
    expect(await does({ do: 'press', on: 'Send a word' })).toMatchObject({ end: 'done', page: { title: 'Sent' } })
    const { does: asks } = await desk()
    await asks({ do: 'open', address: at('/prices') })
    expect((await asks({ do: 'press', on: 'Send a word' })).asks?.for).toBe('send')
  })

  test('says what it cannot do, and shows the error that the test lets happen', async () => {
    const { does, shelf } = await desk()
    await does({ do: 'open', address: at('/prices') })
    for (const act of [{ do: 'fill', on: 'Amount', with: '5' }, { do: 'choose', on: 'Size', with: 'M' }, { do: 'enter', on: 'Search' }, { do: 'sign_in', site: 'portal.example.test', name: 'a', password: 'b' }, { do: 'code', code: '1' }, { do: 'point', x: 1, y: 1 }, { do: 'tab', tab: 2 }, { do: 'open', address: 'nowhere' }]) {
      expect(await does(act)).toMatchObject({ end: 'stopped', why: expect.any(String), page: { title: 'Prices' } })
    }
    await shelf.system.fault({ call: null, fault: 'error_500', times: 1 } as Parameters<typeof shelf.system.fault>[0])
    expect((await does({ do: 'press', on: 'Next page' })).page).toMatchObject({ title: 'Error 500', controls: [] })
    expect((await does({ do: 'open', address: at('/prices?page=2') })).page.title).toBe('Prices, page 2')
  })
})
