/**
 * What the code of the company map has to keep to, so that nobody adds a second door (CMP-1, docs/security/company-map.md: C1, C4, S1). It reads the source of the platform: a new way to
 * write into the map, to read its tables or to approve has to come through the functions that ask for the person and for what they may see, or this test names it.
 */
import { expect, test } from 'bun:test'
import { join, relative } from 'node:path'
import { COMPANY_MAP_ROUTES } from '@nexgile/platform-client'

const SRC = join(import.meta.dir, '..', '..')
const files = new Map(
  [...new Bun.Glob('**/*.ts').scanSync(SRC)].filter((path) => !path.includes('__tests__')).map((path) => [path.replaceAll('\\', '/'), path] as const),
)
const sourceOf = async (path: string) => (await Bun.file(join(SRC, path)).text()).replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/^\s*\/\/.*$/gm, '')
const code = new Map(await Promise.all([...files.keys()].map(async (path) => [path, await sourceOf(path)] as const)))
const having = (what: RegExp, among: RegExp = /./): string[] => [...code].filter(([path, text]) => among.test(path) && what.test(text)).map(([path]) => path).sort()
/** The body of a function that stands at the first column. */
const bodyOf = (path: string, name: string): string => {
  const body = new RegExp(`^(?:export )?(?:async )?function ${name}\\b[\\s\\S]*?^\\}`, 'm').exec(code.get(path)!)?.[0]
  if (!body) throw new Error(`${relative('.', path)} has no function ${name}`)
  return body
}

test('the tables of the map are written in one file, and read by few', () => {
  expect(having(/(?:insert into|update|delete from)\s+company_map(?:s|_(?:entries|texts|versions|decisions))\b/i)).toEqual(['company-map/store.ts'])
  // whoever deletes, exports or removes what an organisation has names them too
  expect(having(/`company_map_(?:entries|texts)`|\b(?:from|join)\s+company_map_(?:entries|texts|versions|decisions)\b/, /^company-map\//)).toEqual(['company-map/access.ts', 'company-map/counting.ts', 'company-map/privacy.ts', 'company-map/store.ts'])
  expect(having(/\b(?:from|join)\s+company_map_(?:entries|texts|versions|decisions)\b/i, /^(?!company-map\/)/)).toEqual(['knowledge/removal/places.ts'])
})

test('the one function that makes a text count is called from one place, which needs somebody who is signed in, or stops an entry', () => {
  expect(having(/\bcountFrom\(/)).toEqual(['company-map/service.ts', 'company-map/store.ts'])
  const service = code.get('company-map/service.ts')!
  expect([...service.matchAll(/\bcountFrom\(/g)].length).toBe(1)
  expect(bodyOf('company-map/service.ts', 'put')).toContain('countFrom(')
  const calls = [...service.matchAll(/\bput\(now\b/g)].length
  expect([calls, bodyOf('company-map/service.ts', 'settle').includes('put('), bodyOf('company-map/service.ts', 'outdate').includes('put(')]).toEqual([2, true, true])
  // a program writes no text of its own: what it gives on is the text that counted, as outdated
  expect([...bodyOf('company-map/service.ts', 'outdate').matchAll(/outcomes\.push\((.*)/g)].map(([, what]) => what!.startsWith('await outdated('))).toEqual([true])
  expect(bodyOf('company-map/service.ts', 'settle')).toMatch(/^async function settle\(person: SignedIn,/)
  expect(having(/new SignedIn\(/)).toEqual(['company-map/people.ts'])
  expect(having(/SignedIn\.of\(/)).toEqual(['company-map/routes.ts'])
})

test('every route that decides is for a person with a session, and a new one that is not says why', () => {
  const routes = Object.values(COMPANY_MAP_ROUTES)
  const forTokens = routes.filter(({ method, auth }) => method !== 'GET' && auth !== 'session').map(({ id }) => id)
  // drafts come from programs, and are drafts whatever they say; a try changes nothing
  expect(forTokens.sort()).toEqual(['companyMap.drafts', 'companyMap.try'])
  const text = code.get('company-map/routes.ts')!
  for (const { id, method, auth } of routes) {
    const handler = text.slice(text.indexOf(`'${id}':`)).split(/\n {4}'companyMap\./)[0]!
    if (method !== 'GET' && auth === 'session' && id !== 'companyMap.compare') expect([id, /\bdeciderOf\(ctx\)/.test(handler)]).toEqual([id, true])
    // and nobody hands the rights of somebody else on
    expect([id, /\b(?:viewerOf|deciderOf|SignedIn\.of)\(ctx\)/.test(handler)]).toEqual([id, true])
  }
})

test('each read for somebody asks what they may see', () => {
  const store = code.get('company-map/store.ts')!
  // functions that take no `open` read for a decision, which asks with `isOpen` before anything is said
  const without = [...store.matchAll(/^export (?:async )?function (\w+)\(([\s\S]*?)\): /gm)].filter(([, , takes]) => !/\b(?:open|viewer)\b/.test(takes!)).map(([, name]) => name!)
  expect(without.sort()).toEqual(['approvalsOf', 'approvedSince', 'countEntries', 'countFrom', 'endWrite', 'idsOf', 'insertDecisions', 'lockMap', 'readHead', 'setArea', 'setPeopleForFinal', 'touch', 'writeAbout', 'writeEntries'])
})
