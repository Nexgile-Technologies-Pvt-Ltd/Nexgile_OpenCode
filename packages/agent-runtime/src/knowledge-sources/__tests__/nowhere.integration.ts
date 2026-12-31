/**
 * Whoever may not open a document in the system that it comes from is not told that it exists (KBS-8, #2001): neither its title nor a word of it stands in any list, answer, comparison,
 * measurement, report or error of the base. Every public method is called here, also by those who look after the base, and a new one has to be added below before this test passes.
 */
import { expect, test } from 'bun:test'
import { BaseRefused, BaseSearching, KnowledgeBases, KnownQuestions, Measurements } from '../../knowledge-bases/index.ts'
import type { Asker } from '../../knowledge-bases/index.ts'
import { ROBOT } from '../../knowledge-bases/__tests__/world.ts'
import { KnowledgeSources } from '../index.ts'
import { ADA, AREA, BASE, BRITTA, EDDIE, HOUR, NILS, OLGA, SVEN, thereWorld, type ThereWorld } from './there-world.ts'

/** What stands only in the hidden documents: in their titles, their folder and their texts. */
const SECRETS = ['zanzibar', 'timbuktu', 'samarkand']

interface Ids {
  who: Asker
  /** The documents that are hidden, by their names. */
  names: string[]
  /** A question whose answer stands in one of them, and one without any. */
  questions: string[]
  source: string
}
type Calls = Record<string, ((w: ThereWorld, ids: Ids) => Promise<unknown>) | 'names no document' | 'private'>
const each = <T>(of: readonly T[], work: (one: T) => Promise<unknown>) => Promise.all(of.map((one) => said(() => work(one))))
/** What somebody hears, also when it is a refusal. */
const said = async (work: () => Promise<unknown>): Promise<unknown> => {
  try {
    return (await work()) ?? null
  } catch (error) {
    if (error instanceof BaseRefused) return { code: error.code, message: error.message }
    throw error
  }
}

