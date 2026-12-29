/** OLD-7: a made-up old system as published data, as large as a test needs it, with the texts that files stumble over. */
import { checkOf } from '../compare.ts'
import type { Content, DataDifference, DataRule, OldSystemData } from '../form.ts'

export const uid = (kind: number, n: number): string => `0199${kind.toString(16).padStart(4, '0')}-0000-7000-8000-${n.toString(16).padStart(12, '0')}`
const SHA = (n: number) => n.toString(16).padStart(40, 'a')

/** What people, agents and old handbooks write: a formula, line breaks, a script from right to left, marks of HTML and XML, signs that no file may hold. */
export const HARD_TEXTS = [
  '=SUM(A1:A9) is the premium of the year.',
  'The first line.\nThe second line.\r\nThe third line.',
  'تنتهي الوثيقة بعد ستين يوما من دون دفع.',
  '<script>alert("x")</script> & <b>bold</b> ]]> _x0041_ \'quoted\'',
  `A sign that XML cannot hold:\u0007 and half of one: \ud83d.`,
  `${'The premium is reduced by five percent for each year without a claim, but never below the minimum of the tariff. '.repeat(45).trim()}`.slice(0, 5_000),
  '😀 A premium of -5 € is not accepted.',
] as const

const kinds: ReadonlyArray<DataRule['kind']> = ['business', 'mixed', 'technical', null]
const states: ReadonlyArray<DataRule['state']> = ['read', 'concluded', 'confirmed', 'observed', 'without_evidence']

export function rule(i: number, area: string, over: Partial<DataRule> = {}): DataRule {
  const state = states[i % states.length]!
  return {
    id: uid(1, i),
    ref: i % 97 === 96 ? null : `REQ-POL-${String(i).padStart(3, '0')}`,
    area,
    heading: i % 3 === 0 ? 'Behaviour' : null,
    text: i < HARD_TEXTS.length ? HARD_TEXTS[i]! : `When a premium is more than ${i} days late, the policy is reminded and a fee of ${i % 50}.00 is added to it.`,
    kind: kinds[i % kinds.length]!,
    state,
    reason: state === 'concluded' ? 'Both programs read the same field before they write it.' : null,
    confirmed: state === 'confirmed' ? { by: `Expert ${(i % 2) + 1}`, at: '2026-12-01T10:00:00.000Z' } : null,
    checked: state === 'without_evidence' ? null : 'agrees',
    codeToday: [],
    otherwise: i % 11 === 10 ? [{ by: 'Expert 2', at: '2026-12-02T09:30:00.000Z', right: i % 2 === 0 ? 'The fee is 10.00.' : null, codeWrong: false }] : [],
    code: state === 'without_evidence' ? [] : Array.from({ length: (i % 3) + 1 }, (_, n) => ({ repository: 'acme/policies', path: `cobol/POL${String(i % 40).padStart(3, '0')}.cbl`, from: 100 + n * 20, to: 104 + n * 20, commit: SHA(1), url: `https://github.com/acme/policies/blob/${SHA(1)}/cobol/POL${String(i % 40).padStart(3, '0')}.cbl#L${100 + n * 20}-L${104 + n * 20}`, test: false })),
    codeRead: null,
    handbook: i % 4 === 0 ? { file: 'Handbook 1998.docx', heading: ['Premiums', 'Late payment'], page: 12, quote: 'Late premiums are reminded.' } : null,
    handbookLeftOut: false,
    sources: [],
    differences: [],
    tests: i % 5 === 0 ? [{ key: `TC-${i + 1}`, title: 'A late premium' }] : [],
    ...over,
  }
}

export function difference(number: number, of: DataRule | null, over: Partial<DataDifference> = {}): DataDifference {
  return {
    number,
    kind: of ? 'value' : 'only_handbook',
    state: 'open',
    title: 'After how many days is a premium late?',
    amount: number % 2 === 0 ? 1200.5 : null,
    rule: of?.id ?? null,
    area: of?.area ?? null,
    today: { text: of?.text ?? null, code: (of?.code ?? []).map(({ test: _, ...l }) => l), changed: false, other: of?.codeToday.some((c) => c.right === null) ?? false },
    handbook: [{ file: 'Handbook 1998.docx', heading: ['Premiums'], page: 13, quote: '=30 days' }],
    leftOut: false,
    decision: null,
    openPoint: null,
    ...over,
  }
}

export function content(n: number, over: Partial<Content> = {}): Content {
  const areas = Array.from({ length: Math.max(1, Math.ceil(n / 70)) }, (_, i) => ({ id: uid(2, i), name: `area-${i + 1}`, title: `Area ${i + 1} & co`, version: i + 1 }))
  const rules = over.rules ?? Array.from({ length: n }, (_, i) => rule(i, areas[Math.floor((i * areas.length) / n)]!.id))
  const differences =
    over.differences ??
    rules
      .filter((_, i) => i % 10 === 3)
      .map((r, i) => {
        r.differences = [i + 1]
        return difference(i + 1, r)
      })
  const count = (state: DataRule['state']) => rules.filter((r) => r.state === state).length
  return {
    format: 'nexgile-old-system',
    version: 1,
    system: { id: uid(3, 1), name: 'Policy administration', project: 'POL' },
    choice: { rules: 'all', areas: null },
    people: 'numbered',
    counts: { rules: rules.length, all: rules.length, states: { confirmed: count('confirmed'), read: count('read'), concluded: count('concluded'), observed: count('observed'), without_evidence: count('without_evidence') }, differences: differences.length, leftOut: rules.filter((r) => r.handbookLeftOut).length + differences.filter((d) => d.leftOut).length },
    repositories: [{ name: 'acme/policies', commits: [{ commit: SHA(1), places: rules.reduce((sum, r) => sum + r.code.length, 0) }] }],
    areas: areas.map((a) => ({ ...a, rules: rules.filter((r) => r.area === a.id).length, confirmed: rules.filter((r) => r.area === a.id && r.state === 'confirmed').length, differences: differences.filter((d) => d.area === a.id).length })),
    rules,
    differences,
    sample: {
      number: 1,
      drawnAt: '2026-12-10T08:00:00.000Z',
      endedAt: '2026-12-12T16:30:00.000Z',
      seed: 'a-seed',
      population: rules.length,
      size: 2,
      graded: 2,
      goal: { share: 0.97, within: 0.03 },
      figure: { share: 0.94, from: 0.889, to: 0.971 },
      layers: [{ area: areas[0]!.title, money: true, rules: rules.length, graded: 2, figure: null }],
      grades: rules.slice(0, 2).map((r, i) => ({ place: i + 1, rule: r.id, ref: r.ref, area: areas[0]!.title, text: r.text, now: 'same' as const, answers: [{ by: 'Expert 1', answer: i === 0 ? ('right' as const) : ('nearly' as const), right: i === 0 ? null : '@Not after 14 days.', at: '2026-12-12T16:00:00.000Z', counts: true }] })),
    },
    ...over,
  }
}

export const data = (n: number, over: Partial<Content> = {}, madeAt = '2026-12-28T14:05:00.000Z'): OldSystemData => {
  const all = content(n, over)
  const { format, version, ...rest } = all
  return { format, version, check: checkOf(all), madeAt, ...rest }
}
