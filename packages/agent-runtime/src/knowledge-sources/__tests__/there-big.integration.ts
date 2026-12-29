/**
 * Many documents of a system (KBS-8, #2001): reading them again asks only for what has changed, and a folder with more files than a source takes says so. The numbers of the evaluation come
 * from `DOCUMENTS=10000 FILES=50000`, which take minutes. What is asked for does not depend on how many there are, and that is what the smaller numbers show each time.
 */
import { expect, test } from 'bun:test'
import { createSealer } from '../../content-checks/seal.ts'
import { KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { AREA, BASE, EDDIE, OLGA, SVEN, thereWorld } from './there-world.ts'

const DOCUMENTS = Number(process.env.DOCUMENTS ?? 600)
const FILES = Number(process.env.FILES ?? 3_000)

test(`10 changes in ${DOCUMENTS} documents: under 60 seconds and under 100 requests`, async () => {
  const w = await thereWorld()
  try {
    const site = w.site()
    site.siteGroup('IT Service Visitors', [w.docs.graph.group('Readers', [w.people.olga, w.people.eddie, w.people.sven])])
    const library = site.library('Documents')
    for (let n = 0; n < 10; n++) library.addFile(`More/File ${n}.md`, `# File ${n}\n\nThe laptop of the reading 1.\n`)
    library.fill({ files: DOCUMENTS - 10, perFolder: 100, types: ['md'] })
    const source = await w.add('microsoft', ['IT Service', 'Documents'], { repeats: null })
    const round = async () => {
      const [asked, begun] = [w.docs.server.requests, performance.now()]
      await w.round()
      return { ms: Math.round(performance.now() - begun), requests: w.docs.server.requests - asked }
    }
    const first = await round()
    expect(await w.source(source.id)).toMatchObject({ documents: DOCUMENTS, last: { state: 'done', counts: { new: DOCUMENTS } } })

    for (let n = 0; n < 4; n++) library.change(`More/File ${n}.md`, `# File ${n}\n\nThe laptop with the zeppelin.\n`)
    for (let n = 0; n < 3; n++) library.addFile(`More/New ${n}.md`, `# New ${n}\n\nThe laptop with the zeppelin.\n`)
    library.permissions('More/New 0.md', [{ person: w.people.olga, role: 'read' }])
    library.remove('More/File 5.md')
    library.rename('More/File 6.md', 'File six.md')
    library.permissions('More/File 7.md', [{ person: w.people.olga, role: 'read' }])
    await w.sources.read(AREA, EDDIE, BASE, source.id)
    const again = await round()
    console.log(`The first reading of ${DOCUMENTS} documents: ${first.ms} ms, ${first.requests} requests. 10 changes: ${again.ms} ms, ${again.requests} requests.`)
    expect(again.ms).toBeLessThan(60_000)
    // with few documents a person who wants a reading has all rights asked for once more
    if (DOCUMENTS > 510) expect(again.requests).toBeLessThan(100)
    expect((await w.source(source.id))).toMatchObject({ documents: DOCUMENTS + 2, last: { state: 'done', counts: { new: 3, changed: 5, gone: 1, same: DOCUMENTS - 6 } } })
    const found = async (who: typeof SVEN) => (await w.searching.search(AREA, who, BASE, { question: 'zeppelin', by: 'words', limit: 20 })).parts.map(({ document }) => document.title).toSorted()
    expect(await found(OLGA)).toEqual(['File 0', 'File 1', 'File 2', 'File 3', 'New 0', 'New 1', 'New 2'])
    expect(await found(SVEN)).toEqual(['File 0', 'File 1', 'File 2', 'File 3', 'New 1', 'New 2'])
  } finally {
    await w.drop()
  }
}, 900_000)

test(`a folder with ${FILES} files, most of them pictures, and one with more than a source takes`, async () => {
  const w = await thereWorld()
  try {
    const site = w.site()
    site.siteGroup('IT Service Visitors', [w.people.olga, w.people.sven])
    const library = site.library('Documents')
    library.fill({ files: FILES, perFolder: FILES, types: ['md'], among: [{ files: FILES - 20, type: 'heic' }] })
    const source = await w.add('microsoft', ['IT Service', 'Documents'], { repeats: null })
    const begun = performance.now()
    const memory = process.memoryUsage().rss
    await w.round()
    console.log(`${FILES} files: ${Math.round(performance.now() - begun)} ms, ${w.docs.server.requests} requests, ${Math.round((process.memoryUsage().rss - memory) / 1_000_000)} MB more.`)
    const all = await w.source(source.id)
    expect(all.last).toMatchObject({ state: 'done', isCut: false })
    expect(all.documents).toBe(all.last!.counts!.new!)
    expect(Object.values(all.last!.counts!).reduce((sum, one) => sum + one, 0)).toBe(FILES)
    // no picture was loaded: a file is asked for twice, because Microsoft answers with the address where it lies
    if (FILES < 10_000) expect(w.docs.server.seen.filter(({ path }) => /content|download/i.test(path)).length).toBe(2 * all.documents)

    const few = site.library('Few')
    for (let n = 0; n < 30; n++) few.addFile(`File ${n}.md`, `# File ${n}\n\nThe laptop of ${n}.\n`)
    const second = await w.add('microsoft', ['IT Service', 'Few'], { repeats: null })
    const reads = w.reader({ documents: { systems: w.systems, rights: w.rights, sealer: createSealer(KEYS), mostFiles: 25 } })
    await reads.round(AREA, new AbortController().signal)
    await w.read()
    expect(await w.source(second.id)).toMatchObject({ documents: 25, last: { state: 'done', isCut: true, counts: { new: 25 } } })
    // what is here already stays, also when there are others that would come first
    const before = (await w.sees(SVEN)).filter((title) => title.startsWith('File'))
    for (let n = 0; n < 5; n++) few.addFile(`A new one ${n}.md`, `# New ${n}\n\nThe laptop of a new one.\n`)
    await w.sources.read(AREA, EDDIE, BASE, second.id)
    await reads.round(AREA, new AbortController().signal)
    await w.read()
    expect((await w.sees(SVEN)).filter((title) => title.startsWith('File') || title.startsWith('A new'))).toEqual(before)
  } finally {
    await w.drop()
  }
}, 900_000)
