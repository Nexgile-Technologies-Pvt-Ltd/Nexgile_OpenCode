/** Entries go out of the map, with what hangs on them (GRF-2). What can be without them goes on without them; what cannot goes too, and what hangs on that. */
import { type Content, groupOf, idIn, keyOf, type MapText, type MapTexts, partsOf, textOf, withField } from './types.ts'
import { Draft, type Plan, type Why } from './plan.ts'
import { compareNumber, hasFields, withoutParts } from './parts.ts'
import { examplesWith, fieldsOfNumber, fieldsOfSides, followCurrencies, followNumbers, followReads, namesInCall, sidesOf, type Use, usesOf } from './uses.ts'

/** The entry without the name of one that goes, or null when it cannot be without it. */
function withoutName({ text: { kind, content }, field, to }: Use, goes: ReadonlySet<string>): Content | null {
  if (kind === 'word') return withField(content, 'stands_for', undefined)
  // a lookup gives what its call reads, whatever object that is
  if (kind === 'read' && field === 'object') return withField(content, 'object', undefined)
  if (kind === 'read') {
    const call = groupOf(content.call)
    const question = namesInCall(content, 'question').filter((id) => !goes.has(`object/${id}`))
    const things = namesInCall(content, 'things').filter((id) => !goes.has(`thing/${id}`))
    if (question.length + things.length === 0) return null
    return { ...content, call: { ...withField(call, 'things', things.length > 0 ? things : undefined), question } }
  }
  if (kind !== 'thing') return null
  const names = partsOf(content).filter(([, part]) => `object/${textOf(part.object)}` === to).map(([name]) => name)
  const rest = withoutParts(content, names)
  const left = partsOf(rest).map(([name]) => name)
  if (left.length === 0) return null
  if (left.length === 1) return withField(withField(rest, 'leading', undefined), 'leads', undefined)
  return textOf(rest.leading) === '' ? { ...rest, leading: left[0] } : rest
}

export function takeOut(map: MapTexts, keys: readonly string[]): Plan {
  const draft = new Draft(map, {})
  const named = keys.filter((key) => map.has(key))
  for (const key of named) draft.out(key)
  const said = new Map<string, MapText>()
  const why = new Map<string, Why>()
  for (let news: readonly string[] = named; news.length > 0;) {
    const goes = new Set(news)
    const next: string[] = []
    const now: MapTexts = new Map([...map.keys()].flatMap((key) => { const text = draft.now(key); return text ? [[key, text] as const] : [] }))
    for (const use of usesOf(now, goes, map)) {
      const key = keyOf(use.text)
      const text = draft.now(key)
      // an object names only the tables with the currencies of its amounts
      if (!text || text.kind === 'object') continue
      const content = withoutName({ ...use, text }, goes)
      if (content === null) { draft.out(key); next.push(key); said.delete(key); why.set(key, 'needs_it') } else { draft.put({ ...text, content }); said.set(key, text) }
      if (content === null || text.kind !== 'thing') continue
      // what was there for a field that no part has any more
      for (const { text: user } of usesOf(now, new Set([key]), map)) {
        const fields = user.kind === 'link' ? fieldsOfSides(user, sidesOf(user, key)) : user.kind === 'number' ? (fieldsOfNumber(user, key) ?? []) : []
        if (draft.isOut(keyOf(user)) || hasFields(map, content, fields)) continue
        draft.out(keyOf(user))
        next.push(keyOf(user))
        why.set(keyOf(user), 'no_field')
      }
    }
    for (const key of next) { const text = map.get(key)!; draft.say(text, { becomes: 'out', choice: 'out', why: why.get(key)! }) }
    next.push(...followCurrencies(map, draft))
    news = next
  }
  for (const key of said.keys()) {
    const text = map.get(key)!
    const after = draft.now(key)!
    draft.say(text, { becomes: 'changes', choice: 'stays', why: 'without_it' })
    if (text.kind !== 'thing') continue
    for (const { text: number } of usesOf(map, new Set([key])).filter((use) => use.text.kind === 'number' && !draft.isOut(keyOf(use.text)))) {
      const is = compareNumber({ map, thing: text.content }, { map, thing: after.content }, fieldsOfNumber(number, key))
      draft.say(number, { becomes: is === 'same' ? 'same' : 'changes', choice: 'stays', ...(is !== 'same' && { why: is }) })
    }
  }
  const gone = new Set(draft.plan().out.map(idIn))
  for (const text of examplesWith(map, gone)) if (!draft.isOut(keyOf(text))) draft.say(text, { becomes: 'unused', choice: 'stays', why: 'in_its_query' })
  followNumbers(map, draft)
  followReads(map, draft)
  return draft.plan()
}
