/** What somebody sends as the files of a map (USE-9): archives of other programs, and those that somebody made to do harm. */
import { describe, expect, test } from 'bun:test'
import { rawZip, type RawZipEntry } from '../../../../../../packages/agent-spec/src/as-file/__tests__/raw-zip.ts'
import { rawTar, zipped, type RawEntry } from '../../../../../../packages/agent-spec/src/release/__tests__/helpers.ts'
import { unpacked } from '../archive.ts'

const WORD = 'ontology/words/a.yaml'
const zip = (...entries: Array<RawZipEntry | string>) => unpacked(rawZip(entries.map((entry) => (typeof entry === 'string' ? { name: entry } : entry))))
const tar = (...entries: RawEntry[]) => unpacked(zipped(rawTar(entries)))
const filesIn = (found: ReturnType<typeof unpacked>) => ('why' in found ? found.why : [...found.files.keys()])
const mistakesIn = (found: ReturnType<typeof unpacked>) => ('why' in found ? found.why : found.mistakes.map(({ file, message }) => [file, message]))
const LINK = 'This is a link to another place, and nobody goes there. Put the file itself here.'
const LEAVES = 'This name leads out of its folder.'

describe('the folder of the map', () => {
  test('at the top, in a folder of the archive, and deep in a repository', () => {
    expect(filesIn(zip('company-map.yaml', WORD))).toEqual(['company-map.yaml', WORD])
    expect(filesIn(zip(`repo-3f2a/${WORD}`, 'repo-3f2a/README.md', 'repo-3f2a/src/x.ts'))).toEqual([WORD])
    expect(filesIn(zip('repo/company/map/company-map.yaml', `repo/company/map/${WORD}`, 'repo/README.md'))).toEqual(['company-map.yaml', WORD])
    expect(filesIn(tar({ path: './company-map.yaml' }, { path: `./${WORD}` }))).toEqual(['company-map.yaml', WORD])
    expect(filesIn(zip(`C/ONTOLOGY/words/a.yml`))).toEqual(['ONTOLOGY/words/a.yml'])
  })
  test('none, and more than one', () => {
    expect(filesIn(zip('README.md'))).toBe('There is no company map in this archive: neither a file "company-map.yaml" nor a folder "ontology".')
    expect(filesIn(zip('ontology.yaml', 'x/ontology'))).toContain('There is no company map')
    expect(filesIn(zip(`a/${WORD}`, `b/${WORD}`))).toBe('There is more than one company map in this archive: in "a/", "b/". Send one of them.')
    // the files of a package beside the map, and a map below the map
    const below = zip(WORD, `examples/${WORD}`)
    expect([filesIn(below), 'others' in below && below.others]).toEqual([[WORD], [`examples/${WORD}`]])
  })
  test('what a system puts beside the files is not there', () => {
    const found = zip(WORD, `__MACOSX/${WORD}`, 'ontology/words/.DS_Store', '.git/config', '.github/x.yaml', 'ontology/Thumbs.db', 'README.md')
    expect([filesIn(found), 'others' in found && found.others]).toEqual([[WORD], ['README.md']])
  })
})

describe('archives that do harm', () => {
  test('a name that leads out of its folder: no file is looked at', () => {
    for (const name of ['../company-map.yaml', 'ontology/words/../../../etc/passwd', '/etc/passwd', 'C:/windows/a.yaml', 'x/..', '..\\..\\a.yaml']) {
      const found = zip(WORD, name)
      expect([name, filesIn(found), (mistakesIn(found) as string[][]).map(([, message]) => message)]).toEqual([name, [], [LEAVES]])
    }
  })
  test('links are not followed, of either kind', () => {
    expect(mistakesIn(tar({ path: WORD }, { path: 'ontology/words/b.yaml', kind: '2', link: '/etc/passwd', content: '' }, { path: 'ontology/words/c.yaml', kind: '1', link: WORD, content: '' }))).toEqual([['ontology/words/b.yaml', LINK], ['ontology/words/c.yaml', LINK]])
    expect(mistakesIn(zip(WORD, { name: 'ontology/words/b.yaml', content: '/etc/passwd', madeBy: 3, rights: 0o120777 }))).toEqual([['ontology/words/b.yaml', LINK]])
  })
  test('a file twice, one that is too large, and more than fits', () => {
    expect(mistakesIn(zip(WORD, { name: WORD, content: 'another' }))).toEqual([[WORD, 'This file is in the archive twice.']])
    expect(mistakesIn(zip(WORD, { name: 'ontology/words/b.yaml', content: 'x'.repeat(1_048_577) }))).toEqual([['ontology/words/b.yaml', 'A file has at most 1048576 bytes (1 MB). This one has 1048577.']])
    const full = Array.from({ length: 70 }, (_, n): RawZipEntry => ({ name: `ontology/words/a-${n}.yaml`, content: 'x'.repeat(1_048_576) }))
    expect(filesIn(zip(...full))).toBe('There is more in this archive than 64 MB.')
    expect(filesIn(zip(...Array.from({ length: 60_001 }, (_, n) => ({ name: `ontology/words/a-${n}.yaml`, content: 'x', way: 0 }))))).toBe('There are more than 60,000 files in this archive.')
  }, 30_000)
  test('a file that says that it is small and is not', () => {
    expect(filesIn(zip(WORD, { name: 'ontology/words/b.yaml', content: 'x'.repeat(5_000_000), size: 10 }))).toBe('There is more in this archive than 64 MB.')
  })
  test('no archive, a part of one, and one with a password', () => {
    const whole = rawZip([{ name: WORD, content: 'id: a' }])
    expect(filesIn(unpacked(new Uint8Array()))).toBe('These are not the files of a company map. Send them as a zip or as tar.gz.')
    expect(filesIn(unpacked(new TextEncoder().encode('{"entries": []}')))).toBe('These are not the files of a company map. Send them as a zip or as tar.gz.')
    for (const part of [whole.slice(0, 40), whole.slice(0, whole.length - 30), zipped(rawTar([{ path: WORD }])).slice(0, 60)]) expect(filesIn(unpacked(part))).toBe('This archive is damaged, or a part of it is missing. Pack the files again.')
    expect(filesIn(zip({ name: WORD, flags: 1 }))).toBe('This archive has a password. Pack the files without one.')
  })
})
