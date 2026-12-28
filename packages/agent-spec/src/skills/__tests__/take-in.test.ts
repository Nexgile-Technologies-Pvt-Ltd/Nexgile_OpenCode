import { describe, expect, test } from 'bun:test'
import { zipSync, gzipSync } from 'fflate'
import { readPackage } from '../../files/index.ts'
import { PACKAGE_LIMITS } from '../../schema/index.ts'
import { type FoundSkill, type SkillEntry, skillsAmong, skillsIn, type SkillsFound } from '../index.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const words = (one: Uint8Array | undefined) => new TextDecoder().decode(one)
const zip = (files: Record<string, string | Uint8Array>) => zipSync(Object.fromEntries(Object.entries(files).map(([path, said]) => [path, typeof said === 'string' ? bytes(said) : said])))
const skillsOf = (found: SkillsFound): FoundSkill[] => {
  if (!found.ok) throw new Error(`Nothing came in: ${found.why}`)
  return found.skills
}
const only = (files: Record<string, string | Uint8Array>): FoundSkill => {
  const all = skillsOf(skillsIn('skill.zip', zip(files)))
  expect(all).toHaveLength(1)
  return all[0]!
}
const head = (fields: string, body = '# Letters\n\nBe kind.\n') => `---\n${fields}\n---\n\n${body}`
const PLAIN = head('name: refund-letters\ndescription: How we write about refunds.')
/** What came in is right for a package, also to its reader. */
const isRight = ({ name, files }: FoundSkill) => {
  const manifest = 'format: nexgile.agents/v1\nname: p\nversion: "1.0.0"\ntitle: P\ndescription: P\nowner: role:owner\n'
  const agent = `id: a\ntitle: A\ndescription: A\nrole: A\ninstructions: A\nmodel: main\nmode: read\ntools: []\nskills: [${name}]\n`
  const read = readPackage(new Map([['agent-package.yaml', bytes(manifest)], ['agents/a.yaml', bytes(agent)], ...[...files].map(([path, one]) => [`skills/${name}/${path}`, one] as const)]))
  return read.problems.filter(({ file }) => file.startsWith('skills/'))
}

describe('the folder of somebody else', () => {
  test('comes in to the last byte, with whatever is in it', () => {
    const picture = Uint8Array.from({ length: 5_000 }, (_, index) => index % 256)
    const text = '\uFEFF' + head('name: refund-letters\ndescription: "How we write: short."\nlicense: Apache-2.0\nmetadata:\n  author: somebody # and nobody else\n  version: "1.0"\nallowed-tools: Read').replaceAll('\n', '\r\n')
    const found = only({ 'refund-letters/SKILL.md': text, 'refund-letters/logo.png': picture, 'refund-letters/scripts/a.py': 'print(1)\r\n', 'refund-letters/empty.txt': '' })
    expect({ ...found, files: [...found.files.keys()].sort() }).toEqual({
      folder: 'refund-letters', name: 'refund-letters', description: 'How we write: short.', files: ['SKILL.md', 'empty.txt', 'logo.png', 'scripts/a.py'], notes: [], mistakes: [],
    })
    expect(words(found.files.get('SKILL.md'))).toBe(text.slice(1))
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(found.files.get('SKILL.md'))).toBe(text)
    expect(found.files.get('logo.png')).toEqual(picture)
    expect(words(found.files.get('scripts/a.py'))).toBe('print(1)\r\n')
    expect(isRight(found)).toEqual([])
  })

  test('stands at the top, deep below, in a tar.gz, or is one file', () => {
    expect(only({ 'SKILL.md': PLAIN, 'a/b.md': 'x' })).toMatchObject({ folder: '', name: 'refund-letters', notes: [] })
    expect(only({ 'repo-main/skills/refund-letters/SKILL.md': PLAIN, 'repo-main/README.md': 'x', 'repo-main/skills/refund-letters/b.md': 'x' })).toMatchObject({ folder: 'repo-main/skills/refund-letters', notes: [] })
    expect(skillsOf(skillsIn('SKILL.md', bytes(PLAIN)))).toMatchObject([{ folder: '', name: 'refund-letters', mistakes: [] }])
    const tar = new Uint8Array(1024 * 3)
    const [text, sum] = [bytes(PLAIN), () => tar.subarray(0, 512).reduce((all, one) => all + one, 0)]
    tar.set(bytes('refund-letters/SKILL.md'), 0)
    tar.set(bytes(`${text.length.toString(8).padStart(11, '0')}\0`), 124)
    tar.set(bytes('        0'), 148)
    tar.set(bytes('ustar\u000000'), 257)
    tar.set(bytes(`${sum().toString(8).padStart(6, '0')}\0 `), 148)
    tar.set(text, 512)
    expect(skillsOf(skillsIn('skills.tar.gz', gzipSync(tar)))).toMatchObject([{ folder: 'refund-letters', name: 'refund-letters', mistakes: [] }])
  })

  test('two skills in one archive are two, and one inside another belongs to it', () => {
    const all = skillsOf(skillsIn('a.zip', zip({ 'a/SKILL.md': head('name: a\ndescription: A.'), 'b/SKILL.md': head('name: b\ndescription: B.'), 'b/inner/SKILL.md': head('name: c\ndescription: C.') })))
    expect(all.map(({ name, notes, files }) => [name, notes, [...files.keys()]])).toEqual([['a', [], ['SKILL.md']], ['b', [{ code: 'inner_skill', file: 'inner/SKILL.md' }], ['SKILL.md', 'inner/SKILL.md']]])
  })

  test('what a system keeps for itself stays out, and is counted', () => {
    const found = skillsIn('a.zip', zip({ 'a/SKILL.md': PLAIN, 'a/.DS_Store': 'x', '__MACOSX/a/._SKILL.md': 'x', 'a/.git/config': 'x', 'a/scripts/__pycache__/b.pyc': 'x', 'a/b.md': 'x' }))
    expect(found).toMatchObject({ ok: true, hidden: 3 })
    expect([...skillsOf(found)[0]!.files.keys()].sort()).toEqual(['SKILL.md', 'b.md'])
  })
})

