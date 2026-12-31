/** What a judge that is a program makes of the files of a project (EVA-5). */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkPackage } from '@nexgile/agent-spec/check'
import { bytesOfWords, readPackage, wordsOf, type PackageFiles } from '@nexgile/agent-spec/files'
import { BEGINNINGS } from '@nexgile/agent-spec/judges'
import { aboutAgent, begin, beginningOf, emptyProgram, filesWith, firstLine, inLanguage, isProgram, kindOfValue, nameProblem, newName, numberOf, programIn, signOf, textNow, usesName, withText, withValue, type Program } from '../program-draft'

const BILLS = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/bills')
const bills = (): Map<string, Uint8Array> => new Map(readdirSync(BILLS, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name))
  .map((path) => [path.slice(BILLS.length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]))
const modelOf = (files: PackageFiles) => readPackage(files).package.model
const errorsOf = (files: PackageFiles) => checkPackage(files).findings.filter(({ severity }) => severity === 'error').map(({ file, message }) => `${file}: ${message}`)

describe('the six beginnings', () => {
  test('stand in a project without an error, in both languages, with the names of the answer in them', () => {
    const files = bills()
    const about = aboutAgent(modelOf(files), 'bill-reader')
    expect(textNow(begin('sums', 'python', about))).toContain('seen["output"]["lines"]')
    for (const id of BEGINNINGS) {
      for (const language of ['python', 'javascript'] as const) {
        const made = filesWith(files, `my-${id}`, begin(id, language, about), true)
        expect([id, language, made.changed.map(({ path }) => path), made.deleted]).toEqual([id, language, [`judges/my-${id}.yaml`, `scripts/my-${id}.${language === 'python' ? 'py' : 'js'}`], []])
        // the value of a system needs the name of a tool, which this agent does not have
        if (id !== 'system') expect(errorsOf(made.files)).toEqual([])
        const read = programIn(made.files, modelOf(made.files), `my-${id}`)!
        expect([textNow(read), read.draft.title, read.draft.code.values]).toEqual([textNow(begin(id, language, about)), begin(id, language, about).draft.title, begin(id, language, about).draft.code.values])
        expect(made.changed[0]!.content).toContain('for: every_test')
      }
    }
  })

  test('are one of the six until somebody writes in them, and again when they take it back', () => {
    const one = begin('sums', 'python', {})
    const typed = withText(one, `${textNow(one)}# mine\n`)
    expect([one, typed, withText(typed, textNow(one))].map((program) => beginningOf(program, {}))).toEqual(['sums', null, 'sums'])
  })
})

test('the other language: one of the six is there in both, and what somebody wrote stays where it is', () => {
  const one = begin('sums', 'python', {})
  expect(textNow(inLanguage(one, 'javascript', {}))).toContain('export function judge')
  const own: Program = { draft: one.draft, texts: { python: 'def judge(seen, tolerance):\n    return "right"\n' } }
  const other = inLanguage(own, 'javascript', {})
  expect([other.draft.code.language, textNow(other).includes('judge(seen, { tolerance })'), textNow(inLanguage(other, 'python', {}))]).toEqual(['javascript', true, own.texts.python!])
  // what everybody begins with runs
  const files = bills()
  for (const language of ['python', 'javascript'] as const) expect(errorsOf(filesWith(files, 'mine', inLanguage({ ...own, texts: {} }, language, {})).files)).toEqual([])
})

