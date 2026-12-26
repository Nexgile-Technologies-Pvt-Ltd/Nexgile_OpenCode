/** Several rules can stand in one sentence. In whatever order a model finds them, and whatever is new beside them, each one keeps its entry. */
import { expect, test } from 'bun:test'
import type { Source } from '@nexgile/agent-spec/schema'
import { changeContent, EMPTY_MAP, mergeDrafts, removeEntry, type Actor, type BusinessMap, type Find } from '../index.ts'

const MACHINE = { kind: 'program', name: 'from-documents' } as const
const TOM: Actor = { kind: 'person', id: 'person:tom@acme.test', roles: [] }
const AT = '2026-12-26T00:00:00Z'

interface Rule { id: string; place: number; words: string }
const find = ({ id, place, words }: Rule): Find => ({ kind: 'rule', content: { id, title: id, description: words, source: { kind: 'document', ref: 'refunds.txt', place: 'page 1', quote: `Sentence ${place}.` } satisfies Source } })
const merge = (map: BusinessMap, rules: readonly Rule[]) => mergeDrafts(map, rules.map(find), MACHINE, AT)

test('a new rule that is found before the known one of the same sentence gets an entry of its own', async () => {
  const [limit, answer] = [{ id: 'limit', place: 1, words: 'up to 500' }, { id: 'answer-in-two-days', place: 1, words: 'two days' }]
  const { map } = await merge(EMPTY_MAP, [limit])
  for (const known of [limit, { ...limit, words: 'up to 600' }]) {
    const { map: next, report } = await merge(map, [answer, known])
    expect(report.placed).toEqual(['rule/answer-in-two-days', 'rule/limit'])
    expect(next.entries.map(({ content }) => [content.id, content['description']])).toEqual([['limit', known.words], ['answer-in-two-days', 'two days']])
  }
  // what a person took out stays out, and the new one is no answer to it
  const gone = removeEntry(map, 'rule', 'limit', TOM, AT)
  if (!gone.ok) throw new Error(gone.message)
  expect((await merge(gone.map, [answer, limit])).report).toMatchObject({ added: ['rule/answer-in-two-days'], stayRemoved: ['rule/limit'] })
  // alone at the place, it is the known one with a new title
  expect((await merge(map, [answer])).report).toMatchObject({ added: [], updated: ['rule/limit'] })
})

/** The same numbers for the same seed. */
function randomFrom(seed: number) {
  let state = seed
  const below = (n: number): number => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return Math.floor((((state >>> 8) & 0xffffff) / 0x1000000) * n) }
  return { below, shuffle: <T>(list: readonly T[]): T[] => { const left = [...list]; return list.map(() => left.splice(below(left.length), 1)[0]!) } }
}

test('in any order, with rules that come, go and change, a rule keeps its entry, and what a person did stays', async () => {
  for (let seed = 1; seed <= 400; seed++) {
    const { below, shuffle } = randomFrom(seed)
    const rules: Rule[] = Array.from({ length: 2 + below(6) }, (_, n) => ({ id: `rule-${'abcdef'[n % 4 === 3 ? n - 3 : n % 6]!}${n > 5 ? '-x' : ''}`, place: below(3), words: `first words ${n}` })).filter((one, n, all) => all.findIndex(({ id }) => id === one.id) === n)
    let map = EMPTY_MAP
    /** The entry of each rule that has its own: a rule that is alone at a place where another one was before counts as that one with a new title. */
    const placed = new Map<string, string | null>()
    const written = new Map<string, string>()
    const takenOut = new Set<string>()
    for (let round = 0; round < 5; round++) {
      for (const rule of rules) if (below(6) === 0) rule.words = `other words ${seed} ${round}`
      const list = shuffle(rules.filter(() => below(4) > 0))
      const { map: next, report } = await merge(map, list)
      const where = `seed ${seed}, round ${round}`
      const entries = report.placed.filter((one) => one !== null)
      expect([where, new Set(entries).size]).toEqual([where, entries.length])
      for (const [index, { id }] of list.entries()) {
        if (placed.has(id)) expect([where, id, report.placed[index]!]).toEqual([where, id, placed.get(id)!])
        else if (report.placed[index] === `rule/${id}`) placed.set(id, report.placed[index])
      }
      for (const [id, at] of placed) if (!list.some((one) => one.id === id) && (at === null || entries.includes(at))) placed.delete(id)
      const contents = new Map(next.entries.map(({ content }) => [`rule/${content.id}`, content['description']]))
      for (const [key, words] of written) if (!takenOut.has(key)) expect([where, key, contents.get(key)]).toEqual([where, key, words])
      for (const key of takenOut) expect([where, contents.has(key)]).toEqual([where, false])
      // the same again, in another order, is no news
      const again = await merge(next, shuffle(list))
      expect([where, again.report.added, again.report.updated, again.report.proposed]).toEqual([where, [], [], []])
      map = next
      const entry = map.entries[below(map.entries.length + 1)]
      if (!entry) continue
      const key = `rule/${entry.content.id}`
      if (below(4) === 0) {
        const gone = removeEntry(map, 'rule', entry.content.id, TOM, AT)
        if (!gone.ok) throw new Error(gone.message)
        map = gone.map
        takenOut.add(key)
        for (const [id, at] of placed) if (at === key) placed.set(id, null)
      } else {
        const words = `the words of a person ${round}`
        const changed = changeContent(entry, { ...entry.content, description: words }, TOM, AT)
        if (!changed.ok) throw new Error(changed.message)
        map = { ...map, entries: map.entries.map((one) => (one === entry ? changed.entry : one)) }
        written.set(key, words)
      }
    }
  }
})
