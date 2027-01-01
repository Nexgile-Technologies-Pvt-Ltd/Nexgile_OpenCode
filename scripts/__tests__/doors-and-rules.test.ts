/**
 * LST-3 (#2403): the table of doors and rules (`infra/tests/doors-and-rules/table.ts`, docs/security/doors-and-rules.md) knows every way in and everything that a
 * company can forbid. Whoever adds a door, a right in a workspace, a kind of rule or a kind of setting hears here that it needs its fields.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { COWORK_RIGHTS, COWORK_THREAD_DOORS, RIGHT_IDS, RULE_DOORS, RULE_KINDS, SETTINGS_KIND_NAMES } from '@nexgile/platform-client'
import { DOCUMENT, documentOf } from '../../infra/tests/doors-and-rules/document.ts'
import { faultsOf, pageOf, together, type Tried } from '../../infra/tests/doors-and-rules/page.ts'
import { type Door, DOOR_IDS, DOORS, DOORS_TO_COME, FIELDS, NO_COLUMN, NO_ROW, type Rule, RULE_IDS, RULES, RULES_TO_COME } from '../../infra/tests/doors-and-rules/table.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const doors: readonly Door[] = Object.values(DOORS)
const rules: readonly Rule[] = Object.values(RULES)

/** What the code has, against what the table names: nothing is left out, and nothing is named that is not there. */
export function compare(there: readonly string[], named: readonly string[]): { without: string[]; gone: string[]; twice: string[] } {
  return { without: there.filter((one) => !named.includes(one)), gone: named.filter((one) => !there.includes(one)), twice: named.filter((one, i) => named.indexOf(one) !== i) }
}
const FITS = { without: [], gone: [], twice: [] }

/** Where platform-api names a door as the one that a thread begins through. */
function usesDoor(name: string): string[] {
  const root = join(ROOT, 'apps/platform-api/src')
  const isOf = new RegExp(`\\b(?:door|DOOR)\\b[^\\n]*'${name}'`)
  return (readdirSync(root, { recursive: true }) as string[]).filter((path) => path.endsWith('.ts') && !path.includes('__tests__') && isOf.test(readFileSync(join(root, path), 'utf8')))
}