describe('the files of a judge that is there', () => {
  test('nothing changes when nobody changed anything, and comments of the file stay', () => {
    const files = bills()
    files.set('judges/sums.yaml', bytesOfWords(`# of the accountants\n${wordsOf(files.get('judges/sums.yaml')!)}`))
    const program = programIn(files, modelOf(files), 'sums')!
    expect(isProgram(program.draft)).toBe(true)
    expect(filesWith(files, 'sums', program)).toMatchObject({ changed: [], deleted: [] })
    const made = filesWith(files, 'sums', withValue(program, 'tolerance', '1.00'))
    expect(made.changed.map(({ path }) => path)).toEqual(['judges/sums.yaml'])
    expect(made.changed[0]!.content).toStartWith('# of the accountants\n')
    // which tests it judges, and which version of the library it is, is not decided on this page
    expect([made.changed[0]!.content.includes('1.00'), made.changed[0]!.content.includes('for: every_test')]).toEqual([true, true])
  })

  test('another language takes the old program away, unless something else uses it', () => {
    const files = bills()
    const program = inLanguage(programIn(files, modelOf(files), 'sums')!, 'javascript', {})
    const made = filesWith(files, 'sums', program)
    expect([made.changed.map(({ path }) => path), made.deleted]).toEqual([['judges/sums.yaml', 'scripts/sums.js'], ['scripts/sums.py']])
    expect(errorsOf(made.files)).toEqual([])
    files.set('judges/twice.yaml', bytesOfWords(wordsOf(files.get('judges/sums.yaml')!).replace('id: sums', 'id: twice')))
    expect(filesWith(files, 'sums', program).deleted).toEqual([])
    // and a program that both have is not changed for both
    const mine = filesWith(files, 'sums', withText(programIn(files, modelOf(files), 'sums')!, 'def judge(seen, tolerance):\n    return "right"\n'))
    expect(mine.changed.map(({ path }) => path)).toEqual(['judges/sums.yaml', 'scripts/sums-2.py'])
  })

  test('a judge that is no program, or that nobody can read, has no such page', () => {
    const files = bills()
    files.set('judges/asked.yaml', bytesOfWords('id: asked\ntitle: Asked\nquestion: Is it?\nscale: yes_no\n'))
    files.set('judges/broken.yaml', bytesOfWords('id: [\n'))
    const model = modelOf(files)
    expect(['asked', 'broken', 'nobody', 'constructor'].map((name) => programIn(files, model, name))).toEqual([null, null, null, null])
  })
})

test('its own values: what somebody types becomes what the file can hold', () => {
  expect(['3', ' -12 ', '0.01', '1e3', '', '99999999999999999'].map(numberOf)).toEqual([3, -12, '0.01', '1e3', '', '99999999999999999'])
  expect([true, 3, '0.01', ['a']].map(kindOfValue)).toEqual(['yes_no', 'number', 'text', 'list'])
  expect([nameProblem('', []), nameProblem('tolerance', ['tolerance']), nameProblem('seen', []), nameProblem('my value', []), nameProblem('most', [])].map((one) => one?.split('.').at(-1) ?? null))
    .toEqual(['nameMissing', 'nameTaken', 'nameWrong', 'nameWrong', null])
  const files = bills()
  const listed = withValue(begin('words', 'python', {}), 'words', ['late', ' ', ' broken '])
  expect(filesWith(files, 'mine', listed).changed[0]!.content).toMatch(/late[\s\S]*broken/)
  expect(modelOf(filesWith(files, 'mine', listed).files).judges.mine!.code!.values).toEqual({ words: ['late', 'broken'] })
  expect(withValue(listed, 'words', undefined).draft.code.values).toEqual({})
})

test('a new one gets a name of its own', () => {
  expect(newName('Sums are right', new Set(['sums-are-right']))).toBe('sums-are-right-2')
  expect(newName('Суммы', new Set())).toBe('judge')
  expect(newName('x'.repeat(200), new Set()).length).toBeLessThanOrEqual(64)
})

describe('what the page says of a program', () => {
  test('a value that the program does not take is named, with the line that takes it', () => {
    const { draft, texts } = begin('sums', 'python', {})
    expect(usesName(texts.python!, 'tolerance')).toBe(true)
    expect(usesName(texts.python!, 'toler')).toBe(false)
    expect(usesName('def judge(seen, **values):\n    pass\n', 'anything')).toBe(true)
    expect(firstLine('python', Object.keys(draft.code.values!))).toBe('def judge(seen, tolerance):')
    expect(firstLine('javascript', ['tolerance', 'words'])).toBe('export function judge(seen, { tolerance, words }) {')
    expect(firstLine('javascript', [])).toBe('export function judge(seen) {')
    // the least that runs begins with that line
    for (const language of ['python', 'javascript'] as const) expect(emptyProgram(language, ['a']).startsWith(firstLine(language, ['a']))).toBe(true)
  })

  test('another text, another value or another scale is another program than the one that was tried, and another title is not', () => {
    const one = begin('sums', 'python', {})
    const sign = signOf(one)
    expect(signOf({ ...one, draft: { ...one.draft, title: 'Another', description: 'Another' } })).toBe(sign)
    const others = [withText(one, `${one.texts.python!}\n`), withValue(one, 'tolerance', '0.02'), { ...one, draft: { ...one.draft, scale: 'percent' as const } }, inLanguage(one, 'javascript', {})].map(signOf)
    expect(new Set([sign, ...others]).size).toBe(5)
  })
})