const CALLS: Array<[of: { prototype: object }, calls: Calls]> = [
  [KnowledgeBases, {
    list: (w, { who }) => w.bases.list(AREA, who),
    testedBy: 'names no document', hasFor: 'names no document', choices: 'names no document', make: 'names no document', mayChange: 'names no document',
    get: (w, { who }) => w.bases.get(AREA, who, BASE),
    set: (w, { who }) => w.bases.set(AREA, who, BASE, { about: 'Another sentence.' }),
    changes: (w, { who }) => w.bases.changes(AREA, who, BASE),
    getChange: (w, { who }) => each([1, 2, 3], (number) => w.bases.getChange(AREA, who, BASE, number)),
    whenRead: async (w, { who }) => w.bases.whenRead(AREA, who, BASE, await w.bases.getChange(AREA, who, BASE, 1), 10),
    unreadable: (w, { who }) => w.bases.unreadable(AREA, who, BASE),
    documents: (w, { who }) => Promise.all([1, 2, undefined].map((version) => w.bases.documents(AREA, who, BASE, { ...(version !== undefined && { version }) }))),
    document: (w, { who, names }) => each(names.flatMap((name) => [1, 2].map((version) => [name, version] as const)), ([name, version]) => w.bases.document(AREA, who, BASE, name, version)),
    file: (w, { who, names }) => each(names, (name) => w.bases.file(AREA, who, BASE, name)),
    versions: (w, { who }) => w.bases.versions(AREA, who, BASE),
    compare: (w, { who }) => w.bases.compare(AREA, who, BASE, { from: 1, to: 2 }),
    setReaders: (w, { who, names }) => each(names, (name) => w.bases.setReaders(AREA, who, BASE, name, null)),
    // whoever changes something has to know the name, which has the id of the document there in it
    change: (w, { who, names }) => each(names, (name) => w.bases.change(AREA, who, BASE, { remove: [name] })),
    put: (w, { who, names }) => each(names, (name) => w.bases.put(AREA, who, BASE, { key: name, title: 'Mine' }, { name: 'mine.md', size: 4, bytes: (async function* () { yield new TextEncoder().encode('mine') })() })),
    forgetUnreadable: (w, { who, names }) => each(names, (name) => w.bases.forgetUnreadable(AREA, who, BASE, name)),
    erase: (w, { who, names }) => each(names, (name) => w.bases.erase(AREA, who, BASE, name)),
    // it says yes or no to a name that somebody has, and `erase` above says the same
    erasable: 'names no document',
    // the program itself, for a person who is deleted
    eraseFor: 'names no document',
    ofFile: (w, { who }) => w.fileIds().then((ids) => each(ids, (file) => w.bases.ofFile(AREA, who, file))),
    scans: (w, { who }) => w.bases.scans(AREA, who, BASE),
    approve: (w, { who }) => w.bases.approve(AREA, who, BASE, 2, { note: null }),
    withdraw: (w, { who }) => w.bases.withdraw(AREA, who, BASE, null),
    refuse: (w, { who }) => w.bases.refuse(AREA, who, BASE, 'Not yet.'),
    back: (w, { who }) => w.bases.back(AREA, who, BASE, 1),
    remove: 'names no document',
    indexOf: 'private', inDatabase: 'private', removeAll: 'private', isAsSeen: 'private', asSeen: 'private', take: 'private', keep: 'private', isUsable: 'private', isOpenThere: 'private', partOutside: 'private', documentIn: 'private', isHidden: 'private', versionNow: 'private',
  }],
  [KnownQuestions, {
    list: (w, { who }) => w.questions.list(AREA, who, BASE, { state: 'known' }),
    add: (w, { who, names }) => each(names, (document) => w.questions.add(AREA, who, BASE, { question: 'Where is it?', right: [{ document, text: null }] })),
    addMany: (w, { who, names }) => w.questions.addMany(AREA, who, BASE, names.map((document) => ({ question: 'Where is it?', right: [{ document, text: null }] })), { isTry: true }),
    mark: (w, { who, names }) => each(names, (document) => w.questions.mark(AREA, who, BASE, 'Where is it?', { document, version: 1, part: 1 }, 'right')),
    set: (w, { who, questions }) => each(questions, (question) => w.questions.set(AREA, who, BASE, question, { isGood: true })),
    draft: 'names no document', stopDrafting: 'names no document', remove: 'names no document',
    staysHere: 'private', eyesOf: 'private', seenNow: 'private', take: 'private', hiddenMarks: 'private', note: 'private',
  }],
  [Measurements, {
    now: (w, { who }) => w.measurements.now(AREA, who, BASE),
    get: (w, { who }) => w.measurements.get(AREA, who, BASE, 1),
    list: (w, { who }) => w.measurements.list(AREA, who, BASE),
    questions: (w, { who }) => w.measurements.questions(AREA, who, BASE, 1),
    start: 'names no document', stop: 'names no document', compare: 'names no document', compareNoMore: 'names no document', wanted: 'private',
  }],
  [BaseSearching, {
    get: (w, { who }) => w.searching.get(AREA, who, BASE),
    search: (w, { who }) => each(['the plan', 'laptop', 'Zanzibar', 'Timbuktu 4711'], (question) => Promise.all(['words', 'both'].map((by) => said(async () => {
      // the question itself comes back with what is known of it
      const { known, ...found } = await w.searching.search(AREA, who, BASE, { question, by: by as 'words', version: 1 })
      return [found, JSON.stringify(known ?? null).replaceAll(question, '')]
    })))),
    days: (w, { who }) => w.searching.days(AREA, who, BASE),
    people: 'names no document', set: 'names no document', stopRebuild: 'names no document',
    // it answers as `get` above, with how many documents are read again and not which
    readAgain: 'names no document',
    readBefore: 'private', ownOnly: 'private', readerAs: 'private', viewOf: 'private', note: 'private',
  }],
  [KnowledgeSources, {
    list: (w, { who }) => w.sources.list(AREA, who, BASE),
    titles: (w, { source }) => w.sources.titles(AREA, [source]),
    get: (w, { who, source }) => w.sources.get(AREA, who, BASE, source),
    report: (w, { who, source }) => w.sources.report(AREA, who, BASE, source, { limit: 200 }),
    readings: (w, { who, source }) => w.sources.readings(AREA, who, BASE, source),
    cameIn: (w, { who, source }) => w.sources.cameIn(AREA, who, BASE, source, { limit: 100 }),
    askAgain: (w, { who, source }) => w.sources.askAgain(AREA, who, BASE, source),
    takeAgain: (w, { who, source, names }) => each(names, (name) => w.sources.takeAgain(AREA, who, BASE, source, name)),
    set: (w, { who, source }) => w.sources.set(AREA, who, BASE, source, { title: 'IT' }),
    pause: async (w, { who, source }) => [await w.sources.pause(AREA, who, BASE, source, true), await w.sources.pause(AREA, who, BASE, source, false)],
    read: (w, { who, source }) => w.sources.read(AREA, who, BASE, source),
    remove: 'names no document', add: 'names no document', addSystem: 'names no document', basesOf: 'names no document', basesByConnection: 'names no document',
    // it reads a page of a website, for whoever may set the source, and refuses one that reads a document system
    tryPage: (w, { who, source }) => said(() => w.sources.tryPage(AREA, who, BASE, { address: 'https://help.example.com/', source }, new AbortController().signal)),
    withoutBrowser: 'names no document',
    // it shows what the connection of the area sees, and only to administrators
    places: 'names no document',
    // the bases ask it for the documents that they show, and `documents` above is asked here
    ofDocuments: 'private',
    view: 'private', viewOf: 'private', chooser: 'private', mayAdd: 'private', keep: 'private', otherPages: 'private', otherPlace: 'private', readerThere: 'private', checked: 'private', placesOf: 'private',
  }],
]

