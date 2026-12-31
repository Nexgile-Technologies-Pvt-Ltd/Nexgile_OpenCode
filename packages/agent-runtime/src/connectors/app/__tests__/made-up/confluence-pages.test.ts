/** Spaces, blog posts, labels and the versions of a page in Confluence (ACT-5, #2139). */
import { describe, expect, test } from 'bun:test'
import { CLOSE, CONFLUENCES, confluenceWorld, KEYS, NEWS, PRICES } from './confluence-world.ts'
import { MINUTE } from './world.ts'

describe.each(CONFLUENCES)('$app', (kind) => {
  const { isCloud, app } = kind
  const world = confluenceWorld(kind)
  const { read, done, good, notDone, notRead, does, page, post, space, id, who, state, write, later, shown, answered, entries } = world

  describe('a space', () => {
    test('is made open or private, with its first page, and a key that is taken is refused with its name', async () => {
      const made = await done('make-space', { space: 'move27', name: 'Move 2027', about: '  Everything about\n the new office ' })
      expect(made).toEqual({ space: 'MOVE27', name: 'Move 2027', about: 'Everything about the new office', isPersonal: false, isArchived: false, home: id('Move 2027 Home'), link: expect.stringContaining('MOVE27') })
      expect([space('MOVE27').isPrivate, (await done('make-space', { space: 'TEAM', name: 'Only us', isPrivate: true })).space, space('TEAM').isPrivate]).toEqual([false, 'TEAM', true])
      await notDone('make-space', { space: 'SALES', name: 'Sales again' }, 'There is a space with the key "SALES" already: "Sales".')
      await notDone('make-space', { space: 'two words', name: 'x' }, /letters and digits only/)
      await notDone('make-space', { space: 'TWO', name: 'one\ntwo' }, /one line/)
      expect(await read('read-space', { space: 'MOVE27' })).toEqual(made)
      await notRead('read-space', { space: 'NONE' }, 'There is no space "NONE", or the account may not see it.')
      // whoever may not see it hears the same
      await notRead('read-space', { space: 'STAFF' }, 'There is no space "STAFF", or the account may not see it.')
    })
    test('comes from a template only in the cloud, and a data center says so', async () => {
      const wants = { space: 'P1', name: 'Project one', about: 'A new shop', template: 'com.atlassian.confluence.plugins.confluence-software-project:sp-space-blueprint' }
      if (!isCloud) return notDone('make-space', wants, /takes no template with a new space/)
      expect(await done('make-space', wants)).toMatchObject({ space: 'P1', about: 'A new shop' })
      expect(page('Project one Home').text).toStartWith('From the template')
    })
    test('shows before the yes who will see it', async () => {
      expect(await shown('make-space', { space: 'MOVE27', name: 'Move 2027', about: 'The new office' })).toEqual({
        parts: [{ title: 'Move 2027 (MOVE27)', text: 'The new office' }], rights: [{ who: 'Mia Member', standsFor: 'us', before: null, after: 'own' }, { who: 'Confluence', standsFor: 'everybody', before: null, after: 'read' }],
      })
      expect((await shown('make-space', { space: 'TEAM', name: 'Only us', isPrivate: true })).rights).toHaveLength(1)
    })
    test('is changed, and the answer has what it said before', async () => {
      const { home } = await read('read-space', { space: 'SALES' })
      const changed = await done('change-space', { space: 'SALES', name: 'Sales and prices', about: 'What we sell', home: id(PRICES) })
      expect(changed).toMatchObject({ name: 'Sales and prices', about: 'What we sell', home: id(PRICES), before: { name: 'Sales', about: null, home } })
      expect(await done('change-space', { space: 'SALES', about: '' })).toMatchObject({ name: 'Sales and prices', about: null, home: id(PRICES), before: { about: 'What we sell' } })
      await notDone('change-space', { space: 'SALES' }, /nothing beside the space/)
      await notDone('change-space', { space: 'SALES', home: id(KEYS) }, /one of its own pages/)
    })
    test('that is archived can be read, and says so', async () => {
      await does('space', { space: 'OLD', title: 'Old things', archived: true, pages: 3 })
      expect(await read('read-space', { space: 'OLD' })).toMatchObject({ isArchived: true, name: 'Old things' })
      expect(await read('list-pages-of-space', { space: 'OLD' })).toHaveLength(3)
      expect((await read('find-spaces', {})).map((one: any) => one.space)).not.toContain('OLD')
    })
  })

  describe('the pages of a space as a tree', () => {
    test('each stands behind the one above it, in the order of the wiki, with its level', async () => {
      await does('page', { space: 'OPS', title: 'Step 2', below: CLOSE })
      await does('page', { space: 'OPS', title: 'Step 10', below: CLOSE })
      const all = await read('list-pages-of-space', { space: 'OPS' })
      expect(all.map((one: any) => [one.level, one.title, one.kind])).toEqual([[1, 'Operations', 'page'], [2, CLOSE, 'page'], [3, 'Step 2', 'page'], [3, 'Step 10', 'page'], [2, KEYS, 'page']])
      expect(all.map((one: any) => one.parent)).toEqual([null, id('Operations'), id(CLOSE), id(CLOSE), id('Operations')])
      expect((await read('list-pages-of-space', { space: 'OPS', levels: 2 })).map((one: any) => one.title)).toEqual(['Operations', CLOSE, KEYS])
      expect((await read('list-pages-of-space', { space: 'OPS', below: id(CLOSE) })).map((one: any) => [one.level, one.title, one.parent])).toEqual([[1, 'Step 2', id(CLOSE)], [1, 'Step 10', id(CLOSE)]])
      await notRead('list-pages-of-space', { space: 'OPS', below: id(PRICES) }, /has no page/)
    })
    if (isCloud) test('a folder is one of them, also inside of another one', async () => {
      const { folder: plans } = await does('folder', { title: 'Plans', space: 'OPS', below: 'Operations' })
      const { folder: next } = await does('folder', { title: 'Next year', space: 'OPS', below: plans })
      const { folder: empty } = await does('folder', { title: 'Nothing in it', space: 'OPS' })
      await does('page', { space: 'OPS', title: 'Move the desks', below: next })
      const all = await read('list-pages-of-space', { space: 'OPS' })
      expect(all.filter((one: any) => [plans, next, id('Move the desks')].includes(one.page)).map((one: any) => [one.level, one.title, one.kind, one.parent])).toEqual([
        [2, 'Plans', 'folder', id('Operations')], [3, 'Next year', 'folder', plans], [4, 'Move the desks', 'page', next],
      ])
      // no list of Confluence says that there is one without a page
      expect(all.some((one: any) => one.page === empty)).toBe(false)
    })
    test('5,000 pages in less than five seconds, and none is there twice', async () => {
      await does('space', { space: 'BIG', title: 'Big', pages: 5_000 })
      const from = performance.now()
      const tree = (input: object) => answered('list-pages-of-space', { space: 'BIG', ...input }, { limit: 1_000 })
      const whole = await tree({})
      const ms = performance.now() - from
      const all = whole.output as any[]
      // a step gives at most a thousand entries, and says that there are more
      expect([all.length, new Set(all.map((one) => one.page)).size, whole.more, ms < 5_000]).toEqual([1_000, 1_000, true, true])
      expect(all.every(({ level }, at) => at === 0 || level <= all[at - 1]!.level + 1)).toBe(true)
      // so somebody asks for the top, and then below each of them
      const top = (await tree({ levels: 1 })).output as any[]
      const found = new Set<string>()
      for (const { page: one } of top) for (const { page: below } of (await tree({ below: one })).output as any[]) found.add(below)
      expect(found.size + top.length).toBeGreaterThan(1_000)
    })
    test('a page that the account may not see is not in it, and what is below it neither', async () => {
      await does('readers', { page: PRICES, people: ['eddie'] })
      const text = JSON.stringify(await read('list-pages-of-space', { space: 'SALES' }))
      expect([text.includes('Sales'), text.includes(PRICES), text.includes('Discounts')]).toEqual([true, false, false])
    })
  })

  describe('labels', () => {
    test('of a space, by words, and everything that has one', async () => {
      expect((await read('list-labels-of-space', { space: 'SALES' })).map((one: any) => one.label).sort()).toEqual(expect.arrayContaining(['approved', 'prices']))
      expect(await read('list-labels-of-space', { space: 'SALES', words: 'appr' })).toEqual<unknown>([{ label: 'approved' }])
      expect(await read('list-labels-of-space', { space: 'OPS' })).toEqual<unknown>([])
      await does('page', { space: 'OPS', title: 'News for all', labels: ['news'] })
      await later(2 * MINUTE)
      const found = await read('find-by-label', { labels: ['news'] })
      expect(found.map((one: any) => [one.kind, one.title, one.space]).sort()).toEqual([['page', 'News for all', 'OPS'], ['post', NEWS, 'SALES']])
      expect(await read('find-by-label', { labels: ['news'], space: ['OPS'] })).toHaveLength(1)
      expect(await read('find-by-label', { labels: ['news', 'prices'] })).toEqual<unknown>([])
      expect(await read('find-by-label', { labels: ['news', 'prices'], anyOfThem: true })).toHaveLength(4)
      await notRead('find-by-label', { labels: ['x" OR label = "prices'] }, /A label has no space/)
    })
  })

  describe('a blog post', () => {
    test('is found, read, made, changed, moved to the trash and brought back', async () => {
      expect((await read('find-posts', { words: 'laser' })).map((one: any) => [one.title, one.space, one.labels])).toEqual([[NEWS, 'SALES', ['news']]])
      expect(await read('read-post', { post: id(NEWS) })).toMatchObject({ title: NEWS, text: isCloud ? 'Laser 400 comes in April.' : 'Laser 400 comes in **April**.', space: 'SALES', madeByName: 'Eddie Editor', version: '1' })
      const { post: made, version } = await done('make-post', { space: 'SALES', title: 'A/B 🛒 shop <b>', text: 'It opens in **May**.\n\n- North\n- South' })
      expect([version, (await read('read-post', { post: made })).text]).toEqual(['1', 'It opens in **May**.\n\n- North\n- South'])
      expect(await done('change-post', { post: made, oldText: '**May**', newText: '**June**', note: 'Later' })).toEqual({ version: '2' })
      expect(post('A/B 🛒 shop <b>')).toMatchObject({ version: 2, message: expect.stringMatching(/^Later \[/), by: 'Mia Member' })
      expect((await read('read-post', { post: made })).text).toStartWith('It opens in **June**.')
      await done('delete-post', { post: made })
      expect(post('A/B 🛒 shop <b>').status).toBe('trashed')
      // a data center says of what lies in the trash that it has no such thing
      if (isCloud) await notDone('change-post', { post: made, addText: 'x' }, /The blog post "A\/B 🛒 shop <b>" lies in the trash/)
      else await notDone('change-post', { post: made, addText: 'x' }, /does not have this/, 'not_found')
      await done('restore-post', { post: made })
      expect(post('A/B 🛒 shop <b>').status).toBe('current')
    })
    test('two with the same title are two, and the number of a page is none', async () => {
      const [one, two] = [await done('make-post', { space: 'SALES', title: 'News', text: 'One' }), await done('make-post', { space: 'SALES', title: 'News', text: 'Two' })]
      expect(one.post).not.toBe(two.post)
      const wrong = await write('delete-post', { post: id(PRICES) })
      expect(wrong.kind).toMatch(/^(refused|not_sent)$/)
      expect(page(PRICES).status).toBe('current')
    })
    test('that is new starts a run, and a new page does not', async () => {
      await later(5 * MINUTE)
      await does('post', { space: 'SALES', title: 'Closed on Monday', text: 'We move.' })
      await does('page', { space: 'SALES', title: 'A page' })
      await later(2 * MINUTE)
      expect((await entries('post-made')).map((one: any) => [one.title, one.space, one.byName])).toEqual([['Closed on Monday', 'SALES', 'Eddie Editor']])
      expect((await entries('page-made')).map((one: any) => one.title)).toEqual(['A page'])
    })
  })

  describe('versions', () => {
    const LINES = ['A lamp can be returned within 14 days.', 'After that it can be exchanged.', 'Bring the receipt.']
    const returns = () => world.versions('How we handle returns', [LINES.join('\n\n'), ...Array.from({ length: 11 }, (_, at) => [...LINES, `Rule ${at}`].join('\n\n')), ['A lamp can be returned within 30 days.', ...LINES.slice(1), 'Rule 10', 'Damaged goods: see the list.'].join('\n\n')])

    test('are listed, the newest first, and one is read as it was', async () => {
      const all = await read('list-versions', { page: id(CLOSE) })
      expect(all.map((one: any) => [one.version, one.byName, one.note, one.isNow])).toEqual([['2', 'Adam Admin', 'With the day', true], ['1', 'Mia Member', '', false]])
      expect(await read('read-version', { page: id(CLOSE), version: '1' })).toMatchObject({ version: '1', title: CLOSE, text: isCloud ? 'Check the open invoices.\n\nSend the report.' : '1. Check the open invoices.\n2. Send the report.', changedByName: 'Mia Member', isNow: false })
      await notRead('read-version', { page: id(CLOSE), version: '3' }, /has no version 3/)
    })
    test('two stand beside each other, line by line, with what is new and what is gone', async () => {
      const page = await returns()
      expect(await read('list-versions', { page })).toHaveLength(13)
      const found = await read('compare-versions', { page, version: '12', with: '13' })
      expect(found).toMatchObject({ linesNew: 2, linesGone: 1, isSame: false, one: { version: '12' }, other: { version: '13' } })
      expect(found.changes.split('\n')).toEqual(['- A lamp can be returned within 14 days.', '+ A lamp can be returned within 30 days.', '  After that it can be exchanged.', '…', '  Rule 10', '+ Damaged goods: see the list.'])
      // without the second one it is the one of now, and the other way round what was new is gone
      expect(await read('compare-versions', { page, version: '12' })).toEqual(found)
      expect(await read('compare-versions', { page, version: '13', with: '12' })).toMatchObject({ linesNew: 1, linesGone: 2 })
      expect(await read('compare-versions', { page, version: '13', with: '13' })).toMatchObject({ isSame: true, changes: '', linesNew: 0, linesGone: 0 })
    })
    test('going back makes a new version with a note and loses nothing, and says what it will be before', async () => {
      const page = await returns()
      const before = await shown('go-back-to-version', { page, version: '1' })
      expect(before.parts[0]).toMatchObject({ title: 'How we handle returns' })
      expect(JSON.stringify(before)).toContain('14 days')
      expect(await done('go-back-to-version', { page, version: '1' })).toEqual({ version: '14' })
      const all = await read('list-versions', { page })
      expect([all.length, all[0].note, all[0].byName]).toEqual([14, expect.stringMatching(/version 1\b/), 'Mia Member'])
      expect(await read('compare-versions', { page, version: '1', with: '14' })).toMatchObject({ isSame: true })
      expect((await read('read-version', { page, version: '13' })).text).toContain('30 days')
    })
    test('going back is refused when somebody has changed the page since it was read', async () => {
      const page = id(CLOSE)
      await does('change', { page: CLOSE, text: 'All new.', person: 'eddie' })
      const outcome = await write('go-back-to-version', { page, version: '1' }, { expectVersion: '2' })
      expect(outcome).toMatchObject({ kind: 'refused', code: 'version_changed' })
      expect(state().pages.find((one: any) => one.id === page)).toMatchObject({ version: 3, text: 'All new.' })
      await notDone('go-back-to-version', { page, version: '3' }, /^Version 3 is the one/)
    })
  })

  describe('one piece of a page', () => {
    test('is changed while a person edits it: the second one is told, and nothing is overwritten', async () => {
      const page = id(CLOSE)
      const { version } = await read('read-page', { page })
      await does('change', { page: CLOSE, text: 'All new.', person: 'eddie' })
      expect(await write('change-page', { page, oldText: 'third day', newText: 'fourth day' }, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
      expect(state().pages.find((one: any) => one.id === page).text).toBe('All new.')
    })
    test('has to stand there once, as it is', async () => {
      await notDone('change-page', { page: id(CLOSE), oldText: 'the', newText: 'a' }, /more than once|does not stand/)
      await notDone('change-page', { page: id(CLOSE), oldText: 'the fifth day', newText: 'a' }, /does not stand in the text/)
      await notDone('change-page', { page: id(CLOSE), oldText: 'third' }, /belong together/)
      expect(app).toBe(kind.app)
    })
    test('a page of one megabyte takes it, and the same title twice in a space is refused', async () => {
      const text = Array.from({ length: 12_000 }, (_, at) => `Line ${at} of a very long page with many words about nothing in particular.`).join('\n\n')
      await does('page', { space: 'OPS', title: 'Long', text })
      expect(await done('change-page', { page: id('Long'), oldText: 'Line 7000 of', newText: 'Line seven thousand of' })).toEqual({ version: '2' })
      const now = page('Long').text as string
      expect([now.includes('Line seven thousand of'), now.includes('Line 6999 of'), now.length > 800_000]).toEqual([true, true, true])
      const outcome = await write('make-page', { space: 'OPS', title: 'Long', text: 'x' })
      expect([outcome.kind, good.length > 0]).toEqual(['refused', true])
      expect(await who('Eddie')).toBeString()
    })
  })
})
