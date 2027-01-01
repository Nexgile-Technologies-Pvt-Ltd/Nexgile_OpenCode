/** What stands beside the text of a page in Confluence, other places, copies and templates (ACT-5, #2139). */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { appSettingsSchema } from '../../settings.ts'
import { CLOSE, CONFLUENCE_CHANGES, CONFLUENCES, confluenceWorld, KEYS, PRICES } from './confluence-world.ts'
import { MINUTE } from './world.ts'

describe.each(CONFLUENCES)('$app', (kind) => {
  const { isCloud } = kind
  const world = confluenceWorld(kind)
  const { read, done, good, notDone, notRead, does, page, id, state, write, later, shown, entries, note, call, untilDone, fault } = world
  const children = (title: string): string[] => state().pages.filter((one: any) => one.parent === id(title)).map((one: any) => one.title)

  describe('a note in the text', () => {
    test('is read with its answers, answered, and the settled ones only when they are asked for', async () => {
      const mine = await note()
      const settled = await note(true)
      const all = async (more = {}) => (await read('read-notes-in-text', { page: id(PRICES), ...more })).map((one: any) => [one.comment, one.about, one.isResolved])
      const [first] = await all()
      expect(await all()).toEqual([[first![0], '1,200 €', false], [mine, 'Laser 300', false]])
      expect(await all({ alsoSettled: true })).toEqual([[first![0], '1,200 €', false], [mine, 'Laser 300', false], [settled, 'Laser 300', true]])
      expect((await all({ newestFirst: true }))[0]![0]).toBe(mine)
      const { comment } = await done('answer-note', { page: id(PRICES), note: mine, text: 'Yes, since **January**.' })
      expect((await read('read-notes-in-text', { page: id(PRICES) })).at(-1)).toMatchObject({ comment, answers: mine, text: 'Yes, since **January**.', byName: 'Mia Member', about: null })
      await notDone('answer-note', { page: id(PRICES), note: settled, text: 'x' }, /This note is settled/)
      const below = (await does('comment', { page: PRICES, text: 'Below the page' })).comment
      await notDone('answer-note', { page: id(PRICES), note: below, text: 'x' }, /is no note in the text of a page/)
    })
    if (isCloud) test('is settled and opened again, and twice is refused in plain words', async () => {
      const mine = await note()
      expect(await done('settle-note', { note: mine })).toEqual({ note: mine, page: id(PRICES), isSettled: true })
      const there = () => page(PRICES).comments.find((one: any) => one.id === mine)
      expect(there()).toMatchObject({ isResolved: true, text: 'Is this right?' })
      await notDone('settle-note', { note: mine }, 'This note is settled already.')
      expect(await done('open-note-again', { note: mine })).toEqual({ note: mine, page: id(PRICES), isSettled: false })
      expect(there().isResolved).toBe(false)
      await notDone('open-note-again', { note: mine }, 'This note is open.')
    })
    test('that waits starts a run, and neither a comment below the page, an answer nor a settled one does', async () => {
      later(5 * MINUTE)
      const mine = await note()
      await note(true)
      await does('comment', { page: PRICES, text: 'An answer', answers: mine, person: 'adam' })
      await does('comment', { page: PRICES, text: 'Below the page' })
      later(2 * MINUTE)
      expect((await entries('note-waits')).map((one: any) => [one.comment, one.text, one.about, one.title, one.byName])).toEqual([[mine, 'Is this right?', 'Laser 300', PRICES, 'Eddie Editor']])
      // the fourth one is our own
      expect(await entries('comment-written')).toHaveLength(3)
      expect(await entries('note-waits', { space: 'OPS' })).toEqual([])
    })
  })

  describe('a property', () => {
    test('is written, read and put back, as a text and as JSON', async () => {
      const at = { page: id(PRICES), key: 'review.state' }
      expect(await done('write-property', { ...at, value: 'open' })).toEqual({ ...at, before: null, beforeIsJson: null })
      const second = await done('write-property', { ...at, value: '{"by":"Finance","round":2}', isJson: true })
      expect([second, page(PRICES).properties]).toEqual([{ ...at, before: 'open', beforeIsJson: false }, { 'review.state': { by: 'Finance', round: 2 } }])
      expect(await read('read-properties', { page: at.page })).toEqual<unknown>([{ key: at.key, value: '{"by":"Finance","round":2}', isJson: true }])
      expect(await read('read-properties', { page: at.page, key: 'other' })).toEqual<unknown>([])
      const back = await done('put-property-back', { ...at, before: second.before, beforeIsJson: second.beforeIsJson })
      expect([back, page(PRICES).properties]).toEqual([{ ...at, value: '{"by":"Finance","round":2}', isJson: true }, { 'review.state': 'open' }])
      // nothing in it takes it away
      expect([await done('write-property', { page: at.page, key: at.key }), page(PRICES).properties]).toEqual([{ ...at, before: 'open', beforeIsJson: false }, {}])
      expect(page(PRICES).version).toBe(1)
    })
    test('that has the value already is not written again', async () => {
      const at = { page: id(PRICES), key: 'review.state', value: '{"by":"Finance","round":2}', isJson: true }
      const writes = (): number => world.apps.log.filter(({ what }) => /^(?:POST|PUT|DELETE) .*property|^(?:POST|PUT|DELETE) .*properties/.test(what)).length
      const before = writes()
      await done('write-property', at)
      expect(writes()).toBe(before + 1)
      // the same value, with its fields in another order
      expect(await done('write-property', { ...at, value: '{"round":2,"by":"Finance"}' })).toMatchObject({ before: '{"by":"Finance","round":2}' })
      expect(writes()).toBe(before + 1)
    })
    test('with a key or a value that Confluence does not take is refused before anybody is asked', async () => {
      const at = id(PRICES)
      await notDone('write-property', { page: at, key: 'a/../b', value: 'x' }, /letters, digits/)
      await notDone('write-property', { page: at, key: 'a', value: '{', isJson: true }, /is no JSON/)
      await notDone('write-property', { page: at, key: 'a', value: 'ä'.repeat(20_000) }, /at most 32 KB/)
    })
  })

  describe('another place', () => {
    test('a page goes below another one with everything below it, and back to where it stood', async () => {
      const [keys, close, ops] = [id(KEYS), id(CLOSE), id('Operations')]
      await does('page', { space: 'OPS', title: 'Spare keys', below: KEYS })
      const moved = await done('move-page', { page: keys, target: close })
      expect(moved).toMatchObject({ page: keys, title: KEYS, parent: close, fromSpace: null, ...(isCloud ? { wasAt: close, wasPlace: 'after' } : { wasAt: ops, wasPlace: 'below' }) })
      expect([children(CLOSE), children(KEYS), children('Operations')]).toEqual([[KEYS], ['Spare keys'], [CLOSE]])
      const { parent } = await done('move-page-back', { page: keys, wasAt: moved.wasAt, wasPlace: moved.wasPlace })
      expect([parent, children('Operations')]).toEqual([ops, [CLOSE, KEYS]])
    })
    test('into another space only when somebody says so, and what is not possible is refused', async () => {
      const [keys, prices] = [id(KEYS), id(PRICES)]
      await notDone('move-page', { page: keys, target: prices }, /is in the space SALES, and "Office keys" in OPS. .*"toSpace"/)
      if (isCloud) {
        expect(await done('move-page', { page: keys, target: prices, toSpace: 'SALES' })).toMatchObject({ parent: prices, fromSpace: 'OPS' })
        expect(page(KEYS).space).toBe('SALES')
      } else await notDone('move-page', { page: keys, target: prices, toSpace: 'SALES' }, /only in the browser/, 'server_refused')
      await notDone('move-page', { page: prices, target: prices }, /below or beside itself/)
      expect((await write('move-page', { page: id('Sales'), target: id('Discounts') })).kind).toBe('refused')
      await notDone('move-page', { page: id(CLOSE), target: id('Operations'), place: 'before' }, isCloud ? /stands at the top of its space/ : /only below another one/, isCloud ? 'bad_input' : 'server_refused')
    })
    if (isCloud) test('before and after another one', async () => {
      const [keys, close] = [id(KEYS), id(CLOSE)]
      const order = async () => (await read('list-pages-of-space', { space: 'OPS' })).map((one: any) => one.title)
      await done('move-page', { page: keys, target: close, place: 'before' })
      expect(await order()).toEqual(['Operations', KEYS, CLOSE])
      await done('move-page', { page: keys, target: close, place: 'after' })
      expect(await order()).toEqual(['Operations', CLOSE, KEYS])
    })
  })

  if (isCloud) describe('a copy', () => {
    test('of one page has its text, its labels and its files, and a title that is there is refused', async () => {
      const made = await done('copy-page', { page: id(PRICES), title: 'Price list 2028' })
      expect(made).toMatchObject({ page: id('Price list 2028'), title: 'Price list 2028', pages: 1 })
      expect(page('Price list 2028')).toMatchObject({ text: page(PRICES).text, labels: ['prices', 'approved'], files: [{ name: 'prices.csv' }], parent: id('Sales'), version: 1 })
      expect((await write('copy-page', { page: id(PRICES), title: 'Price list 2028' })).kind).toBe('refused')
      expect(state().pages.filter((one: any) => one.title === 'Price list 2028')).toHaveLength(1)
      await notDone('copy-page', { page: id(PRICES) }, /a "title" of its own/)
      await notDone('copy-page', { page: id(PRICES), title: 'Prices', below: id(KEYS) }, /is in the space OPS/)
    })
    test('of a page at the top of its space stands there too, and a whole tree needs a page above it', async () => {
      const made = await done('copy-page', { page: id('Sales'), title: 'Sales 2028' })
      expect(page('Sales 2028')).toMatchObject({ id: made.page, parent: null, text: page('Sales').text })
      await notDone('copy-page', { page: id('Sales'), alsoBelow: true, prefix: '2028: ' }, /Say in "below" under which page the copies go/)
    })
    const tree = async (pages: number) => {
      for (let at = 1; at <= pages; at++) await does('page', { space: 'SALES', title: `Part ${at}`, text: `Text ${at}`, below: at % 7 === 1 ? 'Price list 2027' : `Part ${at - 1}` })
    }
    const copies = () => state().pages.filter((one: any) => one.title.startsWith('2028: ')).map((one: any) => one.title).sort()
    test('with everything below it waits until all of them are there', async () => {
      await tree(20)
      await does('copies', { at_once: 8 })
      const wants = call('copy-page', { page: id(PRICES), alsoBelow: true, prefix: '2028: ', below: id('Sales') })
      const { outcome, sent } = await untilDone(wants, 1_000)
      // the page itself, the discounts and the twenty parts
      expect([outcome.output.pages, copies().length, new Set(copies()).size, sent < 5]).toEqual([22, 22, 22, true])
      expect(outcome.output.page).toBe(id('2028: Price list 2027'))
      expect(page('2028: Part 9').parent).toBe(id('2028: Part 8'))
    }, 20_000)
    test('with everything below it is made once, wherever an answer is lost', async () => {
      const paths = ['/pagehierarchy/copy', '/longtask/', '/api/v2/pages', '/users-bulk', '/user/current']
      for (const path of paths) {
        for (const kindOfFault of ['lost_answer', 'error_500'] as const) {
          world.apps.reset()
          await tree(6)
          await does('copies', { at_once: 4 })
          const wants = call('copy-page', { page: id(PRICES), alsoBelow: true, prefix: '2028: ', below: id('Sales') })
          fault({ fault: kindOfFault, path, times: 2 })
          let outcome: any = await world.connector.write(wants)
          // what never began is a clear no, and then the run begins it again
          for (let again = 0; again < 60 && outcome.kind !== 'done'; again++) { later(5_000); outcome = await world.connector.write(wants) }
          expect([path, kindOfFault, outcome.kind, outcome.output?.pages, copies().length]).toEqual([path, kindOfFault, 'done', 8, 8])
        }
      }
    }, 60_000)
    test('whose progress nobody can see is not known, and not begun again', async () => {
      const wants = call('copy-page', { page: id(PRICES), alsoBelow: true, prefix: 'Later ', below: id('Sales') })
      fault({ fault: 'error_500', method: 'GET', path: '/longtask/', times: 40 })
      const outcome = await world.connector.write(wants)
      expect(outcome.kind).toBe('not_known')
      expect(JSON.stringify(outcome)).toContain('how far it is could not be seen')
      world.apps.clearFaults()
      expect((await untilDone(wants)).outcome.output).toMatchObject({ title: `Later ${PRICES}` })
      expect(state().pages.filter((one: any) => one.title === `Later ${PRICES}`)).toHaveLength(1)
    })
    test('with a title that is there already ends with what Confluence says', async () => {
      await does('page', { space: 'SALES', title: '2028: Discounts' })
      const outcome: any = await write('copy-page', { page: id(PRICES), alsoBelow: true, prefix: '2028: ' })
      expect([outcome.kind, outcome.message]).toEqual(['not_known', expect.stringContaining('A page with the title "2028: Discounts" is there already.')])
      await notDone('copy-page', { page: id(PRICES), alsoBelow: true, title: 'x' }, /Give a "prefix"/)
    })
  })

  if (isCloud) describe('a page from a template', () => {
    const FIELDS = [{ name: 'Customer', value: '<b>Müller & Söhne</b> 🛒' }, { name: 'Goal', value: 'Sell more\nand better' }, { name: 'State', value: 'Running' }]
    test('has its fields filled, and what is written into one is a text and no code', async () => {
      const [project, ...others] = await read('find-templates', {})
      expect([project.name, project.about, project.space, others]).toEqual(['Project', 'One page for each project', null, []])
      expect(project.fields).toEqual([{ name: 'Customer', type: 'text', choices: [] }, { name: 'Goal', type: 'long text', choices: [] }, { name: 'State', type: 'choice', choices: ['Planned', 'Running'] }].map((one) => expect.objectContaining({ name: one.name })))
      expect((await read('find-templates', { space: 'SALES' })).map((one: any) => one.name)).toEqual(['Visit', 'Project'])
      const wants = { template: project.template, space: 'OPS', title: 'Project one', below: id('Operations'), fields: FIELDS }
      expect(await done('make-page-from-template', wants)).toMatchObject({ page: id('Project one'), title: 'Project one' })
      const { text, parent } = page('Project one')
      expect([parent, text]).toEqual([id('Operations'), expect.stringContaining('Project for <b>Müller & Söhne</b> 🛒')])
      expect(text).toContain('State: Running')
    })
    test('that is not filled in is refused with the names of its fields', async () => {
      const [project] = await read('find-templates', { words: 'project' })
      const wants = { template: project.template, space: 'OPS', title: 'Project one' }
      await notDone('make-page-from-template', wants, 'Nothing stands for "Customer", "Goal", "State".')
      await notDone('make-page-from-template', { ...wants, fields: [...FIELDS, { name: 'Budget', value: '1' }] }, 'The template has no field "Budget". It has: "Customer", "Goal", "State".')
      await notDone('make-page-from-template', { ...wants, fields: FIELDS.map((one) => (one.name === 'State' ? { ...one, value: 'Over' } : one)) }, '"State" is one of these: "Planned", "Running".')
      await notDone('make-page-from-template', { ...wants, template: '999999', fields: FIELDS }, 'There is no template 999999')
    })
  })
  else test('what a data center has only in the browser is said to whoever names it', async () => {
    const missing = [...CONFLUENCE_CHANGES.filter(({ own }) => own === null).map(({ action }) => action), 'find-templates']
    const { actions, not_here: notHere = {} } = APPS[kind.app]!
    expect(missing.toSorted()).toEqual(Object.keys(notHere).toSorted())
    expect(Object.keys(APPS.confluence!.actions).filter((id) => !Object.hasOwn(actions, id)).toSorted()).toEqual(missing.toSorted())
    for (const action of missing) {
      const { error } = appSettingsSchema().safeParse({ app: kind.app, sign_in: 'key', fields: { host: 'wiki.fabrikam.test' }, actions: [action] })
      expect(error?.issues.map(({ path, message }) => [path.join('.'), message])).toEqual([['actions.0', `Confluence Data Center does not offer "${action}" to a program. ${notHere[action]!.en}`]])
    }
    // the ways next to it that both have
    expect((await good('move-page', { page: id(KEYS), target: id(CLOSE) })).kind).toBe('done')
    expect(await shown('restrict-page', { page: id(KEYS), mayOpen: ['group:Finance'] })).toBeObject()
  })
})
