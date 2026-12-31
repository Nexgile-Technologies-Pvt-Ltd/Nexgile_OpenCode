/**
 * Knowledge bases (#1964) in two places: the pages of the Console say who may do what, what a setting may be and what is missing in a file, and the Runtime decides it.
 * The rules of the Runtime are asked themselves, so both mean the same. The Console imports only types of the Runtime, so this test stands here.
 */
import { describe, expect, test } from 'bun:test'
import { isNotInText, NOT_IN_TEXT } from '../../apps/agent-console/src/files/holds.ts'
import { AGE_LIMITS, DAYS, PLACES, withoutDay } from '../../apps/agent-console/src/knowledge/age.ts'
import {
  changedIn, isBare, KINDS, mayBeToday, NEW_CONDITION, type Settings, type WrittenCondition, type WrittenSettings, writtenOf, wrongSettings,
} from '../../apps/agent-console/src/knowledge/searching.ts'
import { bodyOfKinds, exampleKinds, KIND_LIMITS, newKind, newLink, wrongKinds } from '../../apps/agent-console/src/knowledge/fact-kinds.ts'
import { LONGEST_ASKED } from '../../apps/agent-console/src/knowledge/facts.ts'
import { idOf } from '../../apps/agent-console/src/knowledge/settings.ts'
import { allowedIn } from '../../apps/agent-console/src/knowledge/words.ts'
import { LEFT_OUT, type NoteCode } from '../../packages/agent-runtime/src/documents/index.ts'
import { BASE_ID, type BaseRights, rightsOf } from '../../packages/agent-runtime/src/knowledge-bases/index.ts'
import { FACT_LIMITS, FactMapSchema, MAP_LIMITS } from '../../packages/agent-runtime/src/knowledge-facts/index.ts'
import { changedSettings, settingsProblem, USUAL_SETTINGS } from '../../packages/agent-runtime/src/search/index.ts'
import * as OF_PACKAGE from '../../packages/agent-spec/src/documents/index.ts'

const USUAL = USUAL_SETTINGS as Settings
const written = (more: Partial<WrittenSettings> = {}): WrittenSettings => ({ ...writtenOf(USUAL), ...more })
const condition = (more: Partial<WrittenCondition>): WrittenCondition => ({ ...NEW_CONDITION, field: 'country', values: 'DE', ...more })

test('the settings that a new base has stand on the page as they are, and are no change', () => {
  expect([wrongSettings(written()), changedIn(USUAL, written())]).toEqual([{}, {}])
})

test('the technical name that the page makes of a title is one that the Runtime takes', () => {
  for (const title of ['Rules for refunds!', 'Übersicht', `${'ab-'.repeat(21)}c`, 'Ünïcödé 😀 names']) expect(idOf(title)).toMatch(BASE_ID)
})

test('a document is "not read completely" on the page for the same reasons as in the Runtime', () => {
  expect([...NOT_IN_TEXT].toSorted() as string[]).toEqual([...LEFT_OUT].toSorted())
  const empty: NoteCode = 'files_empty'
  expect(isNotInText({ code: empty, count: 1 })).toBe(false)
})

describe('the page says no to the same as the Runtime', () => {
  /** What the page would send if it did not look. */
  const taken = (one: WrittenSettings): boolean => {
    const number = (text: string) => (text.trim() === '' ? Number.NaN : Number(text.trim().replace(',', '.')))
    const settings = {
      ...one, limit: number(one.limit), age: one.age.counts ? { days: number(one.age.days), floor: number(one.age.floor), day: one.age.day, field: one.age.day === 'field' ? one.age.field.trim() : null } : null, draftUsd: one.draft ? number(one.draftUsd) : 1, length: number(one.length), shared: number(one.shared),
      where: one.where.map(({ values, today, orEmpty, ...rest }) => ({ ...rest, today: today && mayBeToday(rest.is), orEmpty: orEmpty && !isBare(rest.is), values: isBare(rest.is) || (today && mayBeToday(rest.is)) ? [] : values.split(',').map((value) => value.trim()).filter(Boolean) })),
    }
    return changedSettings.safeParse(settings).success && settingsProblem(settings) === null
  }

  test('about numbers', () => {
    for (const limit of ['', '0', '1', '50', '51', '1000', '1.5', '-1', 'x']) expect({ limit, ok: wrongSettings(written({ limit })).limit === undefined }).toEqual({ limit, ok: taken(written({ limit })) })
    for (const draftUsd of ['', '0', '0.001', '0.01', '1,5', '1000', '1000.5', '-1', 'x']) expect({ draftUsd, ok: wrongSettings(written({ draft: true, draftUsd })).draftUsd === undefined }).toEqual({ draftUsd, ok: taken(written({ draft: true, draftUsd })) })
    for (const length of ['', '199', '200', '1600', '4000', '4001', '1600.5'])
      for (const shared of ['', '0', '100', '101', '800', '801', '1600', '-5', '0.5'])
        expect({ length, shared, ok: Object.keys(wrongSettings(written({ length, shared }))).length === 0 }).toEqual({ length, shared, ok: taken(written({ length, shared })) })
  })

  test('about how much newer documents count more, and the slider stands for the words of a package', () => {
    const age = (more: Partial<WrittenSettings['age']>) => written({ age: { counts: true, days: '400', floor: '0.3', day: 'changed', field: '', ...more } })
    for (const days of ['', '0', '1', '400', '36500', '36501', '1.5', '-1', 'x']) expect({ days, ok: wrongSettings(age({ days })).age === undefined }).toEqual({ days, ok: taken(age({ days })) })
    for (const floor of ['', '0', '0.04', '0.05', '0,3', '.5', '0.95', '0.96', '1', '-0.3', 'x']) expect({ floor, ok: wrongSettings(age({ floor })).age === undefined }).toEqual({ floor, ok: taken(age({ floor })) })
    for (const field of ['', ' ', 'valid from', '1st', 'a/b', 'x'.repeat(61)]) for (const day of DAYS) expect({ day, field, ok: wrongSettings(age({ day, field })).age === undefined }).toEqual({ day, field, ok: taken(age({ day, field })) })
    expect([AGE_LIMITS, DAYS, PLACES[0], PLACES[2]] as unknown[]).toEqual([OF_PACKAGE.AGE_LIMITS, OF_PACKAGE.AGE_DAYS, OF_PACKAGE.AGE_WORDS.a_little, OF_PACKAGE.AGE_WORDS.much])
    const fields = { documents: 1, changed: 0, made: 0, fields: [{ name: OF_PACKAGE.comparable('Gültig  AB'), documents: 1 }] }
    expect(withoutDay({ day: 'field', field: 'Gültig  AB' }, fields)).toBe(0)
  })

  test('about conditions, whichever way they compare', () => {
    for (const is of KINDS)
      for (const values of ['', 'DE', '12', '2027-01-31', '12, DE', ' , ', 'x'.repeat(201)])
        for (const [today, orEmpty] of [[false, false], [true, false], [false, true]] as const) {
          const one = written({ where: [condition({ is, values, today, orEmpty })] })
          expect({ is, values, today, orEmpty, ok: wrongSettings(one).where === undefined }).toEqual({ is, values, today, orEmpty, ok: taken(one) })
        }
    for (const field of ['', ' ', 'country', '1st', 'a/b', 'x'.repeat(61)]) expect({ field, ok: wrongSettings(written({ where: [condition({ field })] })).where === undefined }).toEqual({ field, ok: taken(written({ where: [condition({ field })] })) })
  })
})