describe('what a package does not know', () => {
  test('stays out of the head, and the person hears of each line', () => {
    const found = only({ 'a/SKILL.md': head('# our own\nname: a\ndescription: How we write.\nmodel: large\nhooks:\n  before: [x]\nmetadata:\n  version: 1.10\n  shared: true\nallowed-tools: [Read, Write]') })
    expect(found.mistakes).toEqual([])
    expect(found.notes).toEqual([{ code: 'field_left', field: 'model' }, { code: 'field_left', field: 'hooks' }, { code: 'field_written', field: 'metadata' }, { code: 'field_written', field: 'allowed-tools' }])
    const text = words(found.files.get('SKILL.md'))
    expect(text).not.toMatch(/model|hooks|before/)
    expect(text).toContain('# our own\nname: a\n')
    expect(text).toContain('version: "1.10"')
    expect(text).toContain('allowed-tools: Read Write')
    expect(text.endsWith('# Letters\n\nBe kind.\n')).toBe(true)
    expect(isRight(found)).toEqual([])
  })

  test('a sentence with a colon and no quotes around it was meant as a whole', () => {
    const found = only({ 'a/SKILL.md': head('name: a\ndescription: Use it for letters: refunds, delays # and complaints') })
    expect(found).toMatchObject({ description: 'Use it for letters: refunds, delays # and complaints', notes: [{ code: 'head_written' }], mistakes: [] })
    expect(isRight(found)).toEqual([])
  })

  test('a name that no package has becomes one', () => {
    expect(only({ 'Refund Letters/SKILL.md': head('name: Refund Letters\ndescription: D.') })).toMatchObject({ name: 'refund-letters', notes: [{ code: 'renamed', from: 'Refund Letters', to: 'refund-letters' }], mistakes: [] })
    expect(only({ 'my-folder/skill.md': head('description: D.') })).toMatchObject({ name: 'my-folder', notes: [], mistakes: [] })
    expect(only({ 'x/SKILL.md': head('name: "\u0444"\ndescription: D.') })).toMatchObject({ name: 'skill' })
    expect(isRight(only({ 'x/SKILL.md': head('name: __proto__\ndescription: D.') }))).toEqual([])
  })
})