test('every public method of the bases is asked here', () => {
  for (const [of, calls] of CALLS) expect(Object.keys(calls).toSorted()).toEqual(Object.getOwnPropertyNames(of.prototype).filter((name) => name !== 'constructor').toSorted())
})

const guide = (about: string) => `# ${about}\n\nHow somebody sets up a laptop: ${about}.\n`

test('whoever has lost a right finds no title and no word of the document in any answer', async () => {
  const w = await thereWorld()
  try {
    const site = w.site()
    const library = site.library('Documents')
    library.addFile('Guides/VPN.md', guide('the way into the office'))
    for (const [name, text] of [['Zanzibar plan.md', guide('the plan for Timbuktu, code 4711')], ['Zanzibar broken.docx', 'PK\u0003\u0004 no file of Timbuktu'], ['Zanzibar old.md', guide('the old plan for Timbuktu')], ['Zanzibar new.md', guide('a third plan for Timbuktu')]] as const) library.addFile(`Samarkand/${name}`, text)
    const everybody = [w.people.eddie, w.people.sven, w.people.nils, w.people.olga, w.people.ada, w.people.britta]
    site.siteGroup('IT Service Visitors', everybody)
    library.permissions('Samarkand', everybody.map((person) => ({ person, role: 'read' as const })))
    const { id: source } = await w.add('microsoft', ['IT Service', 'Documents'], { title: 'Documents of IT' })
    await w.round()
    const all = (await w.bases.documents(AREA, EDDIE, BASE)).documents
    const names = [...all, ...(await w.bases.unreadable(AREA, EDDIE, BASE))].filter(({ title }) => title?.startsWith('Zanzibar')).map(({ name }) => name)
    expect(names).toHaveLength(4)
    const plan = all.find(({ title }) => title === 'Zanzibar plan')!.name
    const questions = [(await w.questions.add(AREA, EDDIE, BASE, { question: 'What is the plan?', right: [{ document: plan, text: null }] })).id, (await w.questions.add(AREA, EDDIE, BASE, { question: 'Which way leads into the office?', right: [{ document: all.find(({ title }) => title === 'VPN')!.name, text: null }] })).id]
    await w.measurements.start(AREA, EDDIE, BASE)
    await w.measurer().measureAll(AREA, new AbortController().signal)
    // only Nils may read it before it is gone. Whoever could read a document last still finds its name in the older versions
    library.permissions('Samarkand/Zanzibar old.md', [{ person: w.people.nils, role: 'read' }])
    await w.sources.read(AREA, EDDIE, BASE, source)
    await w.round()
    // the second version: one of them has another text, one is gone, and one more cannot be read
    library.change('Samarkand/Zanzibar new.md', guide('a fourth plan for Timbuktu'))
    library.remove('Samarkand/Zanzibar old.md')
    library.addFile('Samarkand/Zanzibar second.docx', 'PK\u0003\u0004 no file of Timbuktu either')
    await w.sources.read(AREA, EDDIE, BASE, source)
    await w.round()
    const heard = async (who: Asker) => {
      const found: Record<string, string> = {}
      for (const [of, calls] of CALLS) for (const [method, call] of Object.entries(calls)) if (typeof call === 'function') found[`${(of as unknown as { name: string }).name}.${method}`] = JSON.stringify(await said(() => call(w, { who, names, questions, source })), (_key, value: unknown) => (value instanceof Map ? [...value] : value instanceof Set ? [...value] : value))
      return found
    }
    const tells = (found: Record<string, string>) => Object.keys(found).filter((method) => SECRETS.some((word) => found[method]!.toLowerCase().includes(word)))
    // a proof that this test would see them: whoever may read them there hears of them in all these places
    expect(tells(await readOnly(w, EDDIE, { names, questions, source }))).toMatchInlineSnapshot(`
      [
        "KnowledgeBases.documents",
        "KnowledgeBases.document",
        "KnowledgeBases.unreadable",
        "KnowledgeBases.compare",
        "KnownQuestions.list",
        "Measurements.questions",
        "KnowledgeSources.report",
      ]
    `)
    expect(tells(await heard(SVEN))).toMatchInlineSnapshot(`
      [
        "KnowledgeBases.documents",
        "KnowledgeBases.document",
        "KnowledgeBases.file",
        "KnowledgeBases.ofFile",
        "BaseSearching.search",
      ]
    `)

    library.permissions('Samarkand', [{ person: w.people.nils, role: 'read' }])
    w.later(HOUR + 1000)
    for (const who of [OLGA, EDDIE, SVEN, ADA, BRITTA, ROBOT, NILS]) expect([who.id, tells(await heard(who))]).toEqual([who.id, []])
    // the same words as for a document that there never was
    const other = names.map((name) => name.replace(/[^/]+$/, '01ABCDEF'))
    for (const who of [OLGA, EDDIE, SVEN, ADA]) {
      const neutral = (answer: unknown) => [...names, ...other].reduce((text, name) => text.replaceAll(name, '…'), JSON.stringify(answer))
      for (const method of ['document', 'file', 'setReaders', 'erase', 'forgetUnreadable'] as const) {
        const call = CALLS[0]![1][method] as (w: ThereWorld, ids: Ids) => Promise<unknown>
        expect([who.id, method, neutral(await call(w, { who, names, questions, source }))]).toEqual([who.id, method, neutral(await call(w, { who, names: other, questions, source }))])
      }
    }
    // whoever tries words finds nothing by them, and no number says that there is something
    const tried = async (who: Asker, words: string) => {
      const [listed, known, reported] = [await w.bases.documents(AREA, who, BASE, { words }), await w.questions.list(AREA, who, BASE, { state: 'known', words }), await w.sources.report(AREA, who, BASE, source, { words })]
      return [listed.count, listed.documents.length, known.count, known.questions.length, reported.count, reported.pages.length]
    }
    expect(await tried(OLGA, 'zanzibar')).toEqual([0, 0, 0, 0, 0, 0])
    expect((await tried(OLGA, 'vpn')).slice(0, 4)).toEqual([1, 1, 1, 1])
    // and nothing about them in what the area keeps of all this
    const kept = JSON.stringify([await w.record(), w.lines]).toLowerCase()
    for (const word of SECRETS) expect(kept).not.toContain(word)
  } finally {
    await w.drop()
  }
}, 120_000)

/** What changes nothing, so that the same can be asked again afterwards. */
async function readOnly(w: ThereWorld, who: Asker, ids: Omit<Ids, 'who'>): Promise<Record<string, string>> {
  const found: Record<string, string> = {}
  for (const [of, method] of [[0, 'documents'], [0, 'document'], [0, 'unreadable'], [0, 'compare'], [1, 'list'], [2, 'questions'], [4, 'report']] as const) {
    const [owner, calls] = CALLS[of]!
    found[`${(owner as unknown as { name: string }).name}.${method}`] = JSON.stringify(await said(() => (calls[method] as (w: ThereWorld, ids: Ids) => Promise<unknown>)(w, { ...ids, who })))
  }
  return found
}
