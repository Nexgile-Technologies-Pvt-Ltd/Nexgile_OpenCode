import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parse } from 'yaml'
import type { z } from 'zod'
import { filesOf } from '../../../scripts/check-folder.ts'
import { readPage, writtenPage } from '../../../scripts/format-page.ts'
import { jsonSchemaFiles } from '../../../scripts/json-schema.ts'
import { readPackage } from '../../files/index.ts'
import { parseExpression } from '../../expr/index.ts'
import { ActionInputSchema, ApprovalSchema, DataSchemaSchema, LimitSchema, PACKAGE_PARTS, RuleSchema, StepsSchema, TestDocumentsSchema, TestFileSchema, partOfPath, readPart } from '../index.ts'
import { fixture, fixtureNames } from './fixtures.ts'
import { valid } from './helpers.ts'

const page = readPage()
const blocks = [...page.matchAll(/(?:<!-- example: ([^ ]+) -->\n\n)?```(\w*)\n([\s\S]*?)\n```/g)].map(([, example, language, text]) => ({ example, language, text: text! }))
const yaml = blocks.filter(({ language }) => language === 'yaml')
const rule = { id: 'r', title: 'R', input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' } } }, output: { type: 'object', properties: { allowed: { type: 'boolean' } } }, state: 'draft', source: { kind: 'person', ref: 'Mia' }, owner: 'role:a', valid: { from: '2027-01-01', until: null } }

/** Every expression in a value, by the fields that hold one. */
function* expressionsIn(value: unknown, field = ''): Generator<string> {
  if (typeof value === 'string') {
    if (['expect', 'expr', 'is_error', 'allowed'].includes(field) || (field === 'when' && value !== 'always' && value !== 'never') || (field === 'until' && value.includes('=='))) yield value
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) yield* expressionsIn(item, Array.isArray(value) ? field : key)
  }
}

/** What a block without a file shows is said by its first line. */
const kinds: Record<string, { schema: z.ZodType; whole?: (value: unknown) => unknown }> = {
  'a shape': { schema: DataSchemaSchema },
  'the input of an action': { schema: ActionInputSchema },
  'a limit': { schema: LimitSchema },
  'an approval': { schema: ApprovalSchema },
  steps: { schema: StepsSchema },
  'the documents of a test': { schema: TestDocumentsSchema, whole: (test) => (test as { start: { handbook: unknown } }).start.handbook },
  'a file in a test': { schema: TestFileSchema, whole: (test) => (test as { answers: [{ value: { letter: unknown } }] }).answers[0].value.letter },
  'expressions of a rule': { schema: RuleSchema, whole: (expressions) => ({ ...rule, expressions }) },
}

describe('docs/agents/package-format.md', () => {
  test('its examples and its lists of fields are those of the code', () => {
    expect(writtenPage(page) === page, 'run: cd packages/agent-spec && bun run docs').toBeTrue()
  })

  test('each YAML block is right', () => {
    expect(yaml.length).toBeGreaterThan(18)
    for (const { example, text } of yaml) {
      const value: unknown = parse(text)
      if (example) {
        const path = example.split('/').slice(1).join('/')
        const { part, id } = partOfPath(path)!
        const result = readPart(PACKAGE_PARTS[part].schema, value)
        expect(result.ok ? [] : result.problems, example).toEqual([])
        if (id) expect((value as { id: string }).id).toBe(id)
        continue
      }
      const kind = /^# (.*)/.exec(text)?.[1] ?? ''
      if (kind.startsWith('yaml-language-server: $schema=')) {
        expect([...jsonSchemaFiles().keys()]).toContain(kind.split('/').at(-1)!)
        continue
      }
      expect(Object.keys(kinds), `The first line of this block has to say what it shows:\n${text}`).toContain(kind)
      const { schema, whole } = kinds[kind]!
      valid(schema, whole ? whole(value) : value)
    }
  })

  test('each expression in a block, in the text and in the example packages can be read', () => {
    const words = [...page.matchAll(/`([^`\n]+)`/g)].map(([, text]) => text!).filter((text) => /\$\{.* (?:[<>]=?|==|and|or) /.test(text) && !text.startsWith('{') && !text.startsWith('question:'))
    const all = [...words, ...yaml.flatMap(({ text }) => [...expressionsIn(parse(text))]), ...fixtureNames.flatMap((name) => [...expressionsIn(fixture(name))])]
    expect(all.length).toBeGreaterThan(20)
    for (const text of all) {
      const result = parseExpression(text)
      expect(result.ok ? '' : result.problem.message, text).toBe('')
    }
  })

  test('the three files of "Your first package" make a valid package, and nothing else is needed', () => {
    const first = page.slice(page.indexOf('## Your first package'), page.indexOf('## The files'))
    const files = [...first.matchAll(/\*\*`([^`]+)`\*\*[\s\S]*?```yaml\n([\s\S]*?)\n```/g)].map(([, path, text]) => [path!, text!] as const)
    expect(files.map(([path]) => path)).toEqual(['agent-package.yaml', 'models.yaml', 'agents/reader.yaml'])
    const folder = mkdtempSync(join(tmpdir(), 'first-package-'))
    try {
      for (const [path, text] of files) {
        mkdirSync(dirname(join(folder, path)), { recursive: true })
        writeFileSync(join(folder, path), text)
      }
      expect(readPackage(filesOf(folder)).problems).toEqual([])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('it names each kind of file, and says something about each field', () => {
    for (const [part, { before, after }] of Object.entries(PACKAGE_PARTS)) expect(page).toMatch(new RegExp(`\\| \`${before.replaceAll('.', '\\.')}${after === undefined ? '' : `<\\w+>${part === 'skillFiles' ? '/…' : part === 'templates' ? '\\.docx' : after.replaceAll('.', '\\.')}`}\` \\|`))
    const rows = page.split('\n').filter((line) => /^\| `[^`]+` \| (yes)? \|/.test(line))
    expect(rows.length).toBeGreaterThan(200)
    expect(rows.filter((line) => /\|\s*\|$/.test(line))).toEqual([])
  })

  test('each link leads to a heading of the page or of another one, or to a file', () => {
    const anchorsOf = (text: string) => [...text.matchAll(/^#+ (.*)$/gm)].map(([, heading]) => heading!.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replaceAll(' ', '-'))
    for (const [, target] of page.matchAll(/\]\(([^)]+)\)/g)) {
      // the example of a note names a person
      if (target!.startsWith('https://') || target!.startsWith('user:')) continue
      const [file, anchor] = target!.split('#') as [string, string?]
      const path = resolve(import.meta.dir, '../../../../../docs/agents', file)
      if (file !== '') expect(existsSync(path), target).toBeTrue()
      if (anchor !== undefined) expect(anchorsOf(file === '' ? page : readFileSync(path, 'utf8')), target).toContain(anchor)
    }
  })
})
