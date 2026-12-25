/** Who gets what (KDL-2): the rights of the person at Microsoft, the sites of the settings, and nothing beyond them. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { callOf, closeDocuments, own, partsOf, settingsFor, titlesOf, World } from './world.ts'

let w: World
beforeEach(async () => {
  w = await World.open()
})
afterAll(closeDocuments)

describe('two people ask the same question', () => {
  test('and each gets the documents that they may read, and no word about the others', async () => {
    w.library.addFile('Refunds.md', '# Refunds\n\nGoods come back within 30 days.')
    w.library.addFile('Refunds for managers.md', '# Refunds\n\nA manager may allow 90 days.')
    w.library.permissions('Refunds for managers.md', [{ person: w.mia }])
    const [mia, victor] = [await w.ask('refunds days'), await w.ask('refunds days', 'victor')]
    expect([titlesOf(mia), titlesOf(victor)]).toEqual([['Refunds for managers.md', 'Refunds.md'], ['Refunds.md']])
    expect(JSON.stringify(victor)).not.toContain('manager')
    expect(JSON.stringify(victor)).not.toContain('90 days')
  })

  test('at the same time through one connector, and no answer mixes them', async () => {
    w.library.addFile('Open.txt', 'The word lantern is for all.')
    w.library.addFile('Closed.txt', 'The word lantern is for Mia.')
    w.library.permissions('Closed.txt', [{ person: w.mia }])
    const connector = w.connector()
    const ask = async (person: string) => titlesOf(await connector.read(callOf('lantern', { forPerson: person })))
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(i % 2 === 0 ? 'mia' : 'victor')))
    expect(all).toEqual(Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? ['Closed.txt', 'Open.txt'] : ['Open.txt'])))
  })
})

describe('a right that ends', () => {
  test('counts at the next question, also when the search does not know it yet', async () => {
    w.library.addFile('Plan.txt', 'The lighthouse opens in May.')
    const connector = w.connector()
    const ask = () => connector.read(callOf('lighthouse'))
    expect(titlesOf(await ask())).toEqual(['Plan.txt'])
    const { index } = w.docs.graph.asPerson
    index.hold()
    try {
      w.library.permissions('Plan.txt', [{ person: w.victor }])
      const outcome = await ask()
      expect(outcome).toMatchObject({ kind: 'done', output: [], notes: [] })
      expect(JSON.stringify(outcome)).not.toContain('Plan')
    } finally {
      index.catchUp()
    }
    expect(partsOf(await ask())).toEqual([])
  })

  test('between the first look at a file and its text: nothing of it is told', async () => {
    w.library.addFile('Plan.txt', 'The lighthouse opens in May.')
    let looks = 0
    const connector = w.connector({
      fetch: async (address, init) => {
        const answer = await w.fetch(address, init)
        if (/\/items\/[^/]+\?/.test(String(address)) && ++looks === 1) w.library.permissions('Plan.txt', [{ person: w.victor }])
        return answer
      },
    })
    expect(await connector.read(callOf('lighthouse'))).toMatchObject({ kind: 'done', output: [] })
    expect(looks).toBe(1)
  })

  test('while its text is on the way: the last look finds it', async () => {
    w.library.addFile('Plan.txt', 'The lighthouse opens in May.')
    const connector = w.connector({
      fetch: async (address, init) => {
        const answer = await w.fetch(address, init)
        if (String(address).includes('/_layouts/')) w.library.permissions('Plan.txt', [{ person: w.victor }])
        return answer
      },
    })
    const outcome = await connector.read(callOf('lighthouse'))
    expect(outcome).toMatchObject({ kind: 'done', output: [] })
  })

  test('and a file that is not there any more is as if it had not been found', async () => {
    w.library.addFile('Plan.txt', 'The lighthouse opens in May.')
    const { index } = w.docs.graph.asPerson
    index.hold()
    try {
      w.library.remove('Plan.txt')
      expect(await w.ask('lighthouse')).toMatchObject({ kind: 'done', output: [], notes: [] })
    } finally {
      index.catchUp()
    }
  })
})

describe('a site that the settings do not name', () => {
  test('is never searched and never read, whoever the person is', async () => {
    const name = own('salaries')
    const other = w.docs.graph.site(`/sites/${name}`, name)
    const library = other.library('Documents')
    library.permissions('', [{ everyoneExceptExternal: true }])
    library.addFile('Salaries.txt', 'The word lantern and the salaries.')
    w.library.addFile('Lamps.txt', 'The word lantern and the lamps.')
    const asked = await w.asked(async () => expect(titlesOf(await w.ask('lantern'))).toEqual(['Lamps.txt']))
    expect(asked.join('\n')).not.toContain(encodeURIComponent(library.id))
    // the same question with the other site named shows that the person may read it
    w.settings = settingsFor([other.address])
    expect(titlesOf(await w.ask('lantern'))).toEqual(['Salaries.txt'])
  })

  test('is not read when a result points there', async () => {
    const name = own('salaries')
    const other = w.docs.graph.site(`/sites/${name}`, name)
    const library = other.library('Documents')
    library.permissions('', [{ everyoneExceptExternal: true }])
    const id = library.addFile('Salaries.txt', 'The word lantern and the salaries.')
    const page = other.page('Pay day', { parts: [{ html: '<p>The word lantern.</p>' }] })
    page.permissions([{ everyoneExceptExternal: true }])
    const pageId = page.id
    const hit = (webUrl: string) => ({ hitId: id, resource: { name: 'x.txt', webUrl, parentReference: { siteId: other.id, driveId: library.id, sharepointIds: { listItemUniqueId: pageId } } } })
    const asked = await w.asked(async () => {
      const found = async (webUrl: string) => {
        const connector = w.connector({ fetch: async (address, init) => (String(address).endsWith('/search/query') ? Response.json({ value: [{ hitsContainers: [{ hits: [hit(webUrl)], moreResultsAvailable: false }] }] }) : w.fetch(address, init)) })
        return connector.read(callOf('lantern'))
      }
      // with its true address nothing is asked at all
      expect(await found(`${other.address}/Documents/Salaries.txt`)).toMatchObject({ kind: 'done', output: [] })
      expect(await found(`${other.address}/SitePages/Pay-day.aspx`)).toMatchObject({ kind: 'done', output: [] })
      expect(await found(`${w.site.address}-old/Documents/Salaries.txt`)).toMatchObject({ kind: 'done', output: [] })
      expect(await found('https://elsewhere.example.test/sites/handbook/Salaries.txt')).toMatchObject({ kind: 'done', output: [] })
      expect(await found('not an address')).toMatchObject({ kind: 'done', output: [] })
    })
    expect(asked).toEqual([])
    // an address that lies: the file itself says to which site it belongs, and nothing of its text is asked for
    const more = await w.asked(async () => {
      const connector = w.connector({ fetch: async (address, init) => (String(address).endsWith('/search/query') ? Response.json({ value: [{ hitsContainers: [{ hits: [hit(`${w.site.address}/Documents/x.txt`)], moreResultsAvailable: false }] }] }) : w.fetch(address, init)) })
      expect(await connector.read(callOf('lantern'))).toMatchObject({ kind: 'done', output: [] })
    })
    expect(more).toHaveLength(1)
    expect(more[0]).not.toContain('/content')
  })

  test('also when it lies below a named one, or its name begins in the same way', async () => {
    for (const path of [`${w.site.path}/board`, `${w.site.path}-archive`]) {
      const other = w.docs.graph.site(path, own('other'))
      const library = other.library('Documents')
      library.permissions('', [{ everyoneExceptExternal: true }])
      library.addFile('Minutes.txt', 'The word lantern and the board.')
      other.page('News of the board', { parts: [{ html: '<p>The word lantern.</p>' }] }).permissions([{ everyoneExceptExternal: true }])
    }
    w.library.addFile('Lamps.txt', 'The word lantern and the lamps.')
    const asked = await w.asked(async () => expect(titlesOf(await w.ask('lantern'))).toEqual(['Lamps.txt']))
    expect(asked.filter((line) => line.includes('/content') || line.includes('/pages/'))).toHaveLength(1)
  })

  test('and two named sites are both read, whatever letters the settings have for them', async () => {
    const name = own('Travel Rules')
    const other = w.docs.graph.site(`/sites/${name}`, name)
    const library = other.library('Documents')
    library.permissions('', [{ everyoneExceptExternal: true }])
    library.addFile('Travel.txt', 'The word lantern on a journey.')
    w.library.addFile('Lamps.txt', 'The word lantern and the lamps.')
    w.settings = settingsFor([w.site.address.toUpperCase().replace('HTTPS', 'https'), `${other.address}/`])
    expect(titlesOf(await w.ask('lantern'))).toEqual(['Lamps.txt', 'Travel.txt'])
  })
})

describe('links and folders', () => {
  test('a file that is shared by a link with everybody comes when the person has opened the link, and not before', async () => {
    const id = w.library.addFile('Shared.txt', 'The word lantern in a shared file.')
    for (const link of ['organization', 'anonymous'] as const) {
      w.library.permissions('Shared.txt', [{ person: w.mia }, { link }])
      expect(titlesOf(await w.ask('lantern', 'victor'))).toEqual([])
    }
    w.docs.graph.asPerson.openLink(w.victor, w.library.id, id)
    expect(titlesOf(await w.ask('lantern', 'victor'))).toEqual(['Shared.txt'])
  })

  test('a file in a folder with its own rights follows the folder', async () => {
    w.library.addFile('Board/2026/Minutes.txt', 'The word lantern in the minutes.')
    w.library.addFile('General.txt', 'The word lantern for all.')
    w.library.permissions('Board', [{ person: w.mia }])
    expect(titlesOf(await w.ask('lantern'))).toEqual(['General.txt', 'Minutes.txt'])
    expect(titlesOf(await w.ask('lantern', 'victor'))).toEqual(['General.txt'])
    // the file itself can be opened for somebody whom the folder keeps out
    w.library.permissions('Board/2026/Minutes.txt', [{ person: w.victor }])
    expect(titlesOf(await w.ask('lantern', 'victor'))).toEqual(['General.txt', 'Minutes.txt'])
    expect(titlesOf(await w.ask('lantern'))).toEqual(['General.txt'])
  })

  test('a folder itself is no document', async () => {
    w.library.addFolder('Lantern')
    expect(await w.ask('lantern')).toMatchObject({ kind: 'done', output: [], notes: [] })
  })
})

describe('the person', () => {
  test('is needed: the account of the connection never reads for nobody', async () => {
    const asked = await w.asked(async () => {
      expect(await w.connector().read(callOf('lantern', { forPerson: null }))).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
      expect(await w.ask('lantern', 'nobody')).toMatchObject({ kind: 'not_sent', code: 'no_secret' })
    })
    expect(asked).toEqual([])
  })

  test('who has given too few rights gets a clear refusal, and never an empty answer', async () => {
    w.library.addFile('Lamps.txt', 'The word lantern and the lamps.')
    await w.agree('mia', w.mia, 'offline_access User.Read')
    expect(await w.ask('lantern')).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
})
