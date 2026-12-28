/** A skill as a whole folder, in TypeScript (./packages/claims.ts), says the same as in YAML (packages/agent-spec/fixtures/v1/claims), and has the same files to the last byte. */
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { agent, agentPackage, build, role, skill, type SkillEntry } from '@nexgile/adk'
import { skillFolder } from '@nexgile/adk/folders'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import claims, { claimLetters, inCode } from './packages/claims.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/claims')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
const bytes = (path: string) => new Uint8Array(readFileSync(join(YAML, path)))

const packageWith = (one: SkillEntry) =>
  build(agentPackage({
    name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {} },
    contents: [agent('writer', { title: 'W', description: 'W.', role: 'W.', instructions: 'W.', model: 'main', mode: 'read', tools: [], skills: [one], output: { a: 'text' }, budget: { money: { amount: '0.10', currency: 'EUR' } }, maxModelCalls: 1 })],
  }))
const filesOf = (one: SkillEntry): Record<string, Uint8Array> => {
  const built = packageWith(one)
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  return Object.fromEntries([...built.files].filter(([path]) => path.startsWith('skills/')))
}
/** The message, or the first problem of the package. */
const wrong = (make: () => SkillEntry): string => {
  try {
    const built = packageWith(make())
    return built.ok ? '' : `${built.problems[0]!.file}: ${built.problems[0]!.message}`
  } catch (error) {
    return (error as Error).message
  }
}

test('the folder of a skill is the same in TypeScript and in YAML', () => {
  const built = build(claims)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()]).toEqual(paths)
  for (const path of paths.filter((one) => /^skills\/[^/]+\/.+\//.test(one))) expect([path, built.files.get(path)]).toEqual([path, bytes(path)])
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, bytes(path)] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.skills['claim-letters']).toMatchObject({ license: 'Apache-2.0', metadata: { version: '3' }, 'allowed-tools': 'Read' })
  // a mistake in a file leads to the line that made the skill
  expect(built.sourceOf('skills/claim-letters/scripts/answer_by.py')?.file).toEndWith('claims.ts')
})

test('the files can stand in the code too, as texts and as bytes', () => {
  const { description, body, license, compatibility, metadata } = readPackage(new Map(paths.map((path) => [path, bytes(path)] as const))).package.model.skills['claim-letters']!
  const written = skill('claim-letters', { description, body, license, compatibility, metadata, allowedTools: 'Read', files: inCode() })
  expect(filesOf(written)).toEqual(filesOf(claimLetters))
  // the lines of a text end as everywhere, those of bytes stay
  const lines = filesOf(skill('s', { description: 'D.', body: 'B.\n', files: { 'a.md': 'one\r\ntwo', 'b.md': new TextEncoder().encode('one\r\ntwo') } }))
  expect(Object.entries(lines).slice(1).map(([path, content]) => [path, new TextDecoder().decode(content)])).toEqual([['skills/s/a.md', 'one\ntwo'], ['skills/s/b.md', 'one\r\ntwo']])
})

test('what cannot be a file of a skill is refused, in the words of the package', () => {
  const files = (one: unknown) => wrong(() => skill('s', { description: 'D.', body: 'B.', files: one as Record<string, string> }))
  expect(files(['a'])).toContain('"files" holds the files of the skill by their path')
  expect(files({ 'a.md': 5 })).toContain('The file "a.md" of a skill is a text, or the bytes')
  expect(files({ '../a.md': 'x' })).toContain('A path never leaves the folder of the skill')
  expect(files({ '/a.md': 'x' })).toContain('never with "/"')
  expect(files({ 'a//b.md': 'x' })).toContain('with one "/" between them')
  expect(files({ 'what?.md': 'x' })).toContain('a character that cannot stand in the name of a file')
  expect(files({ '.env': 'x' })).toContain('A name that begins with a dot')
  expect(files({ 'SKILL.md': 'x' })).toContain('The text of a skill is called "SKILL.md"')
  expect(files({ 'a.md': 'x', 'A.md': 'x' })).toContain('The files "a.md" and "A.md" of a skill are one file on Windows and macOS.')
  expect(files({ 'a.bin': new Uint8Array(1024 * 1024 + 1) })).toContain('A file has at most 1048576 bytes')
  expect(files(Object.fromEntries(Array.from({ length: 201 }, (_, nth) => [`${nth}.md`, 'x'])))).toContain('at most 200 files')
  expect(wrong(() => skill('s', { description: 'D.', body: 'B.', scripts: {} } as never))).toContain('"scripts"')
})

describe('a folder beside the code', () => {
  const inFolder = (files: Record<string, string>, use: (folder: string) => void) => {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-skill-'))
    try {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, path)), { recursive: true })
        writeFileSync(join(folder, path), text)
      }
      use(folder)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }

  test('comes in by its path or its address, with a head of others, and without what a system keeps there', () => {
    inFolder({ 'SKILL.md': '---\nname: Our Letters\ndescription: How we write.\nmodel: large\n---\nBe kind.\n', 'a/b.txt': 'x\r\n', '.DS_Store': 'x', 'a/__pycache__/b.pyc': 'x' }, (folder) => {
      for (const one of [folder, pathToFileURL(`${folder}/`)]) {
        const files = filesOf(skillFolder(one))
        expect(Object.keys(files)).toEqual(['skills/our-letters/SKILL.md', 'skills/our-letters/a/b.txt'])
        expect(new TextDecoder().decode(files['skills/our-letters/SKILL.md'])).not.toContain('model')
        expect(new TextDecoder().decode(files['skills/our-letters/a/b.txt'])).toBe('x\r\n')
      }
    })
  })

  test('a link in it stays out, so that nothing from elsewhere gets into a package', () => {
    inFolder({ 'SKILL.md': '---\nname: s\ndescription: D.\n---\nB.\n' }, (folder) => {
      symlinkSync(join(YAML, 'agent-package.yaml'), join(folder, 'other.yaml'))
      expect(Object.keys(filesOf(skillFolder(folder)))).toEqual(['skills/s/SKILL.md'])
    })
  })

  test('that is none is refused with the reason', () => {
    expect(wrong(() => skillFolder('/not/there'))).toBe('There is no folder "/not/there".')
    expect(wrong(() => skillFolder(5 as never))).toContain('takes the folder of the skill')
    inFolder({ 'README.md': 'x' }, (folder) => expect(wrong(() => skillFolder(folder))).toContain('is no skill: it has no SKILL.md'))
    inFolder({ 'inner/SKILL.md': '---\nname: s\ndescription: D.\n---\nB.\n' }, (folder) => expect(wrong(() => skillFolder(folder))).toContain('is no skill: it has no SKILL.md'))
    inFolder({ 'SKILL.md': '---\nname: s\n---\nB.\n' }, (folder) => expect(wrong(() => skillFolder(folder))).toContain('SKILL.md: "description"'))
  })
})
