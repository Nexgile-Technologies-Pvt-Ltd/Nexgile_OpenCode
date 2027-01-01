/** Mistakes put into the memory service of the guide (docs/agents/own-memory-service.md): the check has to find each one. */
import type { Change } from '../../../../../infra/dev/own-memory-example.ts'

/** Mistakes that somebody could make, each with what the check says about it: the ids of the lines that are wrong. */
export const MISTAKES: ReadonlyArray<{ name: string; changes: readonly Change[]; wrong: string[] }> = [
  { name: 'takes any key', changes: [[`  if (!timingSafeEqual(digest(request.headers.authorization ?? ''), digest(\`Bearer \${MEMORY_KEY}\`))) return [401]\n`, '']], wrong: ['wrong_key', 'no_key'] },
  { name: 'looks at the key only when something is changed', changes: [['  if (!timingSafeEqual(', "  if (request.method !== 'GET' && !timingSafeEqual("]], wrong: ['wrong_key', 'no_key'] },
  { name: 'does the work before it says that the key is wrong', changes: [["  if (!timingSafeEqual(digest(request.headers.authorization ?? ''), digest(`Bearer ${MEMORY_KEY}`))) return [401]\n", ''], ['  return call({ area, id, query, body: text === \'\' ? {} : JSON.parse(text) })', '  const done = call({ area, id, query, body: text === \'\' ? {} : JSON.parse(text) })\n  return request.headers.authorization === `Bearer ${MEMORY_KEY}` ? done : [401]']], wrong: ['wrong_key', 'no_key'] },
  { name: 'shows everybody the list of everybody', changes: [["within(area, query.get('owner'), query.get('memory'))", 'within(area)']], wrong: ['owners'] },
  { name: 'finds in the entries of every owner', changes: [['within(area, owner, memory).map(', 'within(area).map(']], wrong: ['owners'] },
  { name: 'does not hold two areas apart', changes: [['one.area === area && (!owner', '(!owner']], wrong: ['areas'] },
  { name: 'shows an entry of one area in another one', changes: [["if (id) return one?.area === area ? [200, one] : [404]", 'if (id) return one ? [200, one] : [404]']], wrong: ['areas'] },
  { name: 'takes blanks out of a text', changes: [['.set(id, { id, area, key, owner, memory, text, until })', ".set(id, { id, area, key, owner, memory, text: text.replace(/\\s+/g, ' '), until })"]], wrong: ['text'] },
  { name: 'cuts a long text', changes: [['.set(id, { id, area, key, owner, memory, text, until })', '.set(id, { id, area, key, owner, memory, text: text.slice(0, 1_000), until })']], wrong: ['text'] },
  { name: 'keeps an entry twice that was sent twice', changes: [['within(area, owner).find((one) => one.key === key)?.id ?? randomUUID()', 'randomUUID()']], wrong: ['twice'] },
  { name: 'does not change the text', changes: [['{ ...one, text, until }', '{ ...one, until }']], wrong: ['change'] },
  { name: 'says that it has deleted, and keeps it', changes: [['    save(new Map([...entries].filter(([other]) => other !== id)))\n', '']], wrong: ['delete'] },
  { name: 'answers 500 for what is not there', changes: [["if (id) return one?.area === area ? [200, one] : [404]", 'if (id) return one?.area === area ? [200, one] : [500]']], wrong: ['read'] },
  { name: 'does not show one entry by its id', changes: [["if (id) return one?.area === area ? [200, one] : [404]", 'if (id) return [501]']], wrong: ['read'] },
  { name: 'forgets only one entry of an owner', changes: [['one.area !== area || one.owner !== owner', 'one !== within(area, owner)[0]']], wrong: ['forget'] },
  { name: 'forgets every owner with the one', changes: [['one.area !== area || one.owner !== owner', 'one.area !== area']], wrong: ['forget'] },
  { name: 'does not say that there are more pages', changes: [['next: from + PAGE < all.length ? String(from + PAGE) : null', 'next: null']], wrong: ['pages'] },
  { name: 'gives the same page again and again', changes: [["Number(query.get('after') ?? 0)", '0']], wrong: ['pages'] },
  { name: 'gives more than it was asked for', changes: [['.slice(0, most)', '']], wrong: ['find'] },
  { name: 'calls a field otherwise', changes: [['return [201, { id }]', 'return [201, { entry_id: id }]']], wrong: ['write'] },
  { name: 'answers 404 for the list of somebody of whom nothing is there', changes: [["    return [200, { entries: all.slice(from, from + PAGE)", "    if (all.length === 0) return [404]\n    return [200, { entries: all.slice(from, from + PAGE)"]], wrong: ['list'] },
  { name: 'needs three seconds for each answer', changes: [['  answer(request).catch(', '  new Promise((done) => setTimeout(done, 3_000)).then(() => answer(request)).catch(']], wrong: ['time'] },
]
