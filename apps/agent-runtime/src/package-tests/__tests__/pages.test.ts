/** The web that stands in a test of a package: what its search finds, what one page gives, what a browser does there, and what goes wrong on purpose. */
import { afterEach, describe, expect, test } from 'bun:test'
import { createWebConnector } from '@nexgile/agent-runtime/connectors/web'
import type { JsonObject, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { TestPagesSchema, WEB_READS } from '@nexgile/agent-spec/schema'
import type { Shelf } from '../documents.ts'
import { TestPages } from '../pages.ts'

const all = new TestPages()
let open: Shelf[] = []
afterEach(() => {
  for (const one of open) one.close()
  open = []
})

const HAMBURG = { address: 'https://customs.example.com/offices/hamburg', title: 'Customs office Hamburg', changed_at: '2027-01-11T08:00:00Z', text: '# Opening hours\n\nMonday to Friday from 7:30 to 16:00.\n\n# How to get there\n\nBy bus. [All offices](https://customs.example.com/offices)' }
const OFFICES = { address: 'https://customs.example.com/offices', title: 'All offices', text: '[Hamburg](https://customs.example.com/offices/hamburg) [Post](https://post.example.com/) [Old page](https://customs.example.com/old)' }
const OLD = { address: 'https://customs.example.com/old', title: 'Moved', text: 'Moved.', leads_to: 'https://customs.example.com/offices/hamburg' }
const POST = { address: 'https://post.example.com/', title: 'The post', text: 'Parcels to Hamburg <b>& more</b>.' }

function webOf(pages: unknown[] = [HAMBURG, OFFICES, OLD, POST], sites?: string[], areaId = 'test-1') {
  const shelf = all.shelf({ areaId, connection: 'the-web', pages: TestPagesSchema.parse(pages), sites })
  open.push(shelf)
  const connector = createWebConnector({ connectionOf: async () => ({ settings: shelf.settings, secret: 'a-key-for-tests' }), ...all.web })
  const call = (operation: JsonObject, input: JsonObject, kind: 'search' | 'page' | 'browse'): Promise<ToolOutcome> =>
    connector.read({ areaId, connection: 'the-web', operation: { ...operation, ...(sites && { sites }) }, input, outputSchema: WEB_READS[kind].output as unknown as JsonObject, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 5_000 })
  return {
    shelf,
    search: (words: string) => call({ search: '${input.words}', limit: 5 }, { words }, 'search'),
    page: (address: string) => call({ page: '${input.address}', limit: 5 }, { address }, 'page'),
    browse: (address: string, steps: JsonObject[] = []) => call({ browse: '${input.address}', steps: '${input.steps}' }, { address, steps }, 'browse'),
  }
}
/** What came back: a list, an object, or the words of a refusal. */
const output = (outcome: ToolOutcome): any => (outcome.kind === 'done' ? outcome.output : `${outcome.kind} ${outcome.code}`)

describe('the web of a test', () => {
  test('is found by its words with address and date, and a page that only leads on is no result', async () => {
    const web = webOf()
    const found: JsonObject[] = output(await web.search('opening hours hamburg'))
    expect(found.map(({ address }) => address)).toEqual([HAMBURG.address, OFFICES.address, POST.address])
    expect(found[0]).toEqual({ title: HAMBURG.title, address: HAMBURG.address, changed_at: '2027-01-11T08:00:00.000Z', text: 'Opening hours Monday to Friday from 7:30 to 16:00. How to get there By bus. All offices' })
    expect(output(await web.search('volcano'))).toEqual([])
  })

  test('gives one page in its parts, also where another one leads to it, and nothing else is there', async () => {
    const web = webOf()
    for (const address of [HAMBURG.address, OLD.address, `${HAMBURG.address}#hours`]) {
      const parts: JsonObject[] = output(await web.page(address))
      expect(parts.map(({ address: at, place }) => [at, place])).toEqual([[HAMBURG.address, 'Opening hours'], [HAMBURG.address, 'How to get there']])
      expect(parts[0]!.text).toContain('from 7:30 to 16:00')
    }
    // signs of a page stay signs
    expect(output(await web.page(POST.address))[0]!.text).toContain('Hamburg <b>& more</b>')
    expect(output(await web.page('https://customs.example.com/nothing'))).toBe('refused not_found')
    expect(output(await web.page('https://other.example.com/'))).toBe('refused site_not_allowed')
  })

  test('the sites of the package hold here too, and two tests side by side know nothing of each other', async () => {
    const [narrow, other] = [webOf(undefined, ['customs.example.com']), webOf([{ ...HAMBURG, text: 'It opens at 9:00.' }], undefined, 'test-2')]
    expect(output(await narrow.page(POST.address))).toBe('refused site_not_allowed')
    expect(output(await narrow.search('parcels'))).toEqual([])
    expect(output(await other.page(HAMBURG.address))[0]!.text).toContain('9:00')
    expect(output(await narrow.page(HAMBURG.address))[0]!.text).toContain('7:30')
    const none = webOf([], undefined, 'test-3')
    expect(output(await none.search('hamburg'))).toEqual([])
    expect(output(await none.page(HAMBURG.address))).toBe('refused site_not_allowed')
  })

  test('a browser clicks its links, and stops with a reason where there is nothing to click, to fill in or to go to', async () => {
    const web = webOf(undefined, ['customs.example.com'])
    expect(output(await web.browse(OFFICES.address))).toMatchObject({ title: 'All offices', address: OFFICES.address, controls: [{ kind: 'link', name: 'Hamburg' }, { kind: 'link', name: 'Post' }, { kind: 'link', name: 'Old page' }] })
    expect(output(await web.browse(OFFICES.address, [{ do: 'click', on: 'old page' }]))).toMatchObject({ title: HAMBURG.title, address: HAMBURG.address })
    expect(output(await web.browse(OFFICES.address, [{ do: 'click', on: 'Hamburg' }, { do: 'click', on: 'All offices' }, { do: 'open', with: HAMBURG.address }]))).toMatchObject({ address: HAMBURG.address })
    const stops = async (...steps: JsonObject[]) => output(await web.browse(OFFICES.address, steps)).stopped
    expect(await stops({ do: 'click', on: 'Nothing' })).toBe('Step 1: there is no link or button "Nothing" on the page.')
    expect(await stops({ do: 'click', on: 'Hamburg' }, { do: 'fill', on: 'Search', with: 'x' })).toBe('Step 2: there is no field "Search" on the page.')
    expect(await stops({ do: 'click', on: 'Post' }, { do: 'click', on: 'Hamburg' })).toBe('The page leads to "post.example.com", which is not on the list of the sites that may be opened.')
    // a page that leads in a circle ends too
    const round = webOf([{ address: 'https://a.example.com/', title: 'A', text: 'x', leads_to: 'https://a.example.com/' }])
    expect(output(await round.browse('https://a.example.com/')).address).toBe('https://a.example.com/')
    expect(output(await round.page('https://a.example.com/'))).toBe('refused redirected')
  })

  test('what a test orders goes wrong for the next reads, and what is no fault of a read is said', async () => {
    const { shelf, ...web } = webOf()
    await shelf.system.fault({ fault: 'error_500', call: null, times: 3, delayMs: null })
    expect(output(await web.page(HAMBURG.address))).toBe('not_known system_away')
    expect(output(await web.page(HAMBURG.address))).toBeArray()
    await shelf.system.fault({ fault: 'limit_429', call: null, times: 5, delayMs: 60_000 })
    expect(output(await web.search('hamburg'))).toContain('too_many_calls')
    await expect(shelf.system.fault({ fault: 'lost_answer', call: null, times: 1, delayMs: null })).rejects.toThrow('Pages are only read, so it is one of slow, error_500, limit_429, wrong_shape.')
    await expect(shelf.system.fault({ fault: 'slow', call: { method: 'GET', path: '/' }, times: 1, delayMs: null } as never)).rejects.toThrow('only an order without "tool" is possible')
  })
})
