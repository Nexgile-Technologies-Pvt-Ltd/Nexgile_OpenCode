/**
 * PRV-6 (#2481): the one in the middle and the one below which nine of ten lie, of each group, in questions put together by chance over several systems. What is right is worked out here, out of how often
 * each value is there in one database that has all tables, and with none of the code that an answer comes from.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { answersOfOne, askThree, THREE_MAP, threeSources } from '@nexgile/data-across/bench'
import { type Company, inCowork, openCompany, type OpenShops, postgresShop } from './by-chance.ts'
import { TWO_APPS } from './chance-apps.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 40)
const SEED = Number(process.env.TEST_CHANCE_SEED ?? 1)
const TODAY = new Date().toISOString().slice(0, 10)
const [LINES, VALUES, AT_ONCE] = [999, 200_000, 4]

const connectionsOf = ({ objects }: ReturnType<typeof inCowork>): string[] => [...new Set(Object.values(objects).map(({ questions }) => questions!.connection))]

/** The parts of a question as the generator writes them, with one average in it: what it is the average of, and what its lines go by. */
function partsOf(text: string): { keys: string[]; of: string; only: string; rest: string } | null {
  const inside = text.slice('select '.length, endOf(text, 'select '.length, ' from '))
  const items = split(inside).map((one) => one.replace(/ as c\d+$/, ''))
  const average = items.find((one) => one.startsWith('avg('))
  if (!average) return null
  const end = endOf(average, 4, ')')
  const rest = text.slice(endOf(text, 'select '.length, ' from '))
  const places = rest.match(/ group by ((?:\d+(?:, )?)+)/)?.[1]?.split(', ').map(Number) ?? []
  const ends = [' group by ', ' having ', ' order by ', ' limit '].map((word) => endOf(rest, 1, word)).filter((at) => at > 0)
  const where = rest.slice(0, Math.min(rest.length, ...ends))
  return { keys: places.map((place) => items[place - 1]!), of: average.slice(4, end), only: average.slice(end + 1), rest: where }
}
/** Where this word stands outside of brackets and quotes, or -1. */
function endOf(text: string, from: number, word: string): number {
  let depth = 0
  for (let at = from; at < text.length; at++) {
    if (depth === 0 && text.startsWith(word, at)) return at
    if (text[at] === "'") { at = text.indexOf("'", at + 1); if (at < 0) return -1; continue }
    if (text[at] === '(') depth++
    if (text[at] === ')') depth--
  }
  return -1
}
function split(text: string): string[] {
  const all: string[] = []
  for (let from = 0; ;) { const at = endOf(text, from, ', '); all.push(text.slice(from, at < 0 ? undefined : at)); if (at < 0) return all; from = at + 2 }
}

/** As the standard says `percentile_cont`, with each value as often as it is there. */
function placeOf(values: ReadonlyArray<readonly [value: number, many: number]>, share: number): number | null {
  const all = values.flatMap(([value, many]) => Array<number>(many).fill(value)).sort((x, y) => x - y)
  if (all.length === 0) return null
  const place = Number((share * (all.length - 1)).toFixed(9)), low = Math.floor(place)
  return all[low]! + ((all[low + 1] ?? all[low]!) - all[low]!) * (place - low)
}
const near = (one: string | null, two: number | null): boolean => (one === null || two === null ? one === null && two === null : Math.abs(Number(one) - two) <= 0.00001 * Math.max(1, Math.abs(two)))

