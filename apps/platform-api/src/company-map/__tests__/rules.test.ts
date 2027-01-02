/**
 * What the code of the company map has to keep to, so that nobody adds a second door (CMP-1, docs/security/company-map.md: C1, C4, S1). It reads the source of the platform: a new way to
 * write into the map, to read its tables or to approve has to come through the functions that ask for the person and for what they may see, or this test names it.
 */
import { expect, test } from 'bun:test'
import { join, relative } from 'node:path'
import { COMPANY_MAP_FILE_ROUTES, COMPANY_MAP_HOME_ROUTES, COMPANY_MAP_ROUTES, COMPANY_MAP_VERSION_ROUTES, COMPANY_MODEL_ROUTES, COMPANY_NOTE_ROUTES } from '@nexgile/platform-client'
import { SignedIn } from '../people.ts'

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
  // a document that was deleted takes its sentences out of every text, and changes nothing else (DRF-3)
  expect(having(/(?:insert into|update|delete from)\s+company_map(?:s|_(?:entries|texts|versions|decisions))\b/i)).toEqual(['company-map/papers/forget.ts', 'company-map/store.ts'])
  expect(code.get('company-map/papers/forget.ts')!).not.toMatch(/\bsettle\(|\bcountFrom\(|\bstate\s*=|insert into company_map_(?:entries|texts|decisions)/)
  // whoever deletes, exports or removes what an organisation has names them too, the job of the matches asks whether one still counts, a run of the drafting agent shows how the entries stand that it
  // wrote, and the home in a repository asks which entries say something else than their file (USE-9): both for themselves, and only somebody who may ask every source gets their answer. A number that
  // is watched keeps a digest of what it means, and nothing of the texts themselves (USE-6). A program that takes its own drafts back asks which of them somebody decided on, and leaves those (drafts.ts)
  expect(having(/`company_map_(?:entries|texts)`|\b(?:from|join)\s+company_map_(?:entries|texts|versions|decisions)\b/, /^company-map\//)).toEqual(['company-map/access.ts', 'company-map/counting.ts', 'company-map/drafting/view.ts', 'company-map/drafts.ts', 'company-map/files/home/store.ts', 'company-map/matches/store.ts', 'company-map/notes/store.ts', 'company-map/papers/changes/look.ts', 'company-map/papers/forget.ts', 'company-map/privacy.ts', 'company-map/store.ts', 'company-map/versions/store.ts', 'company-map/watch/store.ts', 'company-map/watched-numbers/store.ts'])
  // the clock asks for the sources with a question about an entry that was written anew since, and gets their numbers alone (CMP-8)
  expect(bodyOf('company-map/watch/store.ts', 'sourcesDue')).toMatch(/Promise<Array<\{ orgId: string; sourceId: string \}>>[\s\S]*company_map_entries/)
  expect(bodyOf('company-map/watched-numbers/store.ts', 'meaningOf')).toMatch(/Promise<string \| null>[\s\S]*company_map_texts[\s\S]*return createHash\(/)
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
  expect(bodyOf('company-map/service.ts', 'settle')).toMatch(/^export async function settle\(person: SignedIn,/)
  expect(having(/\bsettle\(act\.person\b/, /^company-map\//)).toEqual(['company-map/service.ts', 'company-map/versions/back.ts'])
  expect(having(/new SignedIn\(/)).toEqual(['company-map/people.ts'])
  // the tours keep which step of them a person has seen, the picture says who looks at it, and a chat keeps what a word means for one person: they decide nothing in the map
  expect(having(/SignedIn\.of\(/)).toEqual(['company-map/across/words-routes.ts', 'company-map/graph/handlers.ts', 'company-map/quality/handlers.ts', 'company-map/routes.ts', 'company-map/tours.ts', 'company-map/wrong/handlers.ts'])
  expect(code.get('company-map/tours.ts')!).not.toMatch(/\bsettle\(|\bput\(|from '\.\/(?:service|store)/)
  for (const path of ['company-map/across/words-routes.ts', 'company-map/graph/handlers.ts']) expect([path, /\bsettle\(|\bcountFrom\(/.test(code.get(path)!)]).toEqual([path, false])
  // the second one says yes to a version that was approved already, and that came out worse (PRV-2)
  expect(bodyOf('company-map/quality/gate.ts', 'letCount')).toMatch(/^export async function letCount\(person: SignedIn,[\s\S]*?!mayApprove\(looking\.viewer\)\) throw/)
})

test('only a person with a session of their own is somebody who decides', () => {
  const act = (principal: unknown) => () => SignedIn.of({ principal } as Parameters<typeof SignedIn.of>[0])
  expect(act({ kind: 'user', userId: 'u' })().userId).toBe('u')
  // whoever they work for: a program with a token, a service, a job
  for (const kind of ['token', 'service', 'system', 'guest', undefined]) expect(act({ kind, userId: 'u' })).toThrow('Only a person who is signed in')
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

test('a model of another program comes in by a person who is signed in and may write, and nothing of it is a decision', () => {
  const text = code.get('company-map/models/handlers.ts')!
  for (const { id, auth } of Object.values(COMPANY_MODEL_ROUTES)) {
    expect([id, auth]).toEqual([id, 'session'])
    const handler = text.slice(text.indexOf(`'${id}':`)).split(/\n {4}'companyMapModels\./)[0]!
    expect([id, /authz: WRITE(?:_BY_ITSELF)?,/.test(handler), /\b(?:viewerOf|deciderOf)\(ctx\)/.test(handler)]).toEqual([id, true, true])
  }
  expect(having(/\bsettle\(|\bdecision: 'approve'/, /^company-map\/models\//)).toEqual([])
})

test('a note or a term beside the map: a person with a session decides, with the right to approve, and what comes of it is a draft', () => {
  const text = code.get('company-map/notes/handlers.ts')!
  for (const { id, auth, method } of Object.values(COMPANY_NOTE_ROUTES)) {
    expect([id, auth]).toEqual([id, 'session'])
    const handler = text.slice(text.indexOf(`'${id}':`)).split(/\n {4}'companyMapNotes\./)[0]!
    expect([id, new RegExp(method === 'GET' ? /\bviewerOf\(ctx\)/ : /\bdeciderOf\(ctx\)/).test(handler)]).toEqual([id, true])
  }
  const decides = bodyOf('company-map/notes/decide.ts', 'decideNote')
  expect(decides.indexOf("if (!mayApprove(viewer)) throw new AuthzRefusal('company_map.approve'")).toBeGreaterThan(-1)
  expect(decides.indexOf('mayApprove(viewer)')).toBeLessThan(decides.indexOf('held('))
  expect(bodyOf('company-map/notes/decide.ts', 'askWriter')).toContain("if (!mayApprove(viewer) && !mayWrite(viewer)) throw new AuthzRefusal('company_map.write'")
  expect(having(/\bsettle\(|\bcountFrom\(|\bdecision: 'approve'/, /^company-map\/notes\//)).toEqual([])
  // whatever somebody gets of an entry comes through the function that asks what they may see
  expect(having(/\breadEntr(?:y|ies)\(/, /^company-map\/notes\//)).toEqual(['company-map/notes/decide.ts', 'company-map/notes/read.ts'])
})

test('PRV-2: an answer comes out of what counts, and a measurement of a new version out of that one', () => {
  // `countingEntries` knows which version counts. Whoever reads the texts or the newest version by another way would answer out of one that nobody has measured
  // The list of the organisations where a program can ask looks only whether other AI tools may use the map (USE-2)
  expect(having(/\b(?:readHead|readTexts|readEntries)\(/, /^(?:company-map\/ask|data-connections)\//)).toEqual(['company-map/ask/places.ts'])
  expect([...code.get('company-map/ask/places.ts')!.matchAll(/\b(?:readHead|readTexts|readEntries)\(.*/g)].map(([read]) => read)).toEqual(['readHead(tx)).otherTools'])
  // and each of these readers in Ask hands on which version the question is asked with
  const answer = code.get('company-map/ask/answer.ts')!
  for (const [called, ...passes] of answer.matchAll(/\b(?:sourcesFor|mapFor|countingEntries)\((?:[^()]|\([^()]*\))*\)/g)) expect([called, called.includes('q.mapAt'), passes]).toEqual([called, true, []])
  expect([...answer.matchAll(/\bsourcesFor\(/g)].length).toBeGreaterThan(0)
  expect(having(/\b(?:mapFor|countingEntries)\(/, /^company-map\/ask\//)).toEqual(['company-map/ask/sources.ts', 'company-map/ask/what-stands-there.ts'])
  expect(code.get('company-map/ask/sources.ts')!).toContain('mapFor(tx, true, asker.userId, at, asker.readers, mapAt)')
  expect(code.get('company-map/ask/what-stands-there.ts')!).toContain('...(mapAt !== undefined && { at: mapAt })')
})

test('the versions: nobody goes back without the right to approve and a session, and going back takes the way of every decision', () => {
  const routes = Object.values(COMPANY_MAP_VERSION_ROUTES)
  expect(routes.filter(({ method }) => method !== 'GET').map(({ id, auth }) => [id, auth])).toEqual([['companyMapVersions.back', 'session']])
  const text = code.get('company-map/versions/routes.ts')!
  expect(text).toMatch(/'companyMapVersions\.back': \{\s*authz: APPROVE,[\s\S]*?goBack\(env, orgScope\(ctx\)\.tx, deciderOf\(ctx\), body\)/)
  for (const { id, method } of routes) if (method === 'GET') expect([id, new RegExp(`'${id.replaceAll('.', '\\.')}': \\{ authz: READ,.*viewerOf\\(ctx\\)`).test(text)]).toEqual([id, true])
  const back = bodyOf('company-map/versions/back.ts', 'goBack')
  expect(back).toContain("needs(now, 'company_map.approve')")
  expect(back.indexOf("needs(now, 'company_map.approve')")).toBeLessThan(back.indexOf('settle('))
  expect(back).toContain('settle(act.person, now,')
})

test('each read for somebody asks what they may see', () => {
  const store = code.get('company-map/store.ts')!
  // functions that take no `open` read for a decision, which asks with `isOpen` before anything is said
  const without = [...store.matchAll(/^export (?:async )?function (\w+)\(([\s\S]*?)\): /gm)].filter(([, , takes]) => !/\b(?:open|viewer)\b/.test(takes!)).map(([, name]) => name!)
  expect(without.sort()).toEqual(['approvalsOf', 'approvedSince', 'countEntries', 'countFrom', 'endWrite', 'forgetCode', 'headThatCounts', 'idsOf', 'insertDecisions', 'knownContents', 'lockMap', 'readHead', 'setArea', 'setSettings', 'tellUpTo', 'touch', 'wordsOf', 'writeAbout', 'writeEntries'])
  // those of the versions say a moment, the places, or what rests on what, for a caller that looks at who may see it
  const versions = code.get('company-map/versions/store.ts')!
  const unasked = [...versions.matchAll(/^export (?:async )?function (\w+)\(([\s\S]*?)\): /gm)].filter(([, , takes]) => !/\b(?:open|viewer)\b/.test(takes!)).map(([, name]) => name!)
  expect(unasked.sort()).toEqual(['changedAfter', 'changedBy', 'deleteUses', 'lastOfCopies', 'momentsOf', 'namedFrom', 'restsOn', 'sameForProjects', 'toldVersion', 'usedVersions', 'usesOf', 'versionAt', 'versionRow', 'writeCopies', 'writeUse'])
})

test('files come in as drafts by whoever may write, and nothing in them is a decision', () => {
  const text = code.get('company-map/files/routes.ts')!
  for (const { id, method } of Object.values(COMPANY_MAP_FILE_ROUTES)) {
    const handler = text.slice(text.indexOf(`'${id}':`)).split(/\n {4}'companyMapFiles\./)[0]!
    expect([id, new RegExp(`authz: ${method === 'GET' ? 'READ' : 'WRITE'}(?:_ONE)?,`).test(handler)]).toEqual([id, true])
  }
  expect(having(/\b(?:settle|countFrom|lockMapFor)\(|\bdecision: 'approve'|SignedIn/, /^company-map\/files\//)).toEqual([])
  // and whoever sends them is asked for their rights once more when it is written
  expect(bodyOf('company-map/files/bring-in.ts', 'put')).toMatch(/^async function put\([\s\S]*?\{\n {2}const viewer = await by\.viewerNow\(tx\)/)
})

test('the home in a repository: a person chooses it who may approve and may ask every source, and what comes of it is a draft or a pull request', () => {
  const text = code.get('company-map/files/home/routes.ts')!
  for (const { id, auth, method } of Object.values(COMPANY_MAP_HOME_ROUTES)) {
    expect([id, auth]).toEqual([id, 'session'])
    const handler = text.slice(text.indexOf(`'${id}':`)).split(/\n {4}'companyMapHome\./)[0]!
    expect([id, /\bviewerOf\(ctx\)/.test(handler)]).toEqual([id, true])
    // looking now changes nothing by itself
    if (method === 'PUT' || method === 'DELETE') expect([id, /authz: (?:DECIDE|\{ \.\.\.DECIDE,)/.test(handler), /await assertAll\(tx, viewer\)[\s\S]*?await (?:put|delete)Home\(/.test(handler)]).toEqual([id, true, true])
  }
  // and whoever may not ask every source gets no name of it
  expect(bodyOf('company-map/files/home/routes.ts', 'homeFor')).toMatch(/const isAll = \(await openSources\(tx, viewer\)\)\.all\n[\s\S]*?isAll \? await repositoriesByIds/)
  expect(having(/\bmergePullRequest\(|\bapprovePullRequest\(/, /^company-map\//)).toEqual([])
})

/** Who reads the map for an answer, a copy or a page of theirs, and which part of the list of uses says so (CMP-7). */
const READERS: Record<string, string> = {
  'company-map/across/map.ts': 'no place: a question of a chat, and the entries of its answer stand in its own record',
  'company-map/ask/sources.ts': 'no place: the first examples of the page Ask, looked up each time that somebody opens it',
  'company-map/ask/what-stands-there.ts': 'no place: whether a word of the question is explained in the map, looked up for one answer',
  'company-map/drafting/numbers/map.ts': 'no place: the numbers of a draft are tried in a copy of the map, and nothing of it is kept',
  'company-map/kept/number.ts': 'no place: a page is offered a number, and when somebody takes it the page says so (company-map/kept/ask.ts)',
  'company-map/leads/thing.ts': 'no place: the page of a thing shows which system leads today',
  'company-map/leads/view.ts': 'no place: the page of a thing shows its fields and systems as they are today',
  'company-map/notes/decide.ts': 'no place: the decision about a note names an entry, which tells its own writers',
  'company-map/notes/meanings.ts': 'answer',
  'company-map/notes/shown.ts': 'no place: a term of Specs is one from the moment that it belongs to the entry (notes/term-uses.ts)',
  'company-map/notes/view.ts': 'no place: the list of the notes and terms shows each entry as it is now',
  'company-map/matches/env.ts': 'no place: the pairs that are kept belong to the match itself, which is an entry of the map',
  'company-map/wrong/count.ts': 'no place: an answer that somebody called wrong is counted again with what counts today, and nothing of it is kept',
  'company-map/wrong/view.ts': 'no place: what counts today stands beside what the agent proposes for an answer that somebody called wrong',
  'company-map/watched-numbers/clock.ts': 'no place: why a watch has nothing to ask for; the watch itself is one from the moment that it is made (the test below)',
  'specs/map-words/export.ts': 'no place: a file that goes into a repository, written anew by each export',
  'specs/map-words/words.ts': 'no place: a document of Specs is one from what a program reads out of it (specs/map-words/reads.ts)',
  'cowork/chat/data/env.ts': 'no place: the names of numbers say whether a message in Slack or Teams asks for one, and are forgotten with it',
  'mcp/company-map/ask.ts': 'no place: a question of another AI tool, and the entries of its answer stand in its own record',
  'mcp/company-map/find.ts': 'no place: another AI tool looks at what counts today',
  'mcp/company-map/propose.ts': 'no place: what counts today stands beside what another AI tool proposes, which is a draft',
  'studio/company-map/copies.ts': 'no place: what a project holds is in its files, and the save that writes them says it (the test below)',
}
test('every part that works with entries of the map says so, and is in the list "Who uses it"', () => {
  const readers = having(/\b(?:countingEntries|countingForCopies|copiedTexts|seenEntries|seenEntry)\(/, /^(?!company-map\/(?:counting|versions\/|graph\/))/)
  // a new one: call `reportUse` of company-map/versions/uses.ts where its place is made, and write here which part it is, or why it is no place that stays
  expect(readers).toEqual(Object.keys(READERS).sort())
  for (const [path, part] of Object.entries(READERS)) if (!part.startsWith('no place: ')) expect([path, new RegExp(`reportUse\\([\\s\\S]*?part: '${part}'`).test(code.get(path)!)]).toEqual([path, true])
})
test('a watched number is a place from the moment that it is made until it is taken away', () => {
  const text = code.get('company-map/watched-numbers/routes.ts')!
  expect(text).toMatch(/store\.insertWatch\(tx, [\s\S]{0,400}?reportUse\(tx, \{ part: 'watch'/)
  expect(text).toMatch(/store\.deleteWatch\(tx, row\.id\)[\s\S]{0,120}?endUse\(tx, 'watch', row\.id\)/)
  expect([having(/\binsertWatch\(/), having(/\bdeleteWatch\b/)]).toEqual([['company-map/watched-numbers/routes.ts', 'company-map/watched-numbers/store.ts'], ['company-map/watched-numbers/routes.ts', 'company-map/watched-numbers/store.ts']])
})
test('wherever files of a project are written, the save says which copies of the map it has', () => {
  const service = code.get('studio/projects/service.ts')!
  const calls = (name: RegExp) => [...service.matchAll(name)].length
  expect([having(/\bwriteFiles\(/, /^studio\//), calls(/await writeFiles\(/g), calls(/await holdsCopies\(/g)]).toEqual([['studio/projects/service.ts', 'studio/projects/store.ts'], 3, 3])
  expect([having(/\breportCopies\(/), having(/\bholdsCopies\(/)]).toEqual([['studio/company-map/uses.ts'], ['studio/company-map/uses.ts', 'studio/projects/service.ts']])
})
