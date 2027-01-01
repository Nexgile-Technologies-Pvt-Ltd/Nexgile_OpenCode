/**
 * 1,000 chains of changes made by chance (GRF-2): whatever somebody draws, joins, splits, names, takes out and takes back, no map is broken, back and forward end where they were,
 * and a number whose line says that it gives the same gives the same. `CHAINS=10000` for a longer run.
 */
import { describe, expect, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import type { Choice, Effect, Plan } from '../plan.ts'
import { join, joined } from '../join.ts'
import { halves, split } from '../split.ts'
import { takeOut } from '../take-out.ts'
import { joinStep, make, newId, rename, splitStep, takeOutStep } from '../steps.ts'
import { groupOf, keyOf, type MapText, type MapTexts, partsOf, type Step, textOf, titleOf } from '../types.ts'
import { keyNamesOf, withoutParts } from '../parts.ts'
import { usesIn } from '../uses.ts'
import { apply, done, inForce, isWork, mapAfter, netOf, NO_WORK, redo, undo, type Work } from '../work.ts'
import { chance, COMPANY, inputsOf, packageOf, text, TWO_THINGS } from './made-up.ts'

const CHAINS = Math.max(1, Number(process.env.CHAINS ?? 1_000))
type Luck = ReturnType<typeof chance>
/** What a person has to decide, and is told of on the page: whether two keys are alike, which source counts, two words that are the same, and which sources a lookup asks. */
const DECISIONS = new Set(['LEADING_PART_NOT_ASKED', 'KEYS_NOT_ALIKE', 'NOBODY_LEADS', 'NOBODY_DECIDED', 'SAME_WORD', 'SAME_TITLE'])

const boxes = (map: MapTexts): MapText[] => [...map.values()].filter(({ kind }) => kind === 'object' || kind === 'thing')
const chosen = (luck: Luck, { effects }: Plan): Record<string, Choice> => Object.fromEntries(effects.flatMap(({ key, choices }) => (luck.is(0.4) ? [[key, luck.one(choices)] as const] : [])))

/** A number that is said to give the same gives the same. */
const held = new Map<string, number>()
function numbersHold(before: MapTexts, after: MapTexts, effects: readonly Effect[], what: string): void {
  const said = new Map(effects.map((effect) => [effect.key, effect]))
  for (const number of before.values()) {
    if (number.kind !== 'number') continue
    const key = keyOf(number)
    const now = after.get(key)
    const effect = said.get(key)
    if (!now || effect?.becomes === 'changes') continue
    const inputs = inputsOf(before, number)
    if (inputs !== '[]') held.set(effect?.choice ?? 'nothing', (held.get(effect?.choice ?? 'nothing') ?? 0) + 1)
    if (inputs !== inputsOf(after, now)) throw new Error(`${what}: ${key} gives something else, and the page says "${effect?.becomes ?? 'nothing'}"`)
  }
}

/** One thing that a person can do with this map, or null when this one is not possible. */
function anyStep(map: MapTexts, luck: Luck, id: string): Step | null {
  const all = [...map.values()]
  const [one, other] = [luck.one(boxes(map)), luck.one(boxes(map))]
  if (!one || !other) return null
  const title = `${luck.one(['Customer', 'Order', 'Plant', 'Größe', 'Kunde', '顧客', 'A <b>name</b>'])} ${luck.next(9)}`
  switch (luck.next(8)) {
    case 0:
    case 1: {
      const [into, from] = [keyOf(one), keyOf(other)]
      const both = joined(map, { into, from })
      if (typeof both === 'string') return null
      const names = partsOf(both.content).map(([name]) => name)
      if (names.length > 8) return null
      // what a person changes in the form before they join
      let content: Record<string, unknown> = { ...both.content, ...(luck.is(0.3) && { leading: luck.one(names) }), ...(luck.is(0.3) && { leads: undefined }), title: luck.is(0.5) ? title : both.content.title }
      const [name, part] = luck.one(partsOf(content))
      const own = luck.one(Object.keys(groupOf(map.get(`object/${textOf(part.object)}`)?.content.fields)))
      if (luck.is(0.2) && own && !keyNamesOf(part).includes(own)) content = { ...content, in: { ...groupOf(content.in), [name]: { ...part, fields: { ...Object.fromEntries(Object.entries(groupOf(part.fields)).filter(([, field]) => field !== own)), [`other_${own}`]: own } } } }
      if (luck.is(0.1) && names.length > 2) content = withoutParts(content, [name])
      if (partsOf(content).length > 1 && !content.leading) content = { ...content, leading: partsOf(content)[0]![0] }
      const thing = text('thing', both.into ? textOf(content.id) : newId(map, 'thing', textOf(content.title)), content)
      const plan = join(map, { into, from, thing })
      const choices = chosen(luck, plan)
      const last = join(map, { into, from, thing, choices })
      numbersHold(map, apply(map, [last]), last.effects, `join ${from} into ${into}`)
      return joinStep(map, { into, from, thing, choices }, id)
    }
    case 2:
    case 3: {
      const thing = luck.one(all.filter(({ kind, content }) => kind === 'thing' && partsOf(content).length > 1))
      if (!thing) return null
      const two = halves(map, { thing: keyOf(thing), parts: luck.some(partsOf(thing.content).map(([name]) => name)) })
      if (typeof two === 'string') return null
      const given = { thing: keyOf(thing), stays: { ...thing, content: two.stays }, goes: text('thing', newId(map, 'thing', title), { ...two.goes, title }) }
      const choices = chosen(luck, split(map, given))
      const last = split(map, { ...given, choices })
      numbersHold(map, apply(map, [last]), last.effects, `split ${keyOf(thing)}`)
      return splitStep(map, { ...given, choices }, id)
    }
    case 4: {
      const key = keyOf(luck.one(all))
      const plan = takeOut(map, [key])
      numbersHold(map, apply(map, [plan]), plan.effects, `take out ${key}`)
      return takeOutStep(map, key, id)
    }
    case 5: {
      const text = luck.one(all)
      // the same name again is no step
      return titleOf(text) === title ? null : rename(map, keyOf(text), title, id)
    }
    case 6: {
      const fields = (box: MapText) => Object.keys(groupOf(box.content.fields))
      if (one.kind !== 'object' || fields(one).length === 0) return null
      const to = other.kind === 'thing' ? { thing: other.id } : { object: other.id, fields: [luck.one(fields(other))] }
      return make(map, text('link', newId(map, 'link', title), { title, from: { object: one.id, fields: [luck.one(fields(one))] }, to, many: luck.one(['from', 'to', 'both', 'none']) }), id)
    }
    default: {
      const thing = luck.one(all.filter(({ kind }) => kind === 'thing'))
      if (!thing) return null
      const field = partsOf(thing.content).flatMap(([, part]) => Object.keys(groupOf(map.get(`object/${textOf(part.object)}`)?.content.fields)).filter((own) => Object.keys(groupOf(part.fields)).length === 0 && own !== part.key))[0]
      if (luck.is(0.5) || !field) return make(map, text('word', newId(map, 'word', title), { title, description: 'Made up.', stands_for: { thing: thing.id } }), id)
      return make(map, text('number', newId(map, 'number', title), { title, thing: thing.id, formula: `count_different(${field})` }), id)
    }
  }
}

const sameMap = (one: MapTexts, other: MapTexts): boolean => one.size === other.size && [...one].every(([key, said]) => JSON.stringify(said) === JSON.stringify(other.get(key)))
const namesThatAreGone = (map: MapTexts): string[] => [...map.values()].flatMap((said) => usesIn(said, map).filter(({ to }) => !map.has(to)).map(({ field, to }) => `${keyOf(said)} ${field} ${to}`))

describe('changes made by chance', () => {
  test(`${CHAINS} chains break no map, and back and forward end where they were`, () => {
    const kinds = new Map<string, number>()
    const broken: string[] = []
    for (let chain = 0; chain < CHAINS; chain++) {
      const luck = chance(chain * 7919 + 1)
      const START = chain % 3 === 0 ? COMPANY : TWO_THINGS
      let work: Work = NO_WORK
      for (let turn = 0; turn < 3 + luck.next(8); turn++) {
        if (luck.is(0.15)) { work = undo(work); continue }
        if (luck.is(0.1)) { work = redo(work); continue }
        const step = anyStep(mapAfter(START, work), luck, `${chain}.${turn}`)
        if (step) { work = done(work, step); kinds.set(step.what.do, (kinds.get(step.what.do) ?? 0) + 1) }
      }
      const map = mapAfter(START, work)
      broken.push(...namesThatAreGone(map).map((one) => `${chain}: ${one}`))
      // a package is a slow thing to look at, so it is every fourth one
      if (chain % 4 === 0) broken.push(...checkPackage(packageOf(map)).findings.filter(({ severity, code }) => severity === 'error' && !DECISIONS.has(code)).map(({ code, file, message }) => `${chain}: ${code} ${file} ${message}`))
      let back = work
      while (back.at > 0) back = undo(back)
      let forward = back
      for (let at = 0; at < work.at; at++) forward = redo(forward)
      if (!sameMap(mapAfter(START, back), START) || !sameMap(mapAfter(START, forward), map)) broken.push(`${chain}: back and forward end somewhere else`)
      // what the browser keeps is the same work
      const kept: unknown = JSON.parse(JSON.stringify(work))
      if (!isWork(kept) || !sameMap(mapAfter(START, kept), map)) broken.push(`${chain}: what was kept is something else`)
      // what goes to the server makes the same map of it
      const net = netOf(START, work)
      if (!sameMap(apply(START, [{ put: net.flatMap(({ after }) => after ?? []), out: net.flatMap(({ key, after }) => (after ? [] : [key])) }]), map) && inForce(work).length > 0) {
        const other = apply(START, [{ put: net.flatMap(({ after }) => after ?? []), out: net.flatMap(({ key, after }) => (after ? [] : [key])) }])
        if ([...map.keys()].sort().join() !== [...other.keys()].sort().join()) broken.push(`${chain}: the sum of the steps is another map`)
      }
    }
    expect(broken.slice(0, 20)).toEqual([])
    // each kind of step happened often
    expect(Object.fromEntries([...kinds].filter(([, count]) => count < CHAINS / 20))).toEqual({})
    // and each of the ways of a number was held against rows often enough
    expect(Object.fromEntries(['stays', 'keeps', 'follows', 'nothing'].map((way) => [way, (held.get(way) ?? 0) > CHAINS / 200]))).toEqual({ stays: true, keeps: true, follows: true, nothing: true })
    expect([...kinds.keys()].sort()).toEqual(['join', 'link', 'make', 'rename', 'split', 'take_out'])
  }, 300_000)

  test('20 steps back and 20 forward end in the same map', () => {
    const luck = chance(20)
    let work: Work = NO_WORK
    for (let turn = 0; work.at < 20; turn++) { const step = anyStep(mapAfter(COMPANY, work), luck, String(turn)); if (step) work = done(work, step) }
    const maps = [mapAfter(COMPANY, work)]
    let back = work
    for (let at = 0; at < 20; at++) { back = undo(back); maps.push(mapAfter(COMPANY, back)) }
    expect(sameMap(maps.at(-1)!, COMPANY)).toBe(true)
    for (let at = 19; at >= 0; at--) { back = redo(back); expect([at, sameMap(mapAfter(COMPANY, back), maps[at]!)]).toEqual([at, true]) }
    expect(back).toEqual(work)
  })
})
