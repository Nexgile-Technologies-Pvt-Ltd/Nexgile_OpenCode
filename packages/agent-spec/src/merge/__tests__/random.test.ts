/** Random changes of a workflow by two people: what both wrote is in the result, or there is a conflict about exactly what both changed. */
import { describe, expect, test } from 'bun:test'
import { isMap, isSeq, parse, parseDocument, type YAMLMap, type YAMLSeq } from 'yaml'
import { joinOrAsk, joinTexts } from '../index.ts'

/** A small generator with a fixed seed (mulberry32). */
function random(seed: number) {
  let a = seed
  const next = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { below: (n: number) => Math.floor(next() * n) }
}

const FIELDS = ['title', 'after', 'retry', 'when'] as const
const step = (id: string) => `  # Comment of ${id}\n  - id: ${id}\n    title: Title of ${id}   # beside ${id}\n    after: [start]\n    retry: { attempts: 1, wait: 5s }\n    when: |\n      a == 1\n\n      b == 2\n`
const workflow = (steps: number) => `id: w\n\nsteps:\n${Array.from({ length: steps }, (_, i) => step(`s${i}`)).join('\n')}\n# the end\n`

interface Edit {
  place: string
  run(steps: YAMLSeq<YAMLMap>, side: string): void
}

const find = (steps: YAMLSeq<YAMLMap>, id: string) => steps.items.findIndex(item => item.get('id') === id)

function edits(rand: ReturnType<typeof random>, count: number, steps: number): Edit[] {
  return Array.from({ length: count }, (): Edit => {
    const id = `s${rand.below(steps)}`
    const kind = rand.below(8)
    if (kind === 0) return { place: id, run: list => void (find(list, id) >= 0 && list.items.splice(find(list, id), 1)) }
    const field = FIELDS[rand.below(FIELDS.length)]!
    const value = rand.below(1_000)
    return {
      place: `${id}.${field}`,
      run: (list, side) => {
        const at = find(list, id)
        if (at >= 0) list.items[at]!.set(field, field === 'after' ? [`${side}${value}`] : field === 'retry' ? { attempts: value } : `${side}${value}`)
      },
    }
  })
}

function apply(source: string, side: string, list: Edit[]): string {
  const doc = parseDocument(source)
  const steps = doc.get('steps') as YAMLSeq<YAMLMap>
  if (!isSeq(steps) || !steps.items.every(isMap)) throw new Error('no steps')
  for (const edit of list) edit.run(steps, side)
  return doc.toString({ lineWidth: 0 })
}

type Steps = Record<string, Record<string, unknown>>
const stepsOf = (text: string): Steps => Object.fromEntries((parse(text).steps as { id: string }[]).map(item => [item.id, item]))
const touched = (before: Steps, after: Steps): Set<string> => {
  const places = new Set<string>()
  for (const [id, item] of Object.entries(before)) {
    if (!after[id]) places.add(id)
    else for (const field of FIELDS) if (JSON.stringify(item[field]) !== JSON.stringify(after[id][field])) places.add(`${id}.${field}`)
  }
  return places
}
/** The places that both sides changed: the same field to two values, or a step that one side deleted and the other changed. */
function clashes(base: Steps, theirs: Steps, mine: Steps): string[] {
  const [t, m] = [touched(base, theirs), touched(base, mine)]
  const out = new Set<string>()
  for (const place of [...t, ...m]) {
    const [id, field] = place.split('.') as [string, string?]
    if (field === undefined) {
      const other = t.has(id) ? m : t
      if (!(t.has(id) && m.has(id)) && [...other].some(p => p.startsWith(`${id}.`))) out.add(id)
    } else if (t.has(place) && m.has(place) && JSON.stringify(theirs[id]![field]) !== JSON.stringify(mine[id]![field])) out.add(place)
  }
  return [...out].sort()
}

/** What a person is asked: with their own words in every place, and with the other person's in every place, nothing else is lost. 1: everything was asked. */
function askedRight(round: number, source: string, theirText: string, myText: string, expected: string[]): number {
  const { text, places } = joinOrAsk('workflows/w.yaml', source, theirText, myText)
  expect({ round, places: places.length }).not.toEqual({ round, places: 0 })
  let withTheirs = text
  for (const { from, to, theirs } of [...places].reverse()) withTheirs = withTheirs.slice(0, from) + theirs + withTheirs.slice(to)
  if (withTheirs === theirText && text === myText) return 1
  const [base, theirs, mine, before, after] = [source, theirText, myText, text, withTheirs].map(stepsOf) as [Steps, Steps, Steps, Steps, Steps]
  for (const place of new Set([...touched(base, theirs), ...touched(base, mine)])) {
    const [id, field] = place.split('.') as [string, string?]
    const value = (steps: Steps) => JSON.stringify(field === undefined ? steps[id] !== undefined : steps[id]?.[field])
    const inConflict = expected.includes(place) || expected.includes(id)
    const [t, m] = [value(theirs), value(mine)]
    const joined = t === value(base) ? m : t
    expect({ round, place, before: value(before), after: value(after) }).toEqual({ round, place, before: inConflict ? m : joined, after: inConflict ? t : joined })
  }
  return 0
}

describe('600 random pairs of changes', () => {
  test('the result holds what both wrote, and every conflict is a place that both changed', () => {
    const rand = random(20261225)
    let joined = 0
    let refused = 0
    let whole = 0
    for (let round = 0; round < 600; round++) {
      const count = 3 + rand.below(6)
      // Written once by the same writer, so that only the changes differ.
      const source = parseDocument(workflow(count)).toString({ lineWidth: 0 })
      const theirText = apply(source, 't', edits(rand, 1 + rand.below(4), count))
      const myText = apply(source, 'm', edits(rand, 1 + rand.below(4), count))
      const [base, theirs, mine] = [stepsOf(source), stepsOf(theirText), stepsOf(myText)]
      const expected = clashes(base, theirs, mine)
      const result = joinTexts('workflows/w.yaml', source, theirText, myText)
      if ('places' in result) {
        refused++
        expect({ round, places: result.places.map(p => p.path.slice(1).join('.')).sort() }).toEqual({ round, places: expected })
        whole += askedRight(round, source, theirText, myText, expected)
        continue
      }
      joined++
      expect({ round, expected }).toEqual({ round, expected: [] })
      const after = stepsOf(result.text)
      for (const [id, item] of Object.entries(base)) {
        const gone = !theirs[id] || !mine[id]
        expect({ round, id, there: after[id] !== undefined }).toEqual({ round, id, there: !gone })
        if (gone) continue
        expect(result.text).toContain(`# Comment of ${id}\n`)
        for (const field of FIELDS) {
          const [t, m] = [JSON.stringify(theirs[id]![field]), JSON.stringify(mine[id]![field])]
          expect({ round, id, field, value: JSON.stringify(after[id]![field]) }).toEqual({ round, id, field, value: t === JSON.stringify(item[field]) ? m : t })
        }
      }
    }
    // Both kinds really occurred.
    expect(joined).toBeGreaterThan(200)
    expect(refused).toBeGreaterThan(50)
    // Almost always only the places are asked about, and not every difference
    expect(whole).toBeLessThan(refused / 10)
  }, 30_000)
})