describe('what cannot come in', () => {
  const why = (found: FoundSkill) => found.mistakes.map(({ file, message }) => `${file}: ${message}`)

  test('says so with the file, and nothing of the skill is unpacked', () => {
    const large = only({ 'a/SKILL.md': PLAIN, 'a/film.bin': new Uint8Array(PACKAGE_LIMITS.fileBytes + 1) })
    expect(why(large)).toEqual([`film.bin: A file has at most 1048576 bytes (1 MB). This one has 1048577.`])
    expect(large.files.size).toBe(0)
    expect(why(only({ 'a/SKILL.md': PLAIN, 'a/film.bin': new Uint8Array(PACKAGE_LIMITS.fileBytes) }))).toEqual([])
  })

  test('200 files beside the text are taken, and one more is not', () => {
    const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`a/files/${index}.md`, 'x']))
    expect(only({ 'a/SKILL.md': PLAIN, ...many(200) })).toMatchObject({ mistakes: [] })
    expect(why(only({ 'a/SKILL.md': PLAIN, ...many(201) }))).toEqual([': A skill has at most 200 files beside its text. This one has 201.'])
  })

  test('more than 10 MB together', () => {
    const parts = Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`a/${index}.bin`, new Uint8Array(1_000_000)]))
    expect(why(only({ 'a/SKILL.md': PLAIN, ...parts }))).toEqual([expect.stringMatching(/^: The files of a skill have at most 10485760 bytes together \(10 MB\)\. These have 11000/)])
  })

  test.each([
    ['no head', '# Letters\n', 'SKILL.md: This file begins with a head between two lines of "---"'],
    ['no description', head('name: a'), 'SKILL.md: "description": '],
    ['an empty text', '---\nname: a\ndescription: D.\n---\n', 'SKILL.md: This file is empty.'],
    ['a head that is no list of fields', head('- a\n- b'), 'SKILL.md: The head of this file cannot be read.'],
  ])('%s', (_, text, message) => {
    const found = only({ 'a/SKILL.md': text })
    expect(why(found)).toEqual([expect.stringContaining(message)])
  })

  test('two names that are one file on Windows, and names that no system has', () => {
    expect(why(only({ 'a/SKILL.md': PLAIN, 'a/B.md': 'x', 'a/b.md': 'y' }))).toEqual([expect.stringContaining('The two are one file on Windows and macOS.')])
    expect(why(only({ 'a/SKILL.md': PLAIN, 'a/skill.md': PLAIN }))).toEqual([expect.stringContaining('The two are one file on Windows and macOS.')])
    expect(why(only({ 'a/SKILL.md': PLAIN, 'a/con.txt': 'x' }))).toEqual(['con.txt: Windows cannot make a file or a folder with the name "con.txt". Choose another one.'])
    expect(why(only({ 'a/SKILL.md': PLAIN, 'a/what?.txt': 'x' }))).toEqual([expect.stringContaining('a character that cannot stand in the name of a file on every system')])
    expect(why(only({ 'a/SKILL.md': PLAIN, [`a/${'x'.repeat(151)}`]: 'x' }))).toEqual([expect.stringContaining('This path is too long.')])
  })

  test('a name that leads out of its folder stops everything, and a link stays out', () => {
    for (const name of ['a/../../b.md', '/etc/passwd', 'C:/b.md', 'a\\..\\b.md']) expect(skillsAmong([entry('a/SKILL.md', PLAIN), entry(name, 'x')])).toEqual({ ok: false, why: 'leaves', file: name })
    const [found] = skillsOf(skillsAmong([entry('a/SKILL.md', PLAIN), { ...entry('a/secrets', '/etc/passwd'), kind: 'link' }]))
    expect(found).toMatchObject({ notes: [{ code: 'link_left', file: 'secrets' }], mistakes: [] })
    expect([...found!.files.keys()]).toEqual(['SKILL.md'])
  })

  test('no skill at all', () => {
    expect(skillsIn('a.zip', zip({ 'README.md': 'x' }))).toEqual({ ok: false, why: 'no_skill' })
    expect(skillsIn('a.zip', new Uint8Array(0))).toEqual({ ok: false, why: 'empty' })
    expect(skillsIn('a.zip', bytes(`PK\u0003\u0004${' and nothing else'.repeat(20)}`))).toEqual({ ok: false, why: 'damaged' })
    expect(skillsIn('a.pdf', bytes('%PDF-1.7'))).toEqual({ ok: false, why: 'other' })
    expect(skillsIn('letter.md', bytes('# No head\n'))).toEqual({ ok: false, why: 'other' })
    expect(skillsIn('a.zip', new Uint8Array(50 * 1024 * 1024 + 1))).toEqual({ ok: false, why: 'too_large' })
  })
})

const entry = (name: string, said: string): SkillEntry => ({ name, kind: 'file', size: bytes(said).length, read: () => bytes(said) })