describe('the doors', () => {
  const sections = [...read('docs/security/doors-of-cowork.md').matchAll(/^### (.+)$/gm)].map((m) => m[1]!)

  test('each section of the list of doors is a column, or says why it is none', () => {
    const columns = [...new Set(doors.flatMap((door) => door.sections))]
    expect(compare(sections, [...columns, ...Object.keys(NO_COLUMN)])).toEqual(FITS)
    for (const [section, why] of Object.entries(NO_COLUMN)) expect([section, why.length > 20]).toEqual([section, true])
  })

  test('each door through which a thread begins, and each door that can have a set of rules, is a column', () => {
    const toCome = DOORS_TO_COME.flatMap((door) => door.names)
    const names = [...COWORK_THREAD_DOORS, ...RULE_DOORS.filter((name) => !(COWORK_THREAD_DOORS as readonly string[]).includes(name))].filter((name) => !toCome.includes(name))
    expect(compare(names, doors.flatMap((door) => door.names ?? []))).toEqual(FITS)
  })

  test('a door that was still to come is not there yet: when it is, it gets its column', () => {
    for (const { title, names, section } of DOORS_TO_COME) {
      expect([title, names.flatMap(usesDoor)]).toEqual([title, []])
      expect([title, sections.filter((one) => section.test(one))]).toEqual([title, []])
    }
    // the way to look finds the doors of today
    for (const name of ['mcp', 'comment', 'security', 'ticket']) expect([name, usesDoor(name).length > 0]).toEqual([name, true])
  })

  test('each column names a right that there is', () => {
    expect(doors.filter(({ right }) => !(RIGHT_IDS as readonly string[]).includes(right))).toEqual([])
  })
})

describe('the rules', () => {
  test('each right in a workspace is in a row', () => {
    expect(compare(COWORK_RIGHTS, rules.flatMap((rule) => rule.rights ?? []))).toEqual(FITS)
  })
  test('each kind of rule of a set is in a row', () => {
    expect(compare(RULE_KINDS, rules.flatMap((rule) => rule.kinds ?? []))).toEqual(FITS)
  })
  test('each kind of setting is in a row, or says why nobody is kept from work by it', () => {
    const inRows = [...new Set(rules.flatMap((rule) => rule.set))]
    expect(compare(SETTINGS_KIND_NAMES, [...inRows, ...NO_ROW.flatMap(({ kinds }) => kinds)])).toEqual(FITS)
  })
  test('a rule that was still to come is not there yet: when it is, it gets its row', () => {
    for (const { title, set } of RULES_TO_COME) expect([title, set.filter((kind) => (SETTINGS_KIND_NAMES as readonly string[]).includes(kind))]).toEqual([title, []])
  })
})

describe('the fields', () => {
  test('every rule has a field at every door, with what the door says or why nothing can be tried', () => {
    for (const rule of RULE_IDS) {
      expect([rule, compare(DOOR_IDS, Object.keys(FIELDS[rule]))]).toEqual([rule, FITS])
      for (const door of DOOR_IDS) {
        const field = FIELDS[rule][door]
        const words = 'says' in field ? field.says : field.cannot
        expect([rule, door, words.trim().length >= ('says' in field ? 5 : 20), words.includes('?')]).toEqual([rule, door, true, false])
      }
    }
    expect(compare(RULE_IDS, Object.keys(FIELDS))).toEqual(FITS)
  })
  test('a door or a rule that nobody names is found', () => {
    expect(compare(['api', 'ssh'], ['api'])).toEqual({ without: ['ssh'], gone: [], twice: [] })
    expect(compare(['api'], ['api', 'fax', 'api'])).toEqual({ without: [], gone: ['fax'], twice: ['api'] })
  })
})

describe('the page of the long walk', () => {
  const tried = (more: Partial<Tried> = {}): Tried => ({ phase: 'forbidden', rule: 'merge', door: 'page', who: 'Max', isForbidden: true, through: false, isMeanwhile: false, ...more })
  const pageWith = (list: Tried[], read: Array<{ who: string; row: string }> = []) =>
    pageOf({ tried: list, phases: [{ name: 'forbidden', seconds: 9 }], read, at: new Date('2099-01-02T03:04:05Z') })

  test('what comes through although it is forbidden is a fault, and so is what is refused although nothing forbids it; while a rule changes only the first', () => {
    const through = tried({ through: true })
    const refused = tried({ isForbidden: false })
    const all = [tried(), through, refused, tried({ isForbidden: false, through: true }), tried({ isForbidden: false, isMeanwhile: true })]
    expect(faultsOf(all)).toEqual({ through: [through], refused: [refused] })
  })

  test('says of each field whether the door held, and names each fault', () => {
    const good = pageWith([tried(), tried({ isForbidden: false, through: true })])
    expect(good).toContain('1 forbidden tries, each refused; 1 allowed ones')
    expect(good).not.toContain('What is wrong')
    expect(good).not.toContain('mark bad')
    const bad = pageWith([tried({ through: true }), tried({ door: 'terminal', isForbidden: false, as: 'in the workspace of Olivia' })])
    expect(bad).toContain('1 of 1 tries came through')
    expect(bad).toContain('1 allowed tries were refused')
    for (const words of ['What is wrong', 'Max, in the workspace of Olivia', 'came through', 'was refused by mistake']) expect(bad).toContain(words)
  })

  test('puts runs with different rules together', () => {
    const run = (rule: Tried['rule'], name: string) => ({ tried: [tried({ rule, phase: name })], phases: [{ name, seconds: 5 }], read: [{ who: 'Max', row: rule }] })
    expect(together([run('merge', 'one'), run('budget', 'one'), run('budget', 'two')])).toMatchObject({
      tried: [{ rule: 'merge' }, { rule: 'budget' }, { rule: 'budget' }], phases: [{ name: 'one', seconds: 10 }, { name: 'two', seconds: 5 }], read: [{ row: 'merge' }, { row: 'budget' }, { row: 'budget' }],
    })
  })

  test('has a column for each door and a row for each rule, and counts who was refused what', () => {
    const page = pageWith([tried()], [{ who: 'Max <b>', row: 'merge' }, { who: 'Max <b>', row: 'merge' }])
    expect(page.match(/<th scope="col">/g)!.length).toBeGreaterThanOrEqual(DOOR_IDS.length)
    for (const id of RULE_IDS) expect(page).toContain(`<th scope="row">${RULES[id].title}</th>`)
    expect(page).toContain('Max &lt;b&gt;')
    expect(page).not.toContain('<b>')
    expect(pageWith([])).toContain('Nobody.')
  })
})

test('the walk of the night tries every rule, each in one of its parts', () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/cowork-walks.yml'), 'utf8')
  const parts = [...workflow.matchAll(/- walk: strict-company\n(?: {12}.*\n)*? {12}rules: (\S+)/g)].map(([, rules]) => rules!.split(','))
  expect(parts.length).toBeGreaterThan(1)
  expect(parts.flat().toSorted()).toEqual([...RULE_IDS].toSorted())
  expect(workflow).toContain('WALK_RULES: ${{ matrix.rules }}')
})

test('the document says what the table says: bun infra/tests/doors-and-rules/document.ts', () => {
  expect(existsSync(join(ROOT, DOCUMENT))).toBe(true)
  expect(read(DOCUMENT)).toBe(documentOf())
})