describe('the table of who may do what', () => {
  const roles = ['administrator', 'approver', 'auditor', 'builder', 'operator', 'finance-head', 'clerk', 'editors', 'employee']
  const bases = roles.slice(0, 7).flatMap((owner) =>
    [[], ['editors'], ['administrator', 'clerk'], ['finance-head', 'builder']].flatMap((editors) => [[], ['clerk', 'employee'], ['administrator', 'auditor', 'editors']].flatMap((searchers) => [[], ['*'], ['refunds']].map((agents) => ({ owner, editors, searchers, agents, writers: agents.includes('*') ? [] : ['closed-tickets'] })))),
  )

  test('says for every role what the Runtime decides, whatever the base names', () => {
    for (const one of bases) {
      const table = allowedIn(one)
      for (const role of roles) {
        const rights: BaseRights = rightsOf(one, { kind: 'person', roles: new Set([role]) })
        const lines = table.filter((line) => line.roles.includes(role) && line.who !== 'agents' && line.who !== 'writers')
        const { see, ...may } = rights
        expect({ one, role, lines: lines.map((line) => line.may) }).toEqual({ one, role, lines: see ? [may] : [] })
      }
    }
  })

  test('says of agents only that some may search, of workflows that they bring documents, and ends with everybody else', () => {
    const table = (agents: string[], writers: string[] = []) => allowedIn({ owner: 'finance-head', editors: [], searchers: [], agents, writers }).map(({ who, roles: named }) => [who, ...named])
    expect(table([])).toEqual([['owner', 'finance-head'], ['administrator', 'administrator'], ['watchers', 'builder', 'operator', 'auditor'], ['others']])
    expect(table(['*'])[1]).toEqual(['everyAgent'])
    expect(table(['refunds', 'goodwill'])[1]).toEqual(['agents', 'refunds', 'goodwill'])
    expect(table(['*'], ['closed-tickets']).slice(1, 3)).toEqual([['everyAgent'], ['writers', 'closed-tickets']])
  })
})

describe('the kinds of facts', () => {
  test('have the same limits on the page as in the Runtime', () => {
    const { trusted: _, ...limits } = MAP_LIMITS
    expect({ ...KIND_LIMITS, question: LONGEST_ASKED } as object).toEqual({ ...limits, question: FACT_LIMITS.question })
  })
  test('that the page finds good are good for the Runtime, whatever somebody calls them', () => {
    const titles = ['Bestellung für Übersee', '№ 7', '🚲', '-', 'a--b', 'Übergröße '.repeat(8), 'مضخة', '7', '7 7']
    const kinds = titles.map((title) => newKind(title))
    const links = kinds.map(({ key }, at) => newLink(key, titles[at], kinds[0]!.key, titles[at]))
    for (const { kinds: all, links: own } of [{ kinds, links }, exampleKinds((key) => key)]) {
      expect(wrongKinds({ kinds: all, links: own, trusted: [] })).toEqual({})
      const { kindsVersion: _, ...map } = bodyOfKinds({ kinds: all, links: own, trusted: ['hand'] }, 1)
      expect(FactMapSchema.safeParse(map).error?.issues).toBeUndefined()
    }
  })
})
