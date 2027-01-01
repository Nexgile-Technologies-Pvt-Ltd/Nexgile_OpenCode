/**
 * A new kind of step, a new kind of connection and a new field reach every place that has to know them (BAS-1; docs/agents/new-parts.md).
 * The places stand in scripts/agent-new-parts.ts. Whoever adds a kind and forgets one of them finds its name here.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CONNECTION_KINDS } from '../../packages/agent-spec/src/schema/files.ts'
import { STEP_KINDS } from '../../packages/agent-spec/src/schema/step-kinds.ts'
import { CONNECTION_PLACES, FIELD_PLACES, fieldNames, forgotten, IN_KITS, NEW_PARTS_PAGE, type Place, recipeText, STEP_PLACES, textOf, withRecipes } from '../agent-new-parts.ts'

const ROOT = resolve(import.meta.dir, '../..')
const texts = new Map<string, string>()
const read = (file: string): string => texts.get(file) ?? texts.set(file, textOf(file)).get(file)!
const HOW = 'Write it there, or add the kind to "nothing" of that place in scripts/agent-new-parts.ts when there is nothing to do.'

/** One sentence for each place that says nothing about a kind of the format. */
const problems = (places: readonly Place[], names: readonly string[], of = read): string[] => names.flatMap((name) => forgotten(places, name, of).map(({ file, what }) => `"${name}" is missing in ${file}: ${what} ${HOW}`))

describe.each([
  ['step', STEP_PLACES, STEP_KINDS as readonly string[], ['mark', 'think', 'search', 'box', 'converse', 'say_it']],
  ['connection', CONNECTION_PLACES, CONNECTION_KINDS as readonly string[], ['warehouse_x', 'soapy', 'postbox', 'chatroom']],
] as const)('every place that has to know a kind of %s', (_, places, kinds, madeUp) => {
  test('knows each one of the format, or says why it has nothing to do with it', () => {
    expect(problems(places, kinds)).toEqual([])
  })

  test('is named when a kind is added and nothing else is written', () => {
    for (const name of madeUp) {
      expect(forgotten(places, name, read).map(({ file }) => file)).toEqual(places.map(({ file }) => file))
      const said = problems(places, [...kinds, name])
      expect(said).toHaveLength(places.length)
      for (const [index, { file }] of places.entries()) expect(said[index]).toStartWith(`"${name}" is missing in ${file}: `)
    }
    // the first one that reads all of them
  }, 20_000)

  test('is named again when a kind that it knows is taken out of it', () => {
    for (const place of places) {
      for (const kind of kinds.filter((one) => place.knows(read(place.file), one))) {
        // `write-file` is `writeFile` in TypeScript and `write_file` in Python, and `protect` is `encrypt` in both. The last three are functions and a list of the format
        const spellings = [place.by?.[kind] ?? kind, IN_KITS[kind] ?? kind, kind.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), kind.replaceAll('-', '_'), 'agentOfStep', 'ownWorkflowOf', 'BY_MODEL'].join('|')
        const without = read(place.file).replaceAll(new RegExp(`(?<![A-Za-z])(?:${spellings})(?![a-z])`, 'g'), 'gone')
        expect([place.file, kind, forgotten([place], kind, () => without).length]).toEqual([place.file, kind, 1])
      }
    }
  }, 20_000)

  test('is there, and what has nothing to do is a kind of the format that the place does not know', () => {
    for (const { file, knows, nothing } of places) {
      expect([file, existsSync(join(ROOT, file))]).toEqual([file, true])
      for (const kind of nothing?.for ?? []) expect([file, kind, kinds.includes(kind), knows(read(file), kind)]).toEqual([file, kind, true, false])
      if (nothing) expect(new Set(nothing.for).size).toBe(nothing.for.length)
    }
    expect(new Set(places.map(({ file }) => file)).size).toBe(places.length)
  })
})

describe('every place that has to know a field', () => {
  const names = fieldNames()

  test('knows each field of the format', () => {
    expect(names.length).toBeGreaterThan(200)
    expect(names.flatMap((name) => forgotten(FIELD_PLACES, name, read).map(({ file, what }) => `the field "${name}" is missing in ${file}: ${what}`))).toEqual([])
    // it looks for each field in each place: 2.6 of the usual 5 seconds on a machine that does nothing else
  }, 20_000)

  test('is named when a field is added and nothing else is written', () => {
    for (const name of ['ring_twice', 'keep_for_days']) expect(forgotten(FIELD_PLACES, name, read)).toEqual([...FIELD_PLACES])
  })
})

describe('the page with the recipes', () => {
  const page = readFileSync(join(ROOT, NEW_PARTS_PAGE), 'utf8')

  test('has the lists of these tables: after a change run "bun scripts/agent-new-parts.ts --write"', () => {
    expect(withRecipes(page) === page).toBe(true)
    for (const name of ['step', 'connection', 'field'] as const) expect(page).toContain(recipeText(name))
  })

  test('is led to from the guide and from the page of the format, and leads to the decisions', () => {
    for (const from of ['docs/agents/README.md', 'docs/agents/package-format.md']) expect(readFileSync(join(ROOT, from), 'utf8')).toContain('(new-parts.md')
    expect(page).toContain('(../adr/0037-studio-without-gaps.md)')
  })

  test('has a line for each group of Studio, the settings of the Runtime have one for each switch of an area, and neither has another', async () => {
    const { AREA_FEATURES } = await import('../../apps/agent-runtime/src/features.ts')
    const { STUDIO_GAPS_GROUPS } = await import('../../packages/platform-client/src/schemas/flags.ts')
    const namesIn = (text: string, title: string) => [...text.split(`${title}\n`)[1]!.split('\n## ')[0]!.matchAll(/^\| `(\w+)` \|/gm)].map((match) => match[1]!)
    expect(namesIn(readFileSync(join(ROOT, 'docs/agents/runtime.md'), 'utf8'), '### New parts of an area').filter((name) => (AREA_FEATURES as readonly string[]).includes(name))).toEqual([...AREA_FEATURES])
    expect(namesIn(page, '## The switches of Studio')).toEqual([...STUDIO_GAPS_GROUPS])
  })
})