function middles(title: string, open: OpenShops): void {
  describe(`the middle one by chance over ${title}`, () => {
    let company: Company
    const own = inCowork(THREE_MAP)
    beforeAll(async () => { company = await openCompany(own, threeSources(SEED + 1), open) }, 240_000)
    afterAll(() => company?.close(), 60_000)
    test('each is the one in the middle of all its rows', async () => {
      const { a, rows, anyCapitals } = company
      const isAny = anyCapitals.length > 0
      const askable = askableOf(own, Object.keys(own.objects), () => true, ['boss'], { things: Object.keys(own.things!), connections: connectionsOf(own) })
      const found: Array<{ text: string; keys: string[]; truth: string }> = []
      for (let at = SEED * 7_000_000; found.length < QUESTIONS; at++) {
        if (at > SEED * 7_000_000 + QUESTIONS * 200) throw new Error('Hardly any of these questions can be asked.')
        const asked = askThree(at).replaceAll('current_date', `date '${TODAY}'`)
        const parts = partsOf(isAny ? asked.replaceAll("'kern'", "'Kernig'") : asked)
        if (!parts) continue
        const { keys, of, only, rest } = parts
        const by = keys.length > 0 ? ` group by ${keys.map((_, place) => place + 1).join(', ')}` : ''
        const named = keys.map((one, place) => `${one} as k${place}, `).join('')
        const text = `select ${named}median(${of})${only} as middle, percentile_cont(0.9) within group (order by ${of})${only} as nine, sum(${of})${only} as together, count(*)${only} as n${rest}${by}`
        const truth = `select ${named}${of} as value, count(*)${only} as n${rest} group by ${[...keys, of].map((_, place) => place + 1).join(', ')}`
        if (checkQuestion(text, askable, { today: TODAY, limit: LINES, overLines: 50_000 }).ok && checkQuestion(truth, askable, { today: TODAY, limit: VALUES }).ok) found.push({ text, keys, truth })
      }
      const wrong: unknown[] = []
      const refused = new Map<string, number>()
      let [several, alike, next, empty] = [0, 0, 0, 0]
      const right = await answersOfOne(found.map(({ truth }) => { const one = checkQuestion(truth, askable, { today: TODAY, limit: VALUES }); if (!one.ok) throw new Error(truth); return one.question }), askable.tables, rows, 'boss', anyCapitals, {})
      const work = async (): Promise<void> => {
        for (let at = next++; at < found.length; at = next++) {
          const { text, keys } = found[at]!
          const { answer, question } = await a.ask(text)
          if (!answer) {
            const why = `${question.reason}: ${question.message}`
            refused.set(why, (refused.get(why) ?? 0) + 1)
            if (question.reason !== 'not_possible') wrong.push({ text, why })
            continue
          }
          const counted = right[at]
          if (!counted) continue
          if (answer.from.length > 1) several++
          // "Open" and "open " are one line, and the answer says so
          const together = answer.notes.flatMap((note) => note.match(/^"(\w+)" of .* in several ways of writing/)?.[1] ?? [])
          if (together.length > 0) alike++
          const shownAs = (anyLetters: boolean) => (row: readonly (string | null)[]): string => {
            const one = JSON.stringify(row.slice(0, keys.length).map((value, place) => (together.includes(keys[place]!.split('.').at(-1)!) ? (value?.trim().toLowerCase() ?? null) : value)))
            return anyLetters ? one.toLowerCase() : one
          }
          // a system in which capitals do not count may show another way of writing than the one database. Where both show the same, "DE" and "de" stay two lines
          const isSame = new Set(answer.rows.map(shownAs(false))).symmetricDifference(new Set(counted.rows.map(shownAs(false)))).size === 0
          const shown = shownAs(isAny && !isSame)
          const groups = Map.groupBy(counted.rows, shown)
          if (answer.rows.length === 1 && answer.rows[0]!.slice(keys.length).every((one) => one === null || one === '0')) empty++
          if (counted.more || answer.isCut) continue
          if (answer.rows.length !== (keys.length === 0 ? 1 : groups.size)) { wrong.push({ text, lines: [answer.rows.length, groups.size], got: answer.rows.map((row) => row.slice(0, keys.length)), wanted: [...groups.keys()] }); continue }
          for (const row of answer.rows) {
            const values = (groups.get(shown(row)) ?? []).map((one) => [one[keys.length], Number(one[keys.length + 1])] as const)
            const there = values.flatMap(([value, many]) => (value === null || value === undefined ? [] : [[Number(value), many] as const]))
            const [middle, nine, sum, n] = [placeOf(there, 0.5), placeOf(there, 0.9), there.length === 0 ? null : there.reduce((all, [value, many]) => all + value * many, 0), values.reduce((all, [, many]) => all + many, 0)]
            const [m, p, t, c] = row.slice(keys.length)
            const isSum = near(t!, sum) || (Number(t ?? 0) === 0 && !sum)
            if (!near(m!, middle) || !near(p!, nine) || !isSum || Number(c) !== n) { wrong.push({ text, got: row, wanted: [middle, nine, sum, n] }); break }
          }
        }
      }
      await Promise.all(Array.from({ length: AT_ONCE }, work))
      console.log(`[chance] ${title}, the middle one: ${found.length} questions, ${several} of several sources, ${alike} with several ways of writing in one line, ${empty} of nothing, ${wrong.length} wrong`, [...refused])
      expect(wrong.slice(0, 6)).toEqual([])
      expect(several).toBeGreaterThan(QUESTIONS / 5)
    }, Math.max(120_000, QUESTIONS * 2_000))
  })
}

middles('three PostgreSQL', async () => ({ crm: await postgresShop(), support: await postgresShop(), close: async () => undefined }))
for (const [title, open] of TWO_APPS) middles(title, open)
