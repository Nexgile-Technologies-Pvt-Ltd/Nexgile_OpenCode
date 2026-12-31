/** GRD-1, GRD-2 and GRD-3: the sets for SOC 2, ISO 27001, PCI DSS, CCPA, FedRAMP, MAS, the PDPA of Singapore, and those for Australia: every point is in a list, and how it stands with settings, people and answers that get old. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ABILITIES, answerOfPoint, AREA_FACT_IDS, type AreaFactId, type AreaSeen, askedTogether, bringsOf, changesOfWritten, findLawSet, howItStands, isWithin, LAW_SETS, type LawSetId, mayNotApply, nothingSeen, pointKey, pointsOfSet, proofIn, PROOFS, SIGN_IN,
  type SetAnswer, stateOfRule, switchedOn, wantedOf, withSets, wordsAsked, wordsOfPoint, wordsOfRule, type WrittenRules, WrittenRulesSchema,
} from '../index.ts'

const NOW = '2026-12-30T10:00:00.000Z'
type Standard = 'soc2' | 'iso-27001' | 'pci-dss'
type Law = 'ccpa' | 'fedramp' | 'mas' | 'pdpa-sg' | 'privacy-au' | 'ism' | 'pspf' | 'irap'
const STANDARDS: Standard[] = ['soc2', 'iso-27001', 'pci-dss']
/** GRD-2 and GRD-3. */
const LAWS: Law[] = ['ccpa', 'fedramp', 'mas', 'pdpa-sg', 'privacy-au', 'ism', 'pspf', 'irap']
const WITH_POINTS = [...STANDARDS, ...LAWS]
const TEXTS = JSON.parse(readFileSync(join(import.meta.dir, '../../../../shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
const on = (...ids: LawSetId[]): WrittenRules => ids.reduce<WrittenRules>((rules, id) => switchedOn(rules, findLawSet(id)), {})
const ruleOf = (set: LawSetId, id: string) => findLawSet(set).rules.find((rule) => rule.id === id)!
const said = (id: string, answer: SetAnswer) => ({ [id]: answer })
const upTo = (from: string, last: number): string[] => Array.from({ length: last }, (_, i) => `${from}.${i + 1}`)

/**
 * The tables of contents once more, counted by hand and not taken from the sets: how many points stand under each heading. SOC 2 is the document of the
 * AICPA, ISO 27001 the list of its clauses and of its Annex A, and PCI DSS the standard and its appendices.
 */
const CONTENTS: Record<Standard, { count: number; headings: Record<string, number> }> = {
  soc2: { count: 61, headings: { CC1: 5, CC2: 3, CC3: 4, CC4: 2, CC5: 3, CC6: 8, CC7: 5, CC8: 1, CC9: 2, A1: 3, C1: 2, PI1: 5, P1: 1, P2: 1, P3: 2, P4: 3, P5: 2, P6: 7, P7: 1, P8: 1 } },
  'iso-27001': { count: 30 + 93, headings: { 4: 4, 5: 3, 6: 3, 7: 5, 8: 3, 9: 3, 10: 2, 'A.5': 37, 'A.6': 8, 'A.7': 14, 'A.8': 34 } },
  'pci-dss': {
    count: 279, headings: {
      1.1: 2, 1.2: 8, 1.3: 3, 1.4: 5, 1.5: 1, 2.1: 2, 2.2: 7, 2.3: 2, 3.1: 2, 3.2: 1, 3.3: 3, 3.4: 2, 3.5: 1, 3.6: 1, 3.7: 9, 4.1: 2, 4.2: 2, 5.1: 2, 5.2: 3, 5.3: 5, 5.4: 1, 6.1: 2, 6.2: 4, 6.3: 3, 6.4: 3, 6.5: 6,
      7.1: 2, 7.2: 6, 7.3: 3, 8.1: 2, 8.2: 8, 8.3: 11, 8.4: 3, 8.5: 1, 8.6: 3, 9.1: 2, 9.2: 4, 9.3: 4, 9.4: 7, 9.5: 1, '10.1': 2, 10.2: 2, 10.3: 4, 10.4: 3, 10.5: 1, 10.6: 3, 10.7: 3, 11.1: 2, 11.2: 2, 11.3: 2, 11.4: 7, 11.5: 2,
      11.6: 1, 12.1: 4, 12.2: 1, 12.3: 4, 12.4: 2, 12.5: 3, 12.6: 3, 12.7: 1, 12.8: 5, 12.9: 2, '12.10': 7, 'A1.1': 4, 'A1.2': 3, 'A2.1': 3, 'A3.1': 4, 'A3.2': 6, 'A3.3': 3, 'A3.4': 1, 'A3.5': 1,
    },
  },
}

/**
 * The same for the laws and guidelines of GRD-2, which number their sections in ways of their own: every section that asks a company for something, copied
 * from the official text and not from the sets. FedRAMP is the list of the controls of class C, by family.
 */
const CONTROLS: Record<string, string> = {
    AC: '1 2 2(1) 2(2) 2(3) 2(4) 2(5) 2(7) 2(9) 2(12) 2(13) 3 4 4(21) 5 6 6(1) 6(2) 6(5) 6(7) 6(9) 6(10) 7 8 11 11(1) 12 14 17 17(1) 17(2) 17(3) 17(4) 18 18(1) 18(3) 19 19(5) 20 20(1) 20(2) 21 22',
    AT: '1 2 2(2) 2(3) 3 4',
    AU: '1 2 3 3(1) 4 5 6 6(1) 6(3) 7 7(1) 8 9 9(4) 11 12',
    CA: '1 2 2(1) 2(3) 3 6 7 7(1) 7(4) 8 8(1) 8(2) 9',
    CM: '1 2 2(2) 2(3) 2(7) 3 3(2) 3(4) 4 4(2) 5 5(1) 5(5) 6 6(1) 7 7(1) 7(2) 7(5) 8 8(1) 8(3) 9 10 11 12 12(1)',
    CP: '1 2 2(1) 2(3) 2(8) 3 4 4(1) 6 6(1) 6(3) 7 7(1) 7(2) 7(3) 8 8(1) 8(2) 9 9(1) 9(8) 10 10(2)',
    IA: '1 2 2(1) 2(2) 2(5) 2(6) 2(8) 2(12) 3 4 4(4) 5 5(1) 5(2) 5(6) 5(7) 6 7 8 8(1) 8(2) 8(4) 11 12 12(2) 12(3) 12(5)',
    IR: '1 2 3 3(2) 4 4(1) 5 6 6(1) 6(3) 7 7(1) 8 9 9(2) 9(3) 9(4)',
    MA: '1 2 3 3(1) 3(2) 3(3) 4 5 5(1) 6',
    MP: '1 2 3 4 5 6 7',
    PE: '1 2 3 4 5 6 6(1) 8 9 10 11 12 13 13(1) 13(2) 14 15 16 17',
    PL: '1 2 4 4(1) 8 10 11',
    PS: '1 2 3 3(3) 4 5 6 7 8 9',
    RA: '1 2 3 3(1) 5 5(2) 5(3) 5(5) 5(11) 7 9',
    SA: '1 2 3 4 4(1) 4(2) 4(9) 4(10) 5 8 9 9(1) 9(2) 9(5) 10 11 11(1) 11(2) 15 15(3) 22',
    SC: '1 2 4 5 7 7(3) 7(4) 7(5) 7(7) 7(8) 7(12) 7(18) 8 8(1) 10 12 13 15 17 18 20 21 22 23 28 28(1) 39 45 45(1)',
    SI: '1 2 2(2) 2(3) 3 4 4(1) 4(2) 4(4) 4(5) 4(16) 4(18) 4(23) 5 6 7 7(1) 7(7) 8 8(2) 10 11 12 16',
    SR: '1 2 2(1) 3 5 6 8 10 11 11(1) 11(2) 12',
}
/** The sections of the regulations of California that ask a business for nothing: what words mean, and what the agency itself does. */
const NOT_ASKED = [7000, 7001, 7270, 7300, 7301, 7302, 7303]
const REGULATIONS = [
  7000, 7001, 7002, 7003, 7004, 7010, 7011, 7012, 7013, 7014, 7015, 7016, 7020, 7021, 7022, 7023, 7024, 7025, 7026, 7027, 7028, 7050, 7051, 7052, 7053, 7060, 7061, 7062, 7063, 7070, 7071, 7072, 7080, 7081, 7100, 7101, 7102,
  7120, 7121, 7122, 7123, 7124, 7150, 7151, 7152, 7153, 7154, 7155, 7156, 7157, 7200, 7220, 7221, 7222, 7270, 7271, 7300, 7301, 7302, 7303, 7304,
]
const STATUTE: Record<string, string> = {
  100: 'a b c d e', 105: 'b c', 106: 'b c', 110: 'b c', 115: 'b c d', 120: 'b c d', 121: 'a b', 125: 'a b', 130: 'a)(1 a)(2 a)(3 a)(4 a)(5 a)(6 a)(7', 135: 'a b c e f', 136: '', 140: 'm', 145: 'h', 148: '', 150: 'a',
}
/**
 * How many controls and requirements each chapter of the ISM of December 2026 and each part of the PSPF of 2026 has, counted in the documents, and which of
 * them stand in the set by their numbers. For the others the line of the chapter says how many there are.
 */
const ISM_CHAPTERS: Record<number, [count: number, listed: string]> = {
  1: [42, '0027 1203 1526 1968 2021'],
  2: [21, '0123 0125 0133 0140 0576 1880'],
  3: [41, '0072 0141 1395 1529 1570 1571 1572 1573 1574 1575 1637 1793 2168'],
  4: [11, '0041 0043 0912 1163 1563 1564'],
  5: [19, ''],
  6: [17, '0252 2074'],
  7: [53, ''],
  8: [33, ''],
  9: [51, ''],
  10: [5, ''],
  11: [35, ''],
  12: [56, ''],
  13: [160, '1978 1979 2112 2113 2114 2169'],
  14: [122, '0405 0407 0414 0415 0428 0430 0853 0974 1173 1402 1404 1504 1507 1508 1509 1546 1566 1590 1591 1647 1648 1650 1682 1852 2133 2134 2135 2141 2142 2143 2144 2145 2146'],
  15: [75, '1511 1515 2151 2172 2183 2185 2187 2188 2190'],
  16: [35, '0585 0988 1228 1405 1815 1907 1959 1983 1984 1985 1988'],
  17: [135, '0400 0402 1240 1276 1419 1420 1817 1818 1910 1911 1924 2016 2027 2059 2084 2085 2086 2089 2090 2091 2092 2093 2094 2103 2123 2156 2157 2158 2159 2222 2224'],
  18: [13, '0393 1255 1268 1274'],
  19: [26, '0270'],
  20: [81, '1181 1182 1781'],
  21: [71, '0507 1139 1553'],
  22: [63, '0651 0659 1288'],
  23: [14, '0657 0661 0664 1586'],
}
const PSPF_PARTS: Record<number, [count: number, listed: string]> = {
  1: [5, ''],
  2: [12, ''],
  3: [14, '0026 0028'],
  4: [5, ''],
  5: [3, ''],
  6: [10, '0040 0041 0042 0043 0046'],
  7: [4, ''],
  8: [6, ''],
  9: [13, '0058 0059 0060 0061 0062 0063 0064 0065 0066 0067 0068 0069 0070'],
  10: [2, '0071 0072'],
  11: [2, '0073 0074'],
  12: [9, '0075 0076 0077 0078 0079 0080 0081 0082 0083'],
  13: [17, '0084 0085 0086 0088 0089 0090 0221'],
  14: [11, '0099 0100 0101 0102 0103 0106'],
  15: [11, '0109 0110 0111 0214'],
  16: [5, ''],
  17: [19, '0129 0130 0131'],
  18: [14, ''],
  19: [8, ''],
  20: [20, ''],
  21: [8, '0186'],
  22: [7, ''],
  23: [4, ''],
  24: [11, ''],
}
const listedIn = (parts: Record<number, [number, string]>): Array<[part: string, count: number, listed: string[]]> => Object.entries(parts).map(([part, [count, listed]]) => [part, count, listed === '' ? [] : listed.split(' ')])
/** The clauses of the principles that ask for something, and the sections about a loss of data (Part IIIC), tax file numbers, and what somebody abroad does. */
const APPS: Record<number, string> = { 1: '2 3 5 7 8', 2: '1', 3: '1 3 5 6', 4: '1 3', 5: '1', 6: '1 5', 7: '1 6', 8: '1', 9: '1 2', 10: '1 2', 11: '1 2', 12: '1 4 9', 13: '1 2 4 5' }

const ofChapters = (what: string, chapters: Record<string, number>) => Object.entries(chapters).flatMap(([chapter, last]) => upTo(`${what}-${chapter}`, last))
const LISTED: Record<Law, () => string[]> = {
  ccpa: () => [
    ...Object.entries(STATUTE).flatMap(([section, parts]) => (parts === '' ? [`1798.${section}`] : parts.split(' ').map((part) => `1798.${section}(${part})`))),
    ...REGULATIONS.filter((section) => !NOT_ASKED.includes(section)).map(String),
  ],
  fedramp: () => Object.entries(CONTROLS).flatMap(([family, numbers]) => numbers.split(' ').map((number) => `${family}-${number}`)),
  mas: () => [
    ...ofChapters('TRM', { 3: 6, 4: 5, 5: 8, 6: 5, 7: 8, 8: 5, 9: 3, 10: 2, 11: 5, 12: 3, 13: 6, 14: 4, 15: 1 }), 'TRM-A', 'TRM-B', 'TRM-C',
    ...ofChapters('OUT', { 2: 2, 3: 12 }), 'OUT-A2', ...Array.from({ length: 14 }, (_, i) => `FEAT-${i + 1}`),
    'AI-1.7', 'AI-2.5', ...ofChapters('AI', { 3: 6, 4: 13, 5: 26, 6: 3 }),
  ],
  'privacy-au': () => [...Object.entries(APPS).flatMap(([principle, clauses]) => clauses.split(' ').map((clause) => `APP-${principle}.${clause}`)), 's16C', 's17', 's26WH', 's26WK', 's26WL', 's26WR'],
  ism: () => listedIn(ISM_CHAPTERS).flatMap(([chapter, , listed]) => [`Chapter-${chapter}`, ...listed.map((number) => `ISM-${number}`)]),
  pspf: () => listedIn(PSPF_PARTS).flatMap(([part, count, listed]) => [...(count > listed.length ? [`Part-${part}`] : []), ...listed.map((number) => `PSPF-${number}`)]),
  irap: () => Object.entries({ Plan: 6, Boundary: 8, Papers: 17, Controls: 20, Report: 7 }).flatMap(([part, last]) => upTo(part, last)),
  'pdpa-sg': () => '11 12 13 14 15 15A 16 17 18 19 20 21 22 22A 23 24 25 26 26C 26D 26E 43 43A 44 45 46 47 48B 48D 48E 48F'.split(' '),
}

describe('each standard', () => {
  test.each(STANDARDS)('%s: every point of its table of contents is there once, in one of the four lists, with our own words', (id) => {
    const set = findLawSet(id)
    const points = pointsOfSet(set)
    const { count, headings } = CONTENTS[id]
    expect(points.length).toBe(count)
    expect(new Set(points.map((point) => point.id)).size).toBe(count)
    for (const [heading, last] of Object.entries(headings)) for (const point of upTo(heading, last)) expect(set.points!.all.some((one) => one === point || one.startsWith(`${point}.`)), point).toBeTrue()
    // nothing stands there that belongs under none of the headings, and no number is too high
    for (const { id: point } of points) {
      const heading = Object.keys(headings).filter((one) => point.startsWith(`${one}.`)).toSorted((a, b) => b.length - a.length)[0]
      expect(heading, point).toBeDefined()
      expect(Number(point.slice(heading!.length + 1).split('.')[0])).toBeLessThanOrEqual(headings[heading!]!)
    }
    for (const { id: point } of points) expect(TEXTS[wordsOfPoint(id, point)] ?? `no words for ${point}`).toMatch(/^[A-Z].{8,140}$/)
    expect(Object.keys(TEXTS).filter((key) => key.startsWith(`studio.contentRules.sets.points.${id}.`)).length).toBe(count)
  })

  test.each(LAWS)('%s: every section that asks for something is there once, in the order of the law, with our own words and what somebody has to know first', (id) => {
    const set = findLawSet(id)
    const points = pointsOfSet(set)
    expect(points.map((point) => point.id).toSorted()).toEqual(LISTED[id]().toSorted())
    expect(points.length).toBe({ ccpa: 92, fedramp: 322, mas: 143, 'pdpa-sg': 31, 'privacy-au': 37, ism: 163, pspf: 74, irap: 58 }[id])
    for (const { id: point } of points) expect(TEXTS[wordsOfPoint(id, point)] ?? `no words for ${point}`).toMatch(/^[A-Z].{8,140}$/)
    expect(Object.keys(TEXTS).filter((key) => key.startsWith(`studio.contentRules.sets.points.${id}.`)).length).toBe(points.length)
    expect(set.hasNote).toBeTrue()
    expect(TEXTS[`studio.contentRules.sets.of.${id}.note`]).toMatch(/^[A-Z].{40,}\.$/)
  })
  test.each([['ism', 'Chapter', ISM_CHAPTERS, 1179], ['pspf', 'Part', PSPF_PARTS, 220]] as const)('%s: the line of each %s says how many others it has, and together they are all of the document', (id, what, parts, all) => {
    let sum = 0
    for (const [part, count, listed] of listedIn(parts)) {
      const words = TEXTS[wordsOfPoint(id, `${what}-${part}`)]
      const others = words === undefined ? 0 : Number(/(\d+) (?:more )?(?:controls?|requirements?)$/.exec(words)?.[1])
      expect({ part, others }).toEqual({ part, others: count - listed.length })
      sum += others + listed.length
    }
    expect(sum).toBe(all)
  })
  test('ISM: a control that is not for every class says for which it is', () => {
    const ofClass = Object.entries({ '0027': /all but TOP SECRET$/, 1968: /Only for TOP SECRET$/, 1529: /For SECRET and TOP SECRET$/, 1570: /all but TOP SECRET$/, 1793: /all but TOP SECRET$/, 2112: /From OFFICIAL: Sensitive on$/, '0664': /For SECRET and TOP SECRET$/ })
    for (const [number, says] of ofClass) expect(TEXTS[wordsOfPoint('ism', `ISM-${number}`)]).toMatch(says)
    expect(LISTED.ism().filter((point) => /SECRET|OFFICIAL/.test(TEXTS[wordsOfPoint('ism', point)]!)).length).toBe(ofClass.length)
  })
  test('FedRAMP and IRAP: the note says first that Nexgile itself has no such approval', () => {
    expect(TEXTS['studio.contentRules.sets.of.fedramp.note']).toStartWith('Nexgile itself has no such approval.')
    expect(TEXTS['studio.contentRules.sets.of.irap.note']).toStartWith('Nexgile itself has no IRAP assessment.')
    expect(LAW_SETS.filter(({ hasNote }) => hasNote).map(({ id }) => id)).toEqual(LAWS)
  })

  test.each(WITH_POINTS)('%s: a point is where its rules put it, and one without a rule is yours or has nothing to do with agents', (id) => {
    const set = findLawSet(id)
    for (const { id: point, list, rules } of pointsOfSet(set)) {
      const by = new Set(rules.map((rule) => ruleOf(id, rule).held.by))
      expect({ point, rules: rules.length > 0 }).toEqual({ point, rules: list === 'product' || list === 'to_set' || by.has('person') || by.has('groups') })
      expect({ point, isSet: by.has('fact') || by.has('days') }).toEqual({ point, isSet: list === 'to_set' })
      // a point that a rule meets is never one that nobody touches
      if (rules.length > 0) expect(set.points!.notTouched.has(point), point).toBeFalse()
      expect(answerOfPoint(point)).toMatch(/^p-[a-z0-9-]+$/)
      expect(set.rules.some((rule) => rule.id === answerOfPoint(point))).toBeFalse()
    }
    // a rule names no point that the standard does not have, and none twice
    for (const { id: rule, points = [], place } of set.rules) {
      expect({ rule, unknown: points.filter((point) => !set.points!.all.includes(point)) }).toEqual({ rule, unknown: [] })
      expect(points.length).toBeGreaterThan(0)
      expect(new Set(points).size).toBe(points.length)
      expect(place).toBe(points.join(', '))
    }
    expect([...set.points!.notTouched].filter((point) => !set.points!.all.includes(point))).toEqual([])
    expect(new Set(set.points!.all.map(pointKey)).size).toBe(set.points!.all.length)
  })

  // a law about people asks a company for more that no program can do for it than a standard about technology does
  test.each([...STANDARDS.map((id) => [id, 0.8] as const), ['fedramp', 0.8], ['mas', 0.75], ['pdpa-sg', 0.7], ['ccpa', 0.65], ['privacy-au', 0.65], ['ism', 0.75], ['pspf', 0.55], ['irap', 0.75]] as const)('%s: at least %d of the rules have a proof in the record, and the rest ask a person', (id, least) => {
    const { rules } = findLawSet(id)
    const proven = rules.filter(({ held, proof }) => held.by !== 'person' && proof.length > 0)
    expect(proven.length / rules.length).toBeGreaterThanOrEqual(least)
    expect(rules.filter((rule) => !proven.includes(rule)).map(({ held }) => held.by).filter((by) => by !== 'person')).toEqual([])
  })

  test.each([...LAW_SETS])('$id: every rule and what it asks for has words', (set) => {
    for (const rule of set.rules) {
      const keys = [wordsOfRule(set.id, rule, 'title'), wordsOfRule(set.id, rule, 'here'), ...wordsAsked(set.id, rule), ...(rule.held.by === 'person' || rule.held.by === 'groups' ? [wordsOfRule(set.id, rule, 'ask')] : []), ...('own' in rule.held ? [wordsOfRule(set.id, rule, 'own')] : [])]
      expect({ rule: rule.id, without: keys.filter((key) => !TEXTS[key]) }).toEqual({ rule: rule.id, without: [] })
    }
  })

  test('no ability stands there that no standard needs, and each number that a Runtime tells is asked for', () => {
    const used = new Set(LAW_SETS.flatMap(({ rules }) => rules.filter(({ isShared }) => isShared).map(({ id }) => id)))
    expect(Object.keys(ABILITIES).filter((id) => !used.has(id))).toEqual([])
    const asked = new Set(LAW_SETS.flatMap(({ rules }) => rules.flatMap((rule) => wantedOf(rule, undefined)?.fact ?? [])))
    expect(AREA_FACT_IDS.filter((id) => !asked.has(id))).toEqual([])
    for (const id of AREA_FACT_IDS) expect(TEXTS[`studio.contentRules.sets.facts.${id}.repair`] ?? `no words for ${id}`).toMatch(/^[A-Z]/)
  })
})

/** What an area says when everything is as the rules want it. */
const RIGHT: Record<AreaFactId, number | null> = {
  record_days: 365, session_hours: 8, idle_minutes: 15, plain_lines: 0, key_age_days: 40, secret_age_days: 12, access_key_days: 90, unused_keys: 0, unused_people: 0, people_away_days: 12, administrators: 2, mixed_duties: 0, record_copies: 1, record_stream: 1,
  alerts_on: 3, budgets_on: 1, files_unscanned: 0, network_limited: 1, class_rules: 2, clock_off_seconds: 0, requests_late: 0,
}
/** And a value for each of them that breaks a rule. */
const WRONG: Record<AreaFactId, number | null> = {
  record_days: 364, session_hours: 13, idle_minutes: null, plain_lines: 1, key_age_days: 366, secret_age_days: 366, access_key_days: null, unused_keys: 1, unused_people: 3, people_away_days: 46, administrators: 1, mixed_duties: 1, record_copies: 0, record_stream: 0,
  alerts_on: 0, budgets_on: 0, files_unscanned: 1, network_limited: 0, class_rules: 0, clock_off_seconds: 3, requests_late: 1,
}
const area = (name: string, over: Partial<AreaSeen['facts'] & object> = {}, more: Partial<AreaSeen> = {}): AreaSeen => {
  const { record_days: keepsDays, ...facts } = { ...RIGHT, ...over }
  return { name, keepsDays, facts, ...more }
}
const seen = (...areas: AreaSeen[]) => ({ ...nothingSeen(NOW), areas })

describe('a rule about a setting, about people or about keys', () => {
  const rules = WITH_POINTS.flatMap((set) => findLawSet(set).rules.filter(({ held }) => held.by === 'fact' || (held.by === 'days' && 'least' in held)).map((rule) => ({ set, rule, name: `${set}/${rule.id}` })))

  test.each(rules)('$name: kept, not kept with the area that breaks it, and not known while one is silent', ({ rule }) => {
    const { fact } = wantedOf(rule, undefined)!
    const stands = (...areas: AreaSeen[]) => howItStands(rule, {}, undefined, seen(...areas))
    expect(stands(area('Kiel, claims'))).toEqual({ state: 'kept', why: null, where: [] })
    expect(stands(area('Kiel, claims'), area('Ulm, claims', { [fact]: WRONG[fact] }))).toEqual({ state: 'not_kept', why: rule.held.by === 'days' ? 'too_short' : 'not_so', where: ['Ulm, claims'] })
    expect(stands(area('Kiel, claims'), { name: 'Ulm, claims', keepsDays: undefined })).toEqual({ state: 'not_known', why: 'area_not_told', where: ['Ulm, claims'] })
    // one that is wrong counts more than one that is silent
    expect(stands(area('Kiel, claims', { [fact]: WRONG[fact] }), { name: 'Ulm, claims', keepsDays: undefined }).state).toBe('not_kept')
    expect(stands()).toEqual({ state: 'not_known', why: 'no_area', where: [] })
  })

  test('a number that is not as the rule wants it names its areas, and one of the organisation holds in its place', () => {
    const rule = ruleOf('soc2', 'log-stays')
    const half = area('Kiel, claims', { record_days: 180 })
    expect(howItStands(rule, {}, undefined, seen(half))).toEqual({ state: 'not_kept', why: 'too_short', where: ['Kiel, claims'] })
    expect(howItStands(rule, {}, said('log-stays', { says: 'yes', value: 180, words: 'Our own rule says six months.' }), seen(half)).state).toBe('kept')
    expect(howItStands(rule, {}, said('log-stays', { says: 'yes', value: 181 }), seen(half)).state).toBe('not_kept')
    expect(wantedOf(rule, said('log-stays', { says: 'yes', value: 180 }))).toEqual({ fact: 'record_days', bound: { least: 180 }, isOwn: true })
    // PCI DSS names the number itself: nobody writes another one
    expect(wantedOf(ruleOf('pci-dss', 'log-stays'), said('log-stays', { says: 'yes', value: 30 }))).toEqual({ fact: 'record_days', bound: { least: 365 }, isOwn: false })
    expect(wantedOf(ruleOf('pci-dss', 'idle-minutes'), said('idle-minutes', { says: 'yes', value: 600 }))).toEqual({ fact: 'idle_minutes', bound: { most: 15 }, isOwn: false })
    expect(wantedOf(ruleOf('soc2', 'records'.slice(0, -1)), undefined)).toBeNull()
  })

  test('without end is long enough for everything, and never short enough', () => {
    expect([isWithin({ least: 365 }, null), isWithin({ most: 15 }, null), isWithin({ least: 1 }, 1), isWithin({ most: 0 }, 0), isWithin({ most: 0 }, 1)]).toEqual([true, false, true, true, false])
  })

  test('one that does not apply here, with a reason: also of a setting, never of the program or of a text', () => {
    const answers = (id: string) => said(id, { says: 'not_ours', words: 'We have no files.' })
    expect(howItStands(ruleOf('pci-dss', 'virus'), {}, answers('virus'), seen(area('Kiel, claims', { files_unscanned: 1 }))).state).toBe('not_ours')
    expect(howItStands(ruleOf('pci-dss', 'log-ends'), {}, answers('log-ends'), seen(area('Kiel, claims', { record_days: null }))).state).toBe('not_ours')
    expect(howItStands(ruleOf('pci-dss', 'cards'), {}, answers('cards'), seen()).state).toBe('not_kept')
    expect(mayNotApply(ruleOf('pci-dss', 'cards'))).toBeFalse()
    expect(mayNotApply(ruleOf('soc2', 'record'))).toBeFalse()
  })
})

describe('a rule for texts', () => {
  test('an area that does not take the rules of the organisation is named', () => {
    const rules = on('pci-dss')
    const stands = (...areas: AreaSeen[]) => howItStands(ruleOf('pci-dss', 'cards'), withSets(rules), rules.sets!['pci-dss']!.answers, seen(...areas))
    expect(stands(area('Kiel, claims', {}, { takesRules: true }))).toEqual({ state: 'kept', why: null, where: [] })
    expect(stands(area('Kiel, claims', {}, { takesRules: true }), area('Ulm, claims', {}, { takesRules: false }))).toEqual({ state: 'not_kept', why: 'rules_not_taken', where: ['Ulm, claims'] })
  })

  test('PCI DSS: the number of a card is hidden wherever it comes in, goes nowhere, and is kept nowhere', () => {
    const { content } = withSets(on('pci-dss'))
    expect([content?.places?.input?.card, content?.places?.from_outside?.card, content?.places?.to_model?.card, content?.places?.to_system?.card]).toEqual(['hide', 'hide', 'hide', 'refuse'])
    expect(content?.notKept).toEqual(['card'])
    // the own rules of the organisation cannot take it back, and a page says that it is different
    expect(withSets({ ...on('pci-dss'), content: { notKept: ['iban'] } }).content?.notKept).toEqual(['card', 'iban'])
    expect(changesOfWritten({}, on('pci-dss')).filter(({ part }) => part === 'not_kept')).toEqual([{ part: 'not_kept', what: 'card', before: null, after: 'yes' }])
  })
})

describe('an answer that gets old', () => {
  const rule = ruleOf('soc2', 'restore-tried')
  const stands = (answer: SetAnswer, now = NOW) => howItStands(rule, {}, said('restore-tried', answer), nothingSeen(now)).state

  test('counts for its time from the day on which it was done, or from the day of the answer', () => {
    expect(rule.held).toEqual({ by: 'person', again: 92 })
    expect(stands({ says: 'yes', on: '2026-12-01', at: NOW })).toBe('kept')
    expect(stands({ says: 'yes', on: '2026-09-02', at: NOW })).toBe('old')
    expect(stands({ says: 'yes', at: '2026-09-02T08:00:00.000Z' })).toBe('old')
    // the day itself, to the moment
    expect(stands({ says: 'yes', on: '2026-10-01' }, '2026-12-31T23:59:59.999Z')).toBe('kept')
    expect(stands({ says: 'yes', on: '2026-10-01' }, '2027-01-01T00:00:00.000Z')).toBe('old')
  })
  test('a no stays a no, and one that is not our case does not get old', () => {
    expect(stands({ says: 'no', on: '2020-01-01' })).toBe('not_kept')
    expect(stands({ says: 'not_ours', on: '2020-01-01', words: 'We keep nothing.' })).toBe('not_ours')
  })
  test('a question of a law without such a time never gets old', () => {
    expect(stateOfRule(ruleOf('gdpr', 'special'), {}, said('special', { says: 'yes', at: '2001-01-01T00:00:00.000Z' }), nothingSeen(NOW))).toBe('kept')
  })
})

describe('several sets at once', () => {
  test('two that want another number of the same: the strictest holds, and it is said who asks for what', () => {
    const rules = on('soc2', 'pci-dss')
    const own: WrittenRules = { sets: { ...rules.sets, soc2: { ...rules.sets!.soc2!, answers: said('log-stays', { says: 'yes', value: 180, words: 'Six months.' }) } } }
    expect(askedTogether(rules).map(({ fact, holds }) => [fact, holds])).toEqual([['idle_minutes', { most: 15 }]])
    expect(askedTogether(own).find(({ fact }) => fact === 'record_days')).toEqual({
      fact: 'record_days', holds: { least: 365 }, asks: [{ set: 'pci-dss', rule: 'log-stays', bound: { least: 365 }, isOwn: false }, { set: 'soc2', rule: 'log-stays', bound: { least: 180 }, isOwn: true }],
    })
    expect(askedTogether(own).find(({ fact }) => fact === 'idle_minutes')?.asks.map(({ set }) => set)).toEqual(['pci-dss', 'soc2'])
    // one that says that this is not its case asks for nothing
    const not: WrittenRules = { sets: { ...rules.sets, soc2: { ...rules.sets!.soc2!, answers: said('idle-minutes', { says: 'not_ours', words: 'Nobody signs in.' }) } } }
    expect(askedTogether(not)).toEqual([])
    expect(askedTogether(on('soc2'))).toEqual([])
  })
  test('the laws ask along: six years for HIPAA', () => {
    expect(askedTogether(on('pci-dss', 'hipaa', 'eu-ai-act')).find(({ fact }) => fact === 'record_days')?.asks.map(({ set, bound }) => [set, bound])).toEqual([['hipaa', { least: 2_192 }], ['pci-dss', { least: 365 }], ['eu-ai-act', { least: 183 }]])
  })
  test('what stands on a rule in all sets that are on is what its repair brings', () => {
    const rule = ruleOf('soc2', 'alerts')
    expect(bringsOf({}, 'soc2', rule)).toBe(2)
    expect(bringsOf(on('soc2'), 'soc2', rule)).toBe(2)
    expect(bringsOf(on('soc2', 'iso-27001', 'pci-dss'), 'soc2', rule)).toBe(2 + 1 + 2)
    expect(bringsOf(on('gdpr'), 'gdpr', ruleOf('gdpr', 'ends'))).toBe(1)
  })
})

test('what can be written for a point that has no rule fits into the rules of an organisation', () => {
  const rules = on('soc2')
  const answers = Object.fromEntries(pointsOfSet(findLawSet('soc2')).filter(({ list }) => list === 'yours').map(({ id }): [string, SetAnswer] => [answerOfPoint(id), { says: 'yes', words: 'In our handbook, chapter 4.', on: '2026-12-01' }]))
  expect(Object.keys(answers).length).toBeGreaterThan(10)
  expect(WrittenRulesSchema.safeParse({ sets: { soc2: { ...rules.sets!.soc2!, answers } } }).error?.issues ?? []).toEqual([])
  const wrong = (answer: unknown) => WrittenRulesSchema.safeParse({ sets: { soc2: { ...rules.sets!.soc2!, answers: { 'log-stays': answer } } } }).error?.issues[0]?.path.at(-1)
  expect([wrong({ says: 'yes', value: 0 }), wrong({ says: 'yes', value: 1.5 }), wrong({ says: 'yes', value: 36_501 }), wrong({ says: 'yes', on: '30.12.2026' }), wrong({ says: 'yes', value: 36_500, on: '2026-12-30' })]).toEqual(['value', 'value', 'value', 'on', undefined])
})

test('a proof is an event of the record, or stands in a table of its own', () => {
  expect(Object.entries(PROOFS).filter(([, types]) => types.length === 0).map(([id]) => id)).toEqual(['lists', 'sign_ins'])
  // a Runtime counts the sign-ins beside the record, under a word of their own
  const at = '2026-12-01T08:00:00.000Z'
  expect(proofIn('sign_ins', { events: [{ type: SIGN_IN, count: 412, first: at, last: at }], deletedRuns: 3, list: null })).toEqual({ state: 'there', count: 412, first: at, last: at })
  expect(Object.values(PROOFS).flat()).not.toContain(SIGN_IN as never)
})
