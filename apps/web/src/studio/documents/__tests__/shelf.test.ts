/** What the page of the documents does to the files of a project (#1765): everything that a press makes passes the check of the package. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { marked, Shelf } from '../asking'
import { addCommands, cameFrom, askersOf, comparedBy, compareBy, documentsOf, letAsk, readsOf, stopAsking, type NewDocument } from '../shelf'

setupI18n()
const { t } = i18n
const DAY = '2026-12-26'
const FIXTURE = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/refund')
const all = (folder: string): string[] => readdirSync(folder).flatMap((name) => (statSync(join(folder, name)).isDirectory() ? all(join(folder, name)) : [join(folder, name)]))
const REFUND: PackageFiles = new Map(all(FIXTURE).map((path) => [relative(FIXTURE, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]))
const modelOf = (files: PackageFiles) => readPackage(files).package.model
const after = (files: PackageFiles, commands: readonly Command[]): PackageFiles => commands.reduce((now, command) => {
  const done = edit(now, command)
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}, files)
const errorsOf = (files: PackageFiles) => checkPackage(files).findings.filter(({ severity }) => severity === 'error').map(({ code, file, message }) => `${code} ${file}: ${message}`)
const doc = (title: string, text = `# ${title}\n\nSome words about it.\n`, more: Partial<NewDocument> = {}): NewDocument => ({ title, source: `${title}.pdf`, text, replaces: true, ...more })
const add = (files: PackageFiles, ...news: NewDocument[]) => {
  const added = addCommands(t, modelOf(files), news)
  return { ...added, files: after(files, added.commands) }
}

describe('files that are added', () => {
  test('become documents of the package, and the package is still right', () => {
    const { files, ids, added } = add(REFUND, doc('Returns of the shop'), doc('Rücknahme: "Geräte" # 1'), doc('配送说明'), doc('  '), doc('a: b\nc', undefined, { source: 'folder/a:b.md' }))
    expect([ids, added]).toEqual([['returns-of-the-shop', 'rucknahme-gerate-1', 'document', 'pdf', 'a-b-c'], 5])
    expect(errorsOf(files)).toEqual([])
    expect(documentsOf(modelOf(files)).map(({ title }) => title)).toContain('Rücknahme: "Geräte" # 1')
    expect(modelOf(files).documents['a-b-c']).toMatchObject({ title: 'a: b c', source: 'folder/a:b.md' })
  })
  test('any text comes out as it went in', () => {
    for (const body of ['---\nid: x\n---\n', '\n\n  spaces first', '```\n---\n```\n', 'no end of line', '| a | b |\n| --- | --- |\n', '# كل شيء\n\n🧰\n', '%YAML\n...\n', 'one\r\n\r\ntwo\rthree']) {
      const { files, ids } = add(REFUND, doc('Text', body))
      expect([errorsOf(files), modelOf(files).documents[ids[0]!]!.body.trim()]).toEqual([[], body.replaceAll(/\r\n?/g, '\n').trim()])
    }
  })
  test('two with one title get two names', () => expect(add(REFUND, doc('Returns'), doc('Returns', undefined, { source: 'b.pdf' })).ids).toEqual(['returns', 'returns-2']))
  test('one with more than 900,000 characters becomes several, each a right document', () => {
    const text = Array.from({ length: 5_000 }, (_, i) => `## Chapter ${i + 1}\n\n${'A sentence about lamps. '.repeat(16)}\n`).join('\n')
    const { files, ids } = add(REFUND, doc('Handbook', text))
    expect(ids).toEqual(['handbook-1', 'handbook-2', 'handbook-3'])
    expect(errorsOf(files)).toEqual([])
    expect(documentsOf(modelOf(files)).map(({ title }) => title)).toEqual(['Handbook (part 1 of 3)', 'Handbook (part 2 of 3)', 'Handbook (part 3 of 3)'])

    // the same file again, and shorter: the parts that are not needed any more go
    const again = add(files, doc('Handbook', '# Handbook\n\nOnly a page.\n'))
    expect([again.ids, again.added, again.replaced]).toEqual([['handbook-1'], 0, 1])
    expect(documentsOf(modelOf(again.files)).map(({ id, title }) => [id, title])).toEqual([['handbook-1', 'Handbook']])
    expect(errorsOf(again.files)).toEqual([])
  })
  test('a new version of a file takes the place of the old one, unless the person keeps both', () => {
    const { files } = add(REFUND, doc('Returns'))
    const dated = after(files, [{ do: 'setField', file: 'documents/returns.md', path: ['date'], value: '2026-01-01' }])
    expect(cameFrom(modelOf(dated), 'Returns.pdf')).toHaveLength(1)
    const newer = add(dated, doc('Returns', '# New\n\nWithin 14 days.\n'))
    expect(modelOf(newer.files).documents.returns).toEqual({ id: 'returns', title: 'Returns', source: 'Returns.pdf', body: '# New\n\nWithin 14 days.\n' })
    expect(add(dated, doc('Returns', undefined, { replaces: false })).ids).toEqual(['returns-2'])
  })
})

describe('an agent that searches', () => {
  const { files } = add(REFUND, doc('Returns'))
  const model = modelOf(files)
  const agent = Object.values(model.agents)[0]!

  test('gets the connection, the read and a policy, and the package is still right', () => {
    expect(askersOf(files, model, 'search').map(({ asks }) => asks)).toEqual(Object.values(model.agents).map(() => 'no'))
    const searching = after(files, letAsk(t, files, model, 'search', agent, DAY))
    expect(askersOf(searching, modelOf(searching), 'search').find((one) => one.agent.id === agent.id)!.asks).toBe('yes')
    // a person has to look at the search once; nothing else is left to do
    expect(errorsOf(searching)).toEqual([expect.stringContaining('READ_NOT_APPROVED ontology/reads/search-documents.yaml')])
    expect(readsOf(modelOf(searching), 'search')).toEqual([expect.objectContaining({ id: 'search-documents', connection: 'documents', use: 'explain', state: 'draft' })])
    // a second press makes nothing twice
    expect(after(searching, letAsk(t, searching, modelOf(searching), 'search', modelOf(searching).agents[agent.id]!, DAY))).toEqual(searching)

    const stopped = after(searching, stopAsking(modelOf(searching), 'search', modelOf(searching).agents[agent.id]!))
    expect(askersOf(stopped, modelOf(stopped), 'search').find((one) => one.agent.id === agent.id)!.asks).toBe('no')
    expect(errorsOf(stopped)).toEqual([])
  })
  test('whose policy is missing is shown as such, and the press repairs it', () => {
    const searching = after(files, letAsk(t, files, model, 'search', agent, DAY).filter((command) => command.do !== 'allow'))
    expect(askersOf(searching, modelOf(searching), 'search')[0]!.asks).toBe('not_allowed')
    const repaired = after(searching, letAsk(t, searching, modelOf(searching), 'search', modelOf(searching).agents[agent.id]!, DAY))
    expect(askersOf(repaired, modelOf(repaired), 'search')[0]!.asks).toBe('yes')
  })
  test('names that are taken already stay as they are', () => {
    const taken = after(files, [{ do: 'addThing', part: 'connections', id: 'documents', value: { kind: 'sharepoint', access: 'person' } }])
    const searching = after(taken, letAsk(t, taken, modelOf(taken), 'search', agent, DAY))
    expect(readsOf(modelOf(searching), 'search')[0]!.connection).toBe('documents-2')
    expect(errorsOf(searching)).toHaveLength(1)
  })
})

describe('how a question is compared', () => {
  const { files } = add(REFUND, doc('Returns'))
  const agent = Object.values(modelOf(files).agents)[0]!
  const searching = after(files, letAsk(t, files, modelOf(files), 'search', agent, DAY))
  const by = (from: typeof files, way: 'words' | 'meaning' | 'both') => after(from, compareBy(t, modelOf(from), way))
  const readOf = (from: typeof files) => readsOf(modelOf(from), 'search')[0]!

  test('is a choice as soon as there is a search, and by words until somebody chooses', () => {
    expect([comparedBy(modelOf(files)), comparedBy(modelOf(searching))]).toEqual([null, 'words'])
    expect(compareBy(t, modelOf(searching), 'words')).toEqual([])
    const both = by(searching, 'both')
    expect([comparedBy(modelOf(both)), readOf(both).call]).toEqual(['both', { ...readOf(searching).call, by: 'both' } as never])
    expect(errorsOf(both)).toEqual(errorsOf(searching))
    // the model is told what the search does now, and back again the package is byte for byte as before
    expect(readOf(both).description).toBe(t('studio.documents.made.aboutMeaning'))
    expect(by(both, 'meaning')).not.toEqual(both)
    expect(by(both, 'words')).toEqual(searching)
  })
  test('holds for all searches, and what a person has written about one of them stays', () => {
    const own = after(searching, [{ do: 'setField', file: 'ontology/reads/search-documents.yaml', path: ['description'], value: 'Our own words.' }])
    expect(readOf(by(own, 'both')).description).toBe('Our own words.')
    const { id: _id, ...second } = readOf(searching)
    const two = by(after(own, [{ do: 'addThing', part: 'reads', id: 'second-search', value: second as never }]), 'both')
    const mixed = after(two, [{ do: 'setField', file: 'ontology/reads/second-search.yaml', path: ['call', 'by'], value: 'meaning' }])
    expect([comparedBy(modelOf(two)), comparedBy(modelOf(mixed)), comparedBy(modelOf(by(mixed, 'both')))]).toEqual(['both', 'mixed', 'both'])
  })
})

describe('a question', () => {
  const { files } = add(REFUND, doc('Returns', '# Returns\n\n## Time\n\nA lamp can be returned within 30 days.\n'))
  const ask = (question: string) => new Shelf().ask(question, documentsOf(modelOf(files)), 5, new AbortController().signal)
  test('gives the parts with their place', async () => {
    const { chosen, words } = await ask('returning a lamp')
    expect(chosen.map(({ of, place }) => [of.id, place])).toEqual([['returns', 'Returns > Time']])
    expect(marked(chosen[0]!.text, words).filter(({ isFound }) => isFound).map(({ text }) => text)).toEqual(['lamp', 'returned'])
    expect(marked(chosen[0]!.text, words).map(({ text }) => text).join('')).toBe(chosen[0]!.text)
  })
  test('of which nothing stands there gives nothing', async () => expect((await ask('helicopter')).chosen).toEqual([]))
})
