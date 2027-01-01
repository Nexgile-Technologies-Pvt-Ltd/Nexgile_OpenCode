/** CTL-9: the table of what lies under the customer's key says something of every kind of data that the inventory knows, and claims nothing that is not so. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '@nexgile/shared/i18n/locales/en.json'
import { OBJECT_CLASS_NAMES } from '../../storage/classes.ts'
import { KINDS, NOT_SEALED, OF_THE_PLATFORM, SEALED_CLASSES } from '../kinds.ts'

const INVENTORY = readFileSync(join(import.meta.dir, '../../../../../../docs/privacy/data-inventory.md'), 'utf8')
const CATEGORIES = /\b(personal|customer[- ]content|credential|operational)\b/g
const DATABASE = 'PostgreSQL'

/** What the inventory has and the table on the page says nothing of: places, categories of the database, and rows that are of no category at all. */
function unsaid(inventory: string): string[] {
  const places = inventory.split(/^## /m).slice(1).map((text) => ({ name: text.slice(0, text.indexOf('\n')).replace(/ \(.*$/, ''), text }))
  const said = new Set<string>(['How to read the tables', DATABASE, ...OF_THE_PLATFORM, ...KINDS.flatMap(({ holds }) => holds.sections ?? [])])
  const categories = new Set<string>(KINDS.flatMap(({ holds }) => holds.database ?? []))
  const rows = places.find(({ name }) => name === DATABASE)!.text.split('\n').filter((line) => line.startsWith('| `'))
  return [
    ...places.map(({ name }) => name).filter((name) => !said.has(name)),
    ...rows.flatMap((row) => {
      const [, table, columns, , category] = row.split(/(?<!\\)\|/).map((cell) => cell.trim())
      const of = [...category!.matchAll(CATEGORIES)].map(([, one]) => one!.replace(' ', '-'))
      return of.length === 0 || of.some((one) => !categories.has(one)) ? [`${table} ${columns}: ${category}`] : []
    }),
  ]
}

describe('the table of kinds', () => {
  test('says something of every place and every category that the inventory of data knows', () => {
    expect(INVENTORY.split('\n').filter((line) => line.startsWith('| `')).length).toBeGreaterThan(1_000)
    expect(unsaid(INVENTORY)).toEqual([])
  })

  test('a new place for data and a new kind of it in the database are seen', () => {
    expect(unsaid(`${INVENTORY}\n## Search index of a new kind (XYZ-1)\n\nwords\n`)).toEqual(['Search index of a new kind'])
    const row = '| `new_things` | `id`, `voice` | What somebody said | sound | contract | until deleted | org | no |'
    expect(unsaid(INVENTORY.replace('<!-- postgres:start -->', `<!-- postgres:start -->\n${row}`))).toEqual(['`new_things` `id`, `voice`: sound'])
  })

  test('names nothing twice, and nothing that is not in the inventory', () => {
    const named = KINDS.flatMap(({ holds }) => [...(holds.sections ?? []), ...(holds.database ? [holds.database] : [])])
    expect(new Set(named).size).toBe(named.length)
    for (const section of [...KINDS.flatMap(({ holds }) => holds.sections ?? []), ...OF_THE_PLATFORM]) expect([section, INVENTORY.includes(`\n## ${section}`)]).toEqual([section, true])
  })

  test('what is not under the key has a reason, in words on the page', () => {
    const texts = en as Record<string, string>
    for (const { kind, isUnder, why } of KINDS) {
      expect([kind, why === null]).toEqual([kind, isUnder])
      const keys = Object.keys(texts).filter((key) => key.startsWith('web.settings.ownKey.') && key.split('.').at(-1)!.toLowerCase().includes(kind))
      expect([kind, keys.length > 0]).toEqual([kind, true])
    }
  })

  test('every kind of file is under it, but the one that is no organisation\'s', () => {
    expect([...SEALED_CLASSES, ...NOT_SEALED].sort()).toEqual([...OBJECT_CLASS_NAMES].sort())
    expect([...NOT_SEALED]).toEqual(['personal_export'])
  })
})
