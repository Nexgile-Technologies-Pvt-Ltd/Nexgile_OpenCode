/** Who may open a page of Confluence, and who may change it (ACT-5, #2139). */
import { describe, expect, test } from 'bun:test'
import { CLOSE, CONFLUENCES, confluenceWorld, KEYS, PRICES } from './confluence-world.ts'

const FINANCE = 'group:Finance'

describe.each(CONFLUENCES)('$app', (kind) => {
  const { isCloud } = kind
  const world = confluenceWorld(kind)
  const { read, done, good, notDone, notRead, does, page, id, who, write, shown, as, call, untilDone, fault } = world
  const mayBe = (title: string) => { const { may_open: open, may_change: change } = page(title); return { open, change } }
  const named = (answer: any) => Object.fromEntries(answer.named.map((one: any) => [one.name, one.may]))

  test('a page that nobody has closed is open to everybody', async () => {
    expect(await read('read-who-may-open', { page: id(PRICES) })).toEqual<unknown>({ page: id(PRICES), title: PRICES, everybody: 'change', named: [], closedAbove: [] })
  })

  test('it is closed for all but some people and a group, the connection keeps its own access, and the answer has what was before', async () => {
    const [eddie, mia] = [await who('Eddie'), await who('Mia')]
    const closed = await done('restrict-page', { page: id(PRICES), mayOpen: [eddie, FINANCE], mayChange: [FINANCE] })
    expect({ ...closed, named: named(closed) }).toEqual({ page: id(PRICES), title: PRICES, everybody: 'nothing', named: { 'Mia Member': 'change', Finance: 'change', 'Eddie Editor': 'read' }, before: { mayOpen: null, mayChange: null }, ...(closed.link && { link: closed.link }) })
    expect(closed.named).toContainEqual({ who: FINANCE, name: 'Finance', isGroup: true, may: 'change' })
    expect([mayBe(PRICES).open.sort(), mayBe(PRICES).change.sort()]).toEqual([['Eddie Editor', 'Finance', 'Mia Member'], ['Finance', 'Mia Member']])
    expect(named(await read('read-who-may-open', { page: id(PRICES) }))).toEqual(named(closed))
    // the way back is what the answer says
    const open = await done('open-page-again', { page: id(PRICES), before: closed.before })
    expect([open.everybody, open.named, mayBe(PRICES)]).toEqual(['change', [], { open: null, change: null }])
    expect(open.before.mayOpen.toSorted()).toEqual([eddie, FINANCE, mia].toSorted())
    // and the way back of that one closes it for the same people
    expect(named(await done('restrict-page', { page: id(PRICES), before: open.before }))).toEqual(named(closed))
  })

  test('everybody may go on to read it when only those who change it are named', async () => {
    const answer = await done('restrict-page', { page: id(PRICES), mayChange: [FINANCE] })
    expect([answer.everybody, named(answer)]).toEqual(['read', { 'Mia Member': 'change', Finance: 'change' }])
    as('eddie')
    expect((await read('read-page', { page: id(PRICES) })).title).toBe(PRICES)
    expect(await write('change-page', { page: id(PRICES), addText: 'x' })).toMatchObject({ kind: 'refused' })
    expect(page(PRICES).version).toBe(1)
  })

  test('before the yes a person sees everybody by name, before and after', async () => {
    await does('readers', { page: PRICES, people: ['mia', 'eddie'], editors: ['mia'] })
    const seen = await shown('restrict-page', { page: id(PRICES), mayOpen: [FINANCE] })
    expect(seen.parts).toEqual([{ title: PRICES }])
    // whoever gets or loses something stands in front
    expect(seen.rights.map((one: any) => [one.who, one.standsFor ?? 'one', one.before, one.after])).toEqual([
      ['Eddie Editor', 'one', 'read', null], ['Finance', 'group', null, 'read'], ['SALES', 'everybody', null, null], ['Mia Member', 'us', 'change', 'change'],
    ])
    const wide = await shown('open-page-again', { page: id(PRICES) })
    expect(wide.rights[0]).toEqual({ who: 'SALES', standsFor: 'everybody', before: null, after: 'change' })
    expect(mayBe(PRICES).open.sort()).toEqual(['Eddie Editor', 'Mia Member'])
  })

  test('a page below a closed one says so, before the yes and after it', async () => {
    await does('readers', { page: PRICES, people: ['mia'], editors: ['mia'] })
    const below = id('Discounts')
    expect(await read('read-who-may-open', { page: below })).toMatchObject({ everybody: 'change', closedAbove: [{ page: id(PRICES), title: PRICES }] })
    expect((await shown('open-page-again', { page: below })).facts).toEqual([{ kind: 'closed_above', value: PRICES }])
    const { notes = [] } = (await good('open-page-again', { page: below })) as { notes?: string[] }
    expect(JSON.stringify(notes)).toContain(`${PRICES}\\" above it is closed`)
  })

  test('nobody is named who is not there, and nobody locks the connection out', async () => {
    await notDone('restrict-page', { page: id(PRICES), mayOpen: ['group:Nobody'] }, 'Confluence has no group "Nobody", or the account may not see it.')
    await notDone('restrict-page', { page: id(PRICES), mayOpen: [isCloud ? '712020:0' : '0'] }, /is nobody in Confluence/)
    await notDone('restrict-page', { page: id(PRICES), mayOpen: ['mia@acme.test or everybody'] }, /is nobody in Confluence/)
    await notDone('restrict-page', { page: id(PRICES) }, /Say who may open the page/)
    await notDone('restrict-page', { page: id(PRICES), mayOpen: [] }, /at least 1 entry/)
    // the connection is the only one that is named
    const answer = await done('restrict-page', { page: id(PRICES), mayOpen: [await who('Mia')] })
    expect(named(answer)).toEqual({ 'Mia Member': 'change' })
    expect((await read('read-page', { page: id(PRICES) })).title).toBe(PRICES)
  })

  test('the same once more changes nothing and says so', async () => {
    const wants = { page: id(PRICES), mayOpen: [FINANCE], mayChange: [FINANCE] }
    await done('restrict-page', wants)
    const again = (await good('restrict-page', wants)) as unknown as { notes?: string[]; output: any }
    expect(JSON.stringify(again.notes)).toContain('It was like this already')
    expect(again.output.before).toEqual({ mayOpen: expect.arrayContaining([FINANCE]), mayChange: expect.arrayContaining([FINANCE]) })
  })

  if (isCloud) test('between the two calls of the cloud nobody gets in whom nobody has named', async () => {
    await does('readers', { page: PRICES, people: ['mia'], editors: ['mia'] })
    const wants = call('open-page-again', { page: id(PRICES), before: { mayOpen: null, mayChange: [FINANCE] } })
    // the names are there, and the state is not
    fault({ fault: 'error_500', method: 'PUT', path: '/restriction-state', times: 20 })
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    as('eddie')
    await notRead('read-page', { page: id(PRICES) }, /does not have this/, 'not_found')
    as('mia')
    world.apps.clearFaults()
    expect((await untilDone(wants)).outcome.output).toMatchObject({ everybody: 'read' })
    expect(mayBe(PRICES)).toEqual({ open: null, change: expect.arrayContaining(['Finance', 'Mia Member']) })
  })

  describe('no page leaves what closes it', () => {
    const closed = async () => { await does('readers', { page: PRICES, people: ['mia'], editors: ['mia'] }); return id('Discounts') }
    test('a move away from below a closed page is refused, until the page names its own people', async () => {
      const inside = await closed()
      await notDone('move-page', { page: inside, target: id('Sales') }, /"Discounts" is closed, because it stands below "Price list 2027"/, 'not_allowed')
      await notDone('change-page', { page: inside, below: id('Sales') }, /restrict-page/, 'not_allowed')
      if (isCloud) await notDone('copy-page', { page: inside, title: 'Discounts 2', below: id('Sales') }, /more people could open it/, 'not_allowed')
      await done('restrict-page', { page: inside, mayOpen: [FINANCE] })
      expect((await done('move-page', { page: inside, target: id('Sales') })).parent).toBe(id('Sales'))
      as('eddie')
      await notRead('read-page', { page: inside }, /./, 'not_found')
    })
    test('a move below another page that the same closed page holds is none', async () => {
      const inside = await closed()
      await does('page', { space: 'SALES', title: 'Beside', below: PRICES })
      expect((await done('move-page', { page: inside, target: id('Beside') })).parent).toBe(id('Beside'))
    })
  })

  describe('a connection in the name of a person', () => {
    const SECRET = 'Nobody but two people may read these numbers'
    // every question that could show something of a page, asked by somebody who may not open it
    test('gives nothing of a page that this person may not open, in twenty questions', async () => {
      await does('page', { space: 'SALES', title: 'Bonus of the year', text: SECRET, below: PRICES, person: 'olivia', labels: ['secret'] })
      const closed = id('Bonus of the year')
      await does('page', { space: 'SALES', title: 'Below the bonus', text: SECRET, below: 'Bonus of the year', person: 'olivia' })
      const { comment } = await does('comment', { page: 'Bonus of the year', text: SECRET, words: 'numbers', person: 'olivia' })
      await does('file', { page: 'Bonus of the year', name: 'secret.txt', text: SECRET, person: 'olivia' })
      await does('readers', { page: 'Bonus of the year', people: ['olivia', 'adam'], editors: ['olivia'] })
      world.later(300_000)
      as('eddie')
      const [below, salaries] = [id('Below the bonus'), id('Salaries')]
      const questions: Array<[string, any]> = [
        ['read-page', { page: closed }], ['read-page', { page: below }], ['read-page', { page: salaries }], ['find-pages', { words: 'numbers' }], ['find-pages', { labels: ['secret'] }], ['find-pages', { title: 'bonus' }],
        ['find-by-label', { labels: ['secret'] }], ['list-labels-of-space', { space: 'SALES' }], ['list-pages-of-space', { space: 'SALES' }], ['read-below', { page: id(PRICES) }], ['read-comments', { page: closed }],
        ['read-notes-in-text', { page: closed }], ['read-files', { page: closed }], ['list-versions', { page: closed }], ['read-version', { page: closed, version: '1' }], ['compare-versions', { page: closed, version: '1', with: '1' }],
        ['read-who-may-open', { page: closed }], ['read-properties', { page: closed }], ['read-space', { space: 'STAFF' }], ['find-pages', { cql: `parent = ${closed}` }],
      ]
      expect(questions).toHaveLength(20)
      const leaks: string[] = []
      for (const [action, input] of questions) {
        const text = JSON.stringify(await world.connector.read(call(action, input)))
        if (/two people|Bonus|Below the|secret(?!s)|Salaries/.test(text)) leaks.push(`${action}: ${text.slice(0, 200)}`)
      }
      for (const start of ['page-made', 'page-changed', 'comment-written', 'note-waits']) {
        const text = JSON.stringify(await world.entries(start))
        if (text.includes('Bonus') || text.includes(comment)) leaks.push(`${start}: ${text.slice(0, 200)}`)
      }
      expect(leaks).toEqual([])
      // and whoever may open it gets all of them
      as('adam')
      expect((await read('read-page', { page: closed })).text).toBe(SECRET)
      expect((await read('find-pages', { words: 'numbers' })).map((one: any) => one.title).sort()).toEqual(['Below the bonus', 'Bonus of the year'])
      expect(await read('read-notes-in-text', { page: closed })).toHaveLength(1)
    })
    test('changes nothing of it either, and hears no more than that it is not there', async () => {
      await does('readers', { page: KEYS, people: ['olivia'], editors: ['olivia'] })
      const [closed, open] = [id(KEYS), id(CLOSE)]
      as('eddie')
      for (const [action, input] of [
        ['restrict-page', { page: closed, mayOpen: [FINANCE] }], ['open-page-again', { page: closed }], ['go-back-to-version', { page: closed, version: '1' }], ['change-page', { page: closed, addText: 'x' }],
        ['move-page', { page: closed, target: open }], ['move-page', { page: open, target: closed }], ['write-property', { page: closed, key: 'a', value: 'b' }], ['delete-page', { page: closed }],
      ] as const) {
        const outcome = (await write(action, input as unknown as Parameters<typeof write>[1])) as { kind: string; code: string; message: string }
        expect([action, outcome.kind, outcome.code, outcome.message.includes(KEYS)]).toEqual([action, expect.stringMatching(/^(refused|not_sent)$/), 'not_found', false])
      }
      expect(page(KEYS)).toMatchObject({ version: 1, status: 'current', may_open: ['Olivia Owner'] })
    })
  })
})
