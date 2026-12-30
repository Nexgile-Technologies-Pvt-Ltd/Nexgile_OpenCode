import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { readySkillModules, SKILLS_FOLDER, versionsNow } from '../../../../scripts/ready-skills.ts'
import { privatePlaces } from '../../../app-store/index.ts'
import { checkPackage } from '../../../check/index.ts'
import { bytesOfWords } from '../../../files/bytes.ts'
import { splitMarkdown } from '../../../files/read.ts'
import { readPackage } from '../../../files/index.ts'
import { licenceOf, lookAtSkill } from '../../index.ts'
import { contentOfReadySkill, findReadySkills, isNewerVersion, isReadySkillId, projectOfSkill, READY_SKILL_AREAS, readyCopyOf, READY_SKILL_IDS, READY_SKILL_LANGUAGES, READY_SKILLS, readySkill } from '../index.ts'

const FILES = join(import.meta.dir, '../files')
/** What an agent reads: a longer one belongs into files beside it. The plan allows 2,500 words. */
const MOST_WORDS = 1_000
const folder = (files: Readonly<Record<string, string>>) => new Map(Object.entries(files).map(([path, content]) => [path, bytesOfWords(content)]))
const headOf = (text: string) => parse(splitMarkdown(text)!.head) as Record<string, unknown>
/** What both languages have in common. */
const structure = (text: string) => ({ headings: (text.match(/^#+ /gm) ?? []).join(''), rows: (text.match(/^\|/gm) ?? []).length })

test('the modules are those that the folder makes', () => {
  const made = readySkillModules()
  expect([...made].filter(([name, text]) => !existsSync(join(FILES, name)) || readFileSync(join(FILES, name), 'utf8') !== text).map(([name]) => name)).toEqual([])
  expect(readdirSync(FILES).sort()).toEqual([...made.keys()].sort())
  expect(readdirSync(SKILLS_FOLDER).sort()).toEqual([...READY_SKILL_IDS, 'versions.json'].sort())
  // a version that people have copies of never changes
  expect(`${JSON.stringify(versionsNow(), null, 2)}\n`).toBe(readFileSync(join(SKILLS_FOLDER, 'versions.json'), 'utf8'))
})

test('there are 25, each area has some, and no two say the same', () => {
  expect(READY_SKILLS.map(({ id }) => id)).toEqual([...READY_SKILL_IDS])
  expect(READY_SKILLS).toHaveLength(25)
  expect(READY_SKILL_AREAS.filter((area) => READY_SKILLS.filter(({ areas }) => areas.includes(area)).length < 3)).toEqual([])
  for (const language of READY_SKILL_LANGUAGES) for (const what of ['title', 'line', 'when'] as const) expect(new Set(READY_SKILLS.map(({ words }) => words[language][what])).size).toBe(25)
})

describe.each([...READY_SKILLS])('$id', (skill) => {
  test('nothing in it is hidden, looks like an order or is a program without a name for it', async () => {
    const { files } = await contentOfReadySkill(skill.id)
    for (const language of READY_SKILL_LANGUAGES) {
      const { notices, files: looks } = await lookAtSkill(folder(files[language]))
      expect(notices).toEqual([])
      expect(looks.filter(({ path, kind, runsIn }) => path.startsWith('scripts/') !== (kind === 'program' && runsIn === 'python')).map(({ path }) => path)).toEqual([])
      expect(licenceOf({ head: String(headOf(files[language]['SKILL.md']!).license), own: [], above: [] })).toEqual({ kind: 'free', name: 'Apache-2.0', file: null })
    }
  })

  test('both languages hold the same: files, headings, rows of tables and programs', async () => {
    const { files: { en, de } } = await contentOfReadySkill(skill.id)
    expect(Object.keys(de)).toEqual(Object.keys(en))
    expect(Object.keys(en).filter((path) => path.startsWith('scripts/'))).toEqual([...skill.programs])
    for (const [path, text] of Object.entries(en)) {
      if (path.startsWith('scripts/')) expect(de[path]).toBe(text)
      else {
        expect(de[path]).not.toBe(text)
        if (path.endsWith('.md')) expect({ path, ...structure(de[path]!) }).toEqual({ path, ...structure(text) })
      }
      expect({ path, words: text.split(/\s+/).length <= MOST_WORDS, tidy: text === text.trimEnd() + '\n' }).toEqual({ path, words: true, tidy: true })
    }
  })

  test('its text names each file beside it and none that is not there', async () => {
    const { files } = await contentOfReadySkill(skill.id)
    for (const language of READY_SKILL_LANGUAGES) {
      const { 'SKILL.md': text, ...beside } = files[language]
      const named = [...new Set(text!.match(/(?:scripts|references|assets|examples)\/[\w./-]+\.\w+/g) ?? [])].sort()
      expect(named).toEqual(Object.keys(beside).sort())
    }
  })

  test('its head says which skill and which version a copy is of, and all versions before are there', async () => {
    const { files, before } = await contentOfReadySkill(skill.id)
    expect(skill.changes.map(({ version }) => version)).toEqual([skill.version, ...Object.keys(before)])
    expect(skill.changes.slice(1).every(({ version }, at) => isNewerVersion(skill.changes[at]!.version, version))).toBeTrue()
    for (const [version, of] of [[skill.version, files], ...Object.entries(before)] as const) {
      for (const language of READY_SKILL_LANGUAGES) {
        expect(of[language]['SKILL.md']).toStartWith(`---\nname: ${skill.id}\ndescription: `)
        expect(of[language]['SKILL.md']).toContain(`license: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: ${skill.id} ${version} ${language}\n---\n`)
        expect(readyCopyOf(of[language]['SKILL.md']!)).toEqual({ id: skill.id, version, language })
      }
    }
  })

  test('it says in which language to answer, for people who write in neither of the two', async () => {
    const { files } = await contentOfReadySkill(skill.id)
    expect([files.en['SKILL.md'], files.de['SKILL.md']]).toEqual([expect.stringMatching(/^\*\*Language:\*\* write /m), expect.stringMatching(/^\*\*Sprache:\*\* Schreib /m)])
  })

  test('it has ten different cases, most of them with something to judge, and their files are named as people name files', async () => {
    const { cases } = await contentOfReadySkill(skill.id)
    expect([cases.length, skill.cases, new Set(cases.map(({ id }) => id)).size, new Set(cases.map(({ title }) => title)).size]).toEqual([10, 10, 10, 10])
    expect(cases.filter(({ has, judge }) => !has && !judge).map(({ id }) => id)).toEqual([])
    expect(new Set(cases.map((one) => one.in)).size).toBeGreaterThan(1)
    // a word that the case itself forbids would never be an answer
    expect(cases.filter(({ has = [], has_not = [] }) => has.some((word) => has_not.includes(word))).map(({ id }) => id)).toEqual([])
  })

  test('the project to try it passes the check in both languages, with the skill and without it', async () => {
    const { files, cases } = await contentOfReadySkill(skill.id)
    for (const language of READY_SKILL_LANGUAGES) {
      for (const hasSkill of [true, false]) {
        const { ok, findings } = checkPackage(projectOfSkill({ skill, language, files: files[language], cases, name: `try-${skill.id}`, hasSkill }), { cedar })
        expect({ language, hasSkill, ok, findings }).toEqual({ language, hasSkill, ok: true, findings: [] })
      }
    }
  })

  test('nothing in it is a secret, an address or a person', async () => {
    const { files, cases } = await contentOfReadySkill(skill.id)
    for (const language of READY_SKILL_LANGUAGES) expect(privatePlaces(projectOfSkill({ skill, language, files: files[language], cases, name: `try-${skill.id}` }), [])).toEqual({ places: [], rest: 0 })
  })

  test('what it is measured by belongs to this version', () => {
    if (!skill.measured) return
    expect(skill.measured).toMatchObject({ version: skill.version, cases: 10 })
    // a skill that does not make its ten cases better does not ship (at least 15 points of 100)
    expect((skill.measured.with - skill.measured.without) / (skill.measured.cases * skill.measured.runs)).toBeGreaterThanOrEqual(0.15)
  })
})

test('with and without the skill, only the skill is different', async () => {
  const skill = readySkill('reading-invoices')
  const { files, cases } = await contentOfReadySkill(skill.id)
  const [withIt, without] = [true, false].map((hasSkill) => projectOfSkill({ skill, language: 'en', files: files.en, cases, name: 'try', hasSkill })) as [Map<string, Uint8Array>, Map<string, Uint8Array>]
  expect([...withIt.keys()].filter((path) => !without.has(path))).toEqual(Object.keys(files.en).map((path) => `skills/reading-invoices/${path}`))
  const text = (value?: Uint8Array) => new TextDecoder().decode(value)
  expect([...without].filter(([path, bytes]) => text(withIt.get(path)) !== text(bytes)).map(([path]) => path)).toEqual(['agents/helper.yaml'])
  expect(text(withIt.get('agents/helper.yaml')).replace('skills:\n  - reading-invoices\n', '')).toBe(text(without.get('agents/helper.yaml')))
  const read = readPackage(withIt)
  expect(read.ok && read.package.model.agents.helper).toMatchObject({ skills: ['reading-invoices'] })
})

describe('looking for one', () => {
  const first = (search: string) => findReadySkills(search).list.map(({ id }) => id)[0]
  test.each([
    ['minutes', 'meeting-minutes'], ['Protokoll', 'meeting-minutes'], ['rechnung', 'reading-invoices'], ['invoice', 'reading-invoices'], ['Excel', 'excel-files'], ['übersetzen', 'translation'], ['ubersetzen', 'translation'],
    ['beschwerde', 'complaints'], ['sql', 'questions-to-a-database'], ['Vertrag', 'reading-contracts'], ['powerpoint', 'powerpoint-files'], ['duplicates', 'checking-data'], ['travel', 'travel-costs'], ['Stellenanzeige', 'job-advertisements'],
  ])('%s', (search, id) => { expect(first(search)).toBe(id as never) })
  test('nothing typed gives all in their order, and nonsense gives none', () => {
    expect(findReadySkills('').list.map(({ id }) => id)).toEqual([...READY_SKILL_IDS])
    expect(findReadySkills('qqqxyz').list).toEqual([])
  })
})

test('versions are compared as numbers', () => {
  expect([isNewerVersion('1.10', '1.9'), isNewerVersion('1.9', '1.10'), isNewerVersion('2.0', '1.99'), isNewerVersion('1.0', '1.0'), isNewerVersion('1.1', '1'), isNewerVersion('1', '1.0')]).toEqual([true, false, true, false, true, false])
  expect([isReadySkillId('translation'), isReadySkillId('constructor'), isReadySkillId('')]).toEqual([true, false, false])
})

test('the head of a copy is read as people write it, and all else is no copy', () => {
  const head = (line: string) => `---\nname: ours\ndescription: Ours.\nmetadata:\n  ${line}\n---\n\nText.\n`
  expect(readyCopyOf(head('"nexgile-skill": "translation 1.10 de"'))).toEqual({ id: 'translation', version: '1.10', language: 'de' })
  for (const line of ['nexgile-skill: translation', 'nexgile-skill: translation 1.0 fr', 'nexgile-skill: 1.0', 'nexgile-skill: [translation 1.0 en]', 'other: translation 1.0 en', 'nexgile-skill: ../x 1.0 en', 'nexgile-skill: "']) expect(readyCopyOf(head(line))).toBeNull()
  expect(readyCopyOf('nexgile-skill: translation 1.0 en')).toBeNull()
  expect(readyCopyOf('---\nname: ours\ndescription: Ours.\n---\n\nnexgile-skill: translation 1.0 en\n')).toBeNull()
})
