/**
 * The app store (docs/agents/app-store.md): each ready project with its own tests and a real model, and the projects that an organisation puts
 * in for its own people: who sees them when, what stays out, and what becomes of the projects that were made from them.
 */
import { filesOfReady, READY, STORE_AREAS } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { StudioStoreEntry } from '@nexgile/platform-client'
import { admin, codeOf, editor, member, owner, refusal, stranger, viewer, type Answer, type Ask, type Person } from '../people.ts'
import { must, same, short, type Scenario } from '../scenario.ts'
import { packageOf, textsOf } from '../shelf.ts'
import { at, atTheEnd, cleanLater, ORG, project, save, studio, type Project, type TextFile } from '../studio.ts'
import { needsModel, runTests } from '../tries.ts'

/** These count on their team being better than one agent alone, which few cases cannot show: a person says at a release why it is worth it. */
const TEAM = 'better_than_one_agent'
const AREA_WORDS = { 'customer-service': 'customer service', sales: 'sales', people: 'people', finance: 'finance', it: 'IT', operations: 'operations', legal: 'law' } satisfies Record<(typeof STORE_AREAS)[number], string>

const ready = READY.map(({ id, area, title }, index): Scenario => ({
  id: `STO-${101 + index}`, area: 'store', kind: 'Real model', priority: 'P0',
  title: `Ready project for ${AREA_WORDS[area]}: ${title}`,
  steps: `A new project gets the files of "${title}" from the app store, unchanged. All of its own tests run with DeepSeek, each three times.`,
  expected: 'Every run of every test passes.',
  needs: needsModel,
  // the Runtime plays the tests of one project after those of the others, and the model takes its time
  minutes: 15,
  async run() {
    const { counts, notPassed, rules } = await runTests(textsOf(await filesOfReady(id)), 'ready', 14 * 60_000)
    must(notPassed.length === 0, `what did not pass: ${notPassed.map(({ id, passed, runs, why }) => `${id} ${passed} of ${runs} (${short(why ?? '', 260)})`).join(' | ')}`)
    const broken = rules.filter(({ rule, outcome }) => outcome === 'broken' && rule !== TEAM)
    must(broken.length === 0, `rules that are broken: ${short(JSON.stringify(broken))}`)
    return `${counts.runs} of ${counts.runs} runs of ${counts.cases} tests passed`
  },
}))

// ── the store of an organisation ─────────────────────────────────────────────

type Entry = StudioStoreEntry
const NONE = '01a2b336-7bb1-76a8-b5a0-000000000000'
const store = async (rest = '') => `${await studio()}/store${rest}`
const reasonOf = (answer: Answer): string => String(answer.body?.error?.details?.reason ?? '')

let isCleaning = false
const entries = new Set<string>()
/** What the scenarios put in goes away again: an owner may take back, take out and delete. */
function remember(entry: Entry): Entry {
  entries.add(entry.id)
  if (!isCleaning) {
    isCleaning = true
    atTheEnd(async () => {
      const by = await owner()
      isCleaning = false
      await Promise.all([...entries].map(remove(by)))
      entries.clear()
    })
  }
  return entry
}
const remove = (by: Person) => async (id: string) => {
  await by.ask(await store(`/${id}/withdraw`), { method: 'POST' })
  await by.ask(await store(`/${id}`), { method: 'DELETE' })
}

const use = async (who: Person, from: object, title: string, more: object = {}) => who.ask(await store('/use'), { method: 'POST', body: { from, title, ...more } })
async function used(who: Person, from: object, title = 'Scenario: from the store'): Promise<Project> {
  const answer = await use(who, from, title)
  must(answer.status === 201, `using it answered ${answer.status} ${short(answer.text)}`)
  cleanLater(answer.body.id)
  return answer.body
}
const putIn = async (who: Person, body: object, ask: Ask = {}) => who.ask(await store(), { method: 'POST', body: { title: 'Scenario: offers', description: 'Writes offers.', area: 'sales', ...body }, ...ask })
async function shelved(who: Person, body: object): Promise<Entry> {
  const answer = await putIn(who, body)
  must(answer.status === 201, `putting it in answered ${answer.status} ${short(answer.text)}`)
  return remember(answer.body)
}
const decide = async (who: Person, entry: string, number: number, body: object = { decision: 'approve' }) => who.ask(await store(`/${entry}/versions/${number}/decide`), { method: 'POST', body })
/** A project of an editor whose first version the owner has approved. */
async function approved(ready = 'offer', body: object = {}): Promise<{ from: Project; entry: Entry }> {
  const by = await editor()
  const from = await used(by, { ready })
  const { id } = await shelved(by, { projectId: from.id, version: 1, ...body })
  const answer = await decide(await owner(), id, 1)
  must(answer.status === 200, `approving it answered ${answer.status} ${short(answer.text)}`)
  return { from, entry: answer.body }
}
const listed = async (who: Person): Promise<Entry[]> => (await who.take<{ entries: Entry[] }>(await store())).entries
const seen = async (who: Person, id: string): Promise<Entry | undefined> => (await listed(who)).find((entry) => entry.id === id)
const originOf = async (id: string) => (await (await owner()).take(await at(id, '/store'))).origin
const filesNow = async (id: string): Promise<{ version: number; files: Map<string, string> }> => {
  const by = await owner()
  const { version } = await by.take<Project>(await at(id))
  const { files } = await by.take<{ files: TextFile[] }>(await at(id, `/versions/${version}/package`))
  return { version, files: new Map(files.map(({ path, content }) => [path, content])) }
}
const change = async (id: string, path: string, to: (text: string) => string, who?: Person): Promise<number> => {
  const { version, files } = await filesNow(id)
  const answer = await save(who ?? await editor(), id, version, [{ path, content: to(files.get(path) ?? '') }])
  must(answer.status < 300, `saving ${path} answered ${answer.status} ${short(answer.text)}`)
  return version + 1
}
const FLOW = 'workflows/make-offer.yaml', READER = 'agents/request-reader.yaml', NOTE = 'documents/about.md'
const titled = (title: string) => (text: string) => text.replace(/^title: .*$/m, `title: ${title}`)
const noteWith = (line: string) => () => `---\nid: about\ntitle: About this work\n---\nWhat somebody has to know.\n${line}\n`
/** Puts in a project that has this line in a document, and answers with the refusal. */
async function withLine(line: string): Promise<Answer> {
  const from = await used(await editor(), { ready: 'offer' })
  return putIn(await editor(), { projectId: from.id, version: await change(from.id, NOTE, noteWith(line)) })
}
const kept = (answer: Answer, what: string): Array<{ file: string; line: number; what: string; text: string | null }> => {
  must(answer.status === 400 && codeOf(answer) === 'validation_failed', `${what}: ${answer.status} ${short(answer.text)}`)
  return answer.body.error.details.places
}

const own: Scenario[] = [
  {
    id: 'STO-001', area: 'store', kind: 'Function', priority: 'P0', title: 'Every ready project becomes a project of your own',
    steps: 'Press "Use it" for each of the ready projects.', expected: 'Each becomes a new project in version 1 with every file of the ready one, under your title, and without an error.',
    async run() {
      const by = await editor()
      let files = 0
      for (const { id, title } of READY) {
        const made = await used(by, { ready: id }, `Mine: ${title}`.slice(0, 200))
        const { version, files: now } = await filesNow(made.id)
        const original = await filesOfReady(id)
        same([...now.keys()].sort(), [...original.keys()].sort(), `the files of ${id}`)
        must(version === 1, `${id} begins with version ${version}`)
        const read = readPackage(packageOf([...now].map(([path, content]) => ({ path, content }))))
        must(read.ok, `${id} has an error: ${short(read.problems)}`)
        same(read.package.model.manifest!.title, `Mine: ${title}`, `the title of ${id}`)
        files += now.size
      }
      return `${READY.length} projects with ${files} files`
    },
  },
  {
    id: 'STO-002', area: 'store', kind: 'Boundary', priority: 'P1', title: 'Names that are hard for a package',
    steps: 'Use a ready project under one letter, 200 letters, Arabic, Chinese, an emoji, only signs, HTML, quotes and a line of YAML.', expected: 'The project has the name as it was written, and the package a name that is allowed.',
    async run() {
      const names = ['A', 'x'.repeat(200), 'طلب عرض سعر', '报价请求', '🧾', '---', '<img src=x onerror=alert(1)>', `"it's: 'mine'"`, 'a: b # c', '${input.x}']
      const said: string[] = []
      for (const name of names) {
        const made = await used(await editor(), { ready: 'offer' }, name)
        same(made.title, name, 'the name of the project')
        const read = readPackage(packageOf([...(await filesNow(made.id)).files].map(([path, content]) => ({ path, content }))))
        must(read.ok, `${name}: ${short(read.problems)}`)
        same(read.package.model.manifest!.title, name, 'the title of the package')
        said.push(read.package.model.manifest!.name)
      }
      return `packages: ${said.map((name) => short(name, 20)).join(', ')}`
    },
  },
  {
    id: 'STO-003', area: 'store', kind: 'Negative', priority: 'P1', title: 'A ready project that is none',
    steps: 'Use "no-such", "constructor", "__proto__", "../offer", an empty id and an id of 65 letters.', expected: 'A refusal each time, and no project.',
    async run() {
      const by = await editor()
      const count = async () => (await by.take(`${await studio()}/projects`)).projects.filter(({ title }: Project) => title === 'Scenario: none').length
      const said: string[] = []
      for (const ready of ['no-such', 'constructor', '__proto__', '../offer', '', 'x'.repeat(65)]) said.push(refusal(await use(by, { ready }, 'Scenario: none'), [400, 404], ready || 'an empty id'))
      same(await count(), 0, 'projects that were made')
      return said.join(', ')
    },
  },
  {
    id: 'STO-004', area: 'store', kind: 'Security', priority: 'P0', title: 'Before it is approved, only its author, owners and admins know of it',
    steps: 'An editor puts a project in. Another editor, a viewer, the owner and an admin look for it, for its files and for a comparison.', expected: 'The author, the owner and the admin find it as waiting. For the others it does not exist, by the list and by its address.',
    async run() {
      const from = await used(await editor(), { ready: 'offer' })
      const { id } = await shelved(await editor(), { projectId: from.id, version: 1 })
      for (const [name, who] of [['the author', await editor()], ['the owner', await owner()], ['the admin', await admin()]] as const) {
        const entry = await seen(who, id)
        must(entry?.open?.state === 'waiting' && entry.newest === null, `${name} sees ${short(entry)}`)
        must((await who.ask(await store(`/${id}/versions/1/package`))).status === 200, `${name} cannot read its files`)
      }
      for (const [name, who] of [['another editor', await member()], ['a viewer', await viewer()]] as const) {
        must((await seen(who, id)) === undefined, `${name} finds it`)
        for (const rest of ['/versions/1/package', '/compare?from=1&to=1']) {
          const [real, madeUp] = [await who.ask(await store(`/${id}${rest}`)), await who.ask(await store(`/${NONE}${rest}`))]
          must(real.status === 404 && real.body.error.message === madeUp.body.error.message, `${name} can tell it from one that is not there: ${short(real.text)}`)
        }
      }
      return 'three see it, two do not'
    },
  },
  {
    id: 'STO-005', area: 'store', kind: 'Function', priority: 'P0', title: 'Approved: everybody finds it, and an editor begins with it',
    steps: 'The owner approves the project of an editor. A viewer looks, another editor uses it.', expected: 'Both find it. The new project has the same files, and the entry counts one use.',
    async run() {
      const { from, entry } = await approved()
      const look = await seen(await viewer(), entry.id)
      must(look?.newest?.number === 1 && look.open === null, `the viewer sees ${short(look)}`)
      const made = await used(await member(), { entryId: entry.id, number: 1 })
      const [before, after] = [await filesNow(from.id), await filesNow(made.id)]
      for (const [path, content] of before.files) if (path !== 'agent-package.yaml') same(after.files.get(path), content, path)
      same((await seen(await viewer(), entry.id))!.uses, 1, 'uses')
      return `${after.files.size} files, the same but for the name of the package`
    },
  },
  {
    id: 'STO-006', area: 'store', kind: 'Isolation', priority: 'P0', title: 'Another organisation learns nothing of the store',
    steps: 'The owner of Globex asks for an approved entry of Acme by its id: below the address of Acme, and below their own.', expected: 'The same refusal as for an entry that does not exist, on every route.',
    async run() {
      const { entry } = await approved()
      const who = await stranger()
      const own = `/api/v1/orgs/${who.org('globex-dev').orgId}/studio/store`
      let count = 0
      for (const base of [await store(), own]) {
        for (const [method, rest, body] of [
          ['GET', ''], ['GET', '/ID/versions/1/package'], ['GET', '/ID/compare?from=1&to=1'], ['POST', '/ID/withdraw'], ['POST', '/ID/bring-back'], ['DELETE', '/ID'], ['DELETE', '/ID/versions/1'],
          ['POST', '/ID/versions/1/decide', { decision: 'approve' }], ['POST', '/use', { from: { entryId: 'ID', number: 1 }, title: 'x' }],
        ] as Array<[string, string, object?]>) {
          const ask = (id: string) => who.ask(`${base}${rest.replace('ID', id)}`, { method, ...(body && { body: JSON.parse(JSON.stringify(body).replace('ID', id)) }) })
          const [real, madeUp] = [await ask(entry.id), await ask(NONE)]
          must(real.status >= 400 && real.status === madeUp.status && codeOf(real) === codeOf(madeUp) && !real.text.includes('offers'), `${method} ${rest || 'the list'}: ${real.status} ${short(real.text)}`)
          count++
        }
      }
      must((await seen(await viewer(), entry.id)) !== undefined, 'the entry is gone')
      return `${count} questions, none says that it is there`
    },
  },
  {
    id: 'STO-007', area: 'store', kind: 'Security', priority: 'P0', title: 'A secret keeps a project out, and is not repeated',
    steps: 'Put in projects with a password, a key of a cloud, a token of a Git host, a private key and a password in the address of a database.', expected: 'Each is kept out with the file and the line. No answer holds the secret.',
    async run() {
      const secrets = {
        password: ['password: ', 'Zr8kQ2vLw9xTn4bHs7d'], cloud: ['AWS key AKIA', 'IOSFODNN7QWERTYU'], git: ['Use ghp_', 'a8Kd72mXqP04nVb6TzRw91LsYcJf3HgUeN5o'], // gitleaks:allow: a test value, not a secret (OPS-05)
        'private key': ['-----BEGIN RSA PRIVATE', ' KEY-----\nMIIEowIBAAKCAQEAz8kQ2vLw9xTn4bHs7dGm3Rf6YpWc1JqZu5EoNiKhVtXaBgMd\nUe0rPl2SyFj8CvQ7mLk4HwTzXn9GbDs3RaYi6OcKf1EpVu5JtMqBhNxWgZd2LrIo\n-----END RSA PRIVATE KEY-----'], database: ['postgres://app:', 'Zr8kQ2vLw9@db.example.com/orders'],
      }
      const said: string[] = []
      for (const [name, [before = '', secret = '']] of Object.entries(secrets)) {
        const answer = await withLine(`${before}${secret}`)
        const places = kept(answer, name)
        must(places.some(({ file, line }) => file === NOTE && line === 6), `${name}: no place names ${NOTE}, line 6: ${short(places)}`)
        must(!answer.text.includes(secret.slice(0, 12).split('\n')[0]!.trim() || secret), `${name}: the answer repeats it`)
        said.push(name)
      }
      return `kept out: ${said.join(', ')}`
    },
  },
  {
    id: 'STO-008', area: 'store', kind: 'Security', priority: 'P0', title: 'The address of a system keeps a project out',
    steps: 'Put in a document with a host inside a company, an IP address and a file share. Then one with example.com, a public page and version numbers.', expected: 'The first three are named with their line. The others are no address of a system, and go in.',
    async run() {
      for (const address of ['http://crm.acme.internal/leads', '10.20.30.40:8443', 'smb://files/share']) {
        const places = kept(await withLine(`Look into ${address} first.`), address)
        must(places.length === 1 && places[0]!.what === 'address' && places[0]!.line === 6, `${address}: ${short(places)}`)
      }
      const fine = await withLine('See https://example.com and https://www.w3.org/TR, in version 1.2.3 of 10.20 metres.')
      must(fine.status === 201, `something that is none was kept out: ${short(fine.text)}`)
      remember(fine.body)
      return 'three kept out, one went in'
    },
  },
  {
    id: 'STO-009', area: 'store', kind: 'Security', priority: 'P0', title: 'The name of a colleague keeps a project out, and the check tells nothing of other companies',
    steps: 'Write "Ask Olivia Owner" and "ask OLIVIA  OWNER" into what an agent is told, an address of a member into a document, and then the name of somebody from Globex.', expected: 'The names and the address of the own organisation are named. The name from another organisation goes in: whether there is such a person is not told.',
    async run() {
      const by = await editor()
      const told = async (line: string) => {
        const from = await used(by, { ready: 'offer' })
        return putIn(by, { projectId: from.id, version: await change(from.id, READER, (text) => text.replace(/^instructions: \|$/m, (now) => `${now}\n  ${line}`)) })
      }
      for (const line of ['Ask Olivia Owner when you are not sure.', 'Ask OLIVIA  OWNER when you are not sure.']) {
        const places = kept(await told(line), line)
        must(places.length === 1 && places[0]!.what === 'person' && places[0]!.file === READER, `${line}: ${short(places)}`)
      }
      const mail = kept(await withLine('Write to admin@acme.test.'), 'an address')
      must(mail.length === 1 && mail[0]!.what === 'person', `the address: ${short(mail)}`)
      const other = await told('Ask Grace Globex Owner when you are not sure.')
      must(other.status === 201, `a name of another organisation was kept out: ${short(other.text)}`)
      remember(other.body)
      return 'the own people are named, others are not'
    },
  },
  {
    id: 'STO-010', area: 'store', kind: 'Negative', priority: 'P1', title: 'A project that does not work stays out',
    steps: 'Put in an empty project, one with an error, a version that is not there, and a project that was deleted.', expected: 'Each is refused, and the errors are named with their file.',
    async run() {
      const by = await editor()
      const empty = await project([], 'Scenario: empty', by)
      const said = [`empty: ${kept(await putIn(by, { projectId: empty.id, version: 1 }), 'an empty project').length} places`]
      const from = await used(by, { ready: 'offer' })
      const version = await change(from.id, FLOW, (text) => text.replace(/^steps:/m, 'stepz:'))
      const places = kept(await putIn(by, { projectId: from.id, version }), 'a project with an error')
      must(places.some(({ file, what }) => file === FLOW && what === 'mistake'), `no place names ${FLOW}: ${short(places)}`)
      said.push(`an error: ${places.length} places`)
      said.push(`version 99: ${refusal(await putIn(by, { projectId: from.id, version: 99 }), 404, 'version 99')}`)
      await by.ask(await at(from.id), { method: 'DELETE' })
      said.push(`deleted: ${refusal(await putIn(by, { projectId: from.id, version: 1 }), [404, 409, 410], 'a deleted project')}`)
      return said.join(', ')
    },
  },
  {
    id: 'STO-011', area: 'store', kind: 'Data integrity', priority: 'P0', title: 'Who has approved an entry of the map does not come along',
    steps: 'The owner approves every entry of the business map of a project. Put it in. Look at the files in the store and in a project made from it.', expected: 'No approval and no address of the approver is in them.',
    async run() {
      const [puts, approves] = [await editor(), await owner()]
      const from = await used(puts, { ready: 'fixed-flow' })
      const { entries: open } = await approves.take(await at(from.id, '/map?state=all&limit=100'))
      for (const { kind, id, digest, revision } of open) await approves.take(await at(from.id, `/map/entries/${kind}/${id}`), { method: 'POST', body: { decision: 'approve', seen: digest, revision } })
      const { version, files: source } = await filesNow(from.id)
      const isApproval = (text: string) => /^approved:/m.test(text)
      must([...source.values()].some(isApproval), 'the project itself has no approval, so this shows nothing')
      const { id } = await shelved(puts, { projectId: from.id, version, title: 'Scenario: refunds', area: 'finance' })
      must((await decide(approves, id, 1)).status === 200, 'approving it did not work')
      const { files } = await (await viewer()).take<{ files: TextFile[] }>(await store(`/${id}/versions/1/package`))
      const made = await filesNow((await used(await member(), { entryId: id, number: 1 })).id)
      for (const [where, texts] of [['the store', files.map(({ content }) => content)], ['the new project', [...made.files.values()]]] as const) must(!texts.some((text) => isApproval(text) || text.includes('owner@acme.test')), `${where} holds an approval`)
      return `${files.length} files without an approval`
    },
  },
  {
    id: 'STO-012', area: 'store', kind: 'Function', priority: 'P0', title: 'Refused with a reason, repaired and put in again',
    steps: 'The owner refuses without a reason, then with one. The author reads it and puts a changed version in.', expected: 'Without a reason it is not accepted. The author reads the reason, and the new version takes the place of the refused one.',
    async run() {
      const by = await editor()
      const from = await used(by, { ready: 'offer' })
      const { id } = await shelved(by, { projectId: from.id, version: 1 })
      for (const reason of [undefined, '', '   ']) refusal(await decide(await owner(), id, 1, { decision: 'refuse', reason }), 400, 'no reason')
      must((await decide(await owner(), id, 1, { decision: 'refuse', reason: 'Say what a discount is.' })).status === 200, 'refusing did not work')
      const read = (await seen(by, id))!.open!
      same([read.state, read.decided?.reason], ['refused', 'Say what a discount is.'], 'what the author reads')
      const again = await shelved(by, { entryId: id, projectId: from.id, version: await change(from.id, NOTE, noteWith('A discount is what we take off.')) })
      same([again.open?.number, again.open?.state, again.newest], [2, 'waiting', null], 'the version that waits')
      return 'refused, read, repaired, waits again'
    },
  },
  {
    id: 'STO-013', area: 'store', kind: 'Concurrency', priority: 'P1', title: 'Nobody replaces what somebody else has put in',
    steps: 'A version of an editor waits. Another editor puts in a version of the same entry, and takes back the first one.', expected: 'Both are refused, and the first version waits as before. Its author may replace it.',
    async run() {
      const { from, entry } = await approved()
      const second = await change(from.id, FLOW, titled('Second'))
      await shelved(await editor(), { entryId: entry.id, projectId: from.id, version: second })
      const other = await putIn(await member(), { entryId: entry.id, projectId: from.id, version: 1, title: 'Mine' })
      must(other.status === 409 && reasonOf(other) === 'waiting', `another editor: ${other.status} ${short(other.text)}`)
      const taken = await (await member()).ask(await store(`/${entry.id}/versions/2`), { method: 'DELETE' })
      refusal(taken, [403, 404], 'taking back what is not theirs')
      same((await seen(await owner(), entry.id))!.open?.number, 2, 'the version that waits')
      const third = await shelved(await editor(), { entryId: entry.id, projectId: from.id, version: second, title: 'Better words' })
      same([third.open?.number, third.open?.title], [3, 'Better words'], 'the version of the author')
      return 'the others are refused, the author goes on'
    },
  },
  {
    id: 'STO-014', area: 'store', kind: 'Negative', priority: 'P2', title: 'The same once more is no new version',
    steps: 'Put in what is in the store already, unchanged. Then only with another title.', expected: 'The first is refused and says which version it is. The second one goes in.',
    async run() {
      const { from, entry } = await approved()
      const again = await putIn(await editor(), { entryId: entry.id, projectId: from.id, version: 1 })
      must(again.status === 409 && reasonOf(again) === 'nothing_new' && again.body.error.details.number === 1, `${again.status} ${short(again.text)}`)
      const renamed = await shelved(await editor(), { entryId: entry.id, projectId: from.id, version: 1, title: 'Another title' })
      return `refused, then version ${renamed.open!.number} with another title`
    },
  },
  {
    id: 'STO-015', area: 'store', kind: 'Concurrency', priority: 'P0', title: 'Two approvers decide in the same moment',
    steps: 'The owner and an admin approve and refuse one version at once, ten presses each.', expected: 'One decision holds. Whoever decided the same finds it done, the others hear that it was decided.',
    async run() {
      const from = await used(await editor(), { ready: 'offer' })
      const { id } = await shelved(await editor(), { projectId: from.id, version: 1 })
      const [yes, no] = [await owner(), await admin()]
      const answers = await Promise.all(Array.from({ length: 20 }, (_, index) => (index % 2 === 0 ? decide(yes, id, 1) : decide(no, id, 1, { decision: 'refuse', reason: 'No.' }))))
      const now = (await seen(yes, id))!
      const state = now.newest ? 'approved' : now.open!.state
      const [good, other] = state === 'approved' ? [0, 1] : [1, 0]
      for (const [index, answer] of answers.entries()) {
        if (index % 2 === good) must(answer.status === 200, `the same decision: ${answer.status} ${short(answer.text)}`)
        else must(index % 2 === other && answer.status === 409 && reasonOf(answer) === 'decided', `the other decision: ${answer.status} ${short(answer.text)}`)
      }
      return `it is ${state}: 10 answers 200 and 10 answers 409`
    },
  },
  {
    id: 'STO-016', area: 'store', kind: 'Resilience', priority: 'P0', title: 'A lost answer makes nothing twice',
    steps: 'Send "Put it in" and "Use it" five times at once with one key, as a page does that never heard an answer.', expected: 'One entry and one project.',
    async run() {
      const by = await editor()
      const from = await used(by, { ready: 'offer' })
      const title = `Scenario: once ${Date.now()}`
      const five = <T,>(what: string, send: (key: Record<string, string>) => Promise<T>) => Promise.all(Array.from({ length: 5 }, () => send({ 'idempotency-key': `scenario-${what}-${title.replace(/\D/g, '')}` })))
      const put = await five('put', (headers) => putIn(by, { projectId: from.id, version: 1, title }, { headers }))
      const there = (await listed(by)).filter(({ open }) => open?.title === title)
      there.forEach(remember)
      same(there.length, 1, 'entries')
      must((await decide(await owner(), there[0]!.id, 1)).status === 200, 'approving did not work')
      const makes = await five('use', async (headers) => by.ask(await store('/use'), { method: 'POST', body: { from: { entryId: there[0]!.id, number: 1 }, title }, headers }))
      const projects = (await by.take(`${await studio()}/projects`)).projects.filter((one: Project) => one.title === title) as Project[]
      projects.forEach(({ id }) => cleanLater(id))
      same(projects.length, 1, 'projects')
      return `put in: ${put.map(({ status }) => status).join(' ')}; used: ${makes.map(({ status }) => status).join(' ')}`
    },
  },
  {
    id: 'STO-017', area: 'store', kind: 'Function', priority: 'P0', title: 'A newer version comes into a project that was changed',
    steps: 'A project was made from version 1 and got a document of its own. Version 2 with another title of the flow is approved. Take it.', expected: 'The project hears of version 2 and what is new. After taking it, it has the new title and its own document, as one new version.',
    async run() {
      const { from, entry } = await approved()
      const made = await used(await member(), { entryId: entry.id, number: 1 })
      same((await originOf(made.id)).newer, null, 'a newer version before there is one')
      const base = await change(made.id, NOTE, noteWith('Only here.'), await member())
      await shelved(await editor(), { entryId: entry.id, projectId: from.id, version: await change(from.id, FLOW, titled('Offer within a day')), note: 'It is faster.' })
      same((await originOf(made.id)).newer, null, 'a newer version that nobody approved')
      await decide(await owner(), entry.id, 2)
      const { newer } = await originOf(made.id)
      same([newer.number, newer.note, newer.comparable], [2, 'It is faster.', true], 'what the project hears')
      const compared = await (await viewer()).take(await store(`/${entry.id}/compare?from=1&to=2`))
      must(JSON.stringify(compared.changes).includes('Offer within a day'), `the comparison does not say it: ${short(compared.changes)}`)
      const taken = await (await member()).ask(await at(made.id, '/store/take'), { method: 'POST', body: { base, number: 2 } })
      must(taken.status < 300, `taking it answered ${taken.status} ${short(taken.text)}`)
      const now = await filesNow(made.id)
      must(now.version === base + 1 && now.files.get(FLOW)!.includes('title: Offer within a day') && now.files.get(NOTE)!.includes('Only here.'), 'the project does not have both')
      same([(await originOf(made.id)).number, (await originOf(made.id)).newer], [2, null], 'the version that it has now')
      return 'heard, compared, taken, and the own document is there'
    },
  },
  {
    id: 'STO-018', area: 'store', kind: 'Data integrity', priority: 'P0', title: 'Both changed the same place',
    steps: 'The project and version 2 gave the flow different titles, and version 2 has another document too. Take it, then take the rest.', expected: 'First nothing changes and the place is named. Then the document comes, and the title of the project stays.',
    async run() {
      const { from, entry } = await approved()
      const made = await used(await member(), { entryId: entry.id, number: 1 })
      const base = await change(made.id, FLOW, titled('Our own title'), await member())
      await change(from.id, FLOW, titled('Title of the store'))
      await shelved(await editor(), { entryId: entry.id, projectId: from.id, version: await change(from.id, NOTE, noteWith('From the store.')) })
      await decide(await owner(), entry.id, 2)
      const take = async (conflicts: string) => (await member()).ask(await at(made.id, '/store/take'), { method: 'POST', body: { base, number: 2, conflicts } })
      const asked = await take('ask')
      must(asked.status === 409 && reasonOf(asked) === 'same_place_changed' && asked.body.error.details.conflicts[0].file === FLOW, `${asked.status} ${short(asked.text)}`)
      same((await filesNow(made.id)).version, base, 'the version after the question')
      must((await take('ours')).status < 300, 'taking the rest did not work')
      const { files } = await filesNow(made.id)
      must(files.get(FLOW)!.includes('title: Our own title') && files.get(NOTE)!.includes('From the store.'), 'the project does not have its title and the new document')
      return 'asked, then the rest came and the own title stayed'
    },
  },
  {
    id: 'STO-027', area: 'store', kind: 'Data integrity', priority: 'P0', title: 'Keeping one place takes nothing else away', issue: 1814,
    steps: 'Version 2 of the entry has another title and another deadline of the flow. The project has a title of its own there. Take the rest, and keep ours in these places.', expected: 'The title of the project stays, and the deadline of version 2 comes, although both stand in one file.',
    async run() {
      const { from, entry } = await approved()
      const made = await used(await member(), { entryId: entry.id, number: 1 })
      const base = await change(made.id, FLOW, titled('Our own title'), await member())
      const version = await change(from.id, FLOW, (text) => titled('Title of the store')(text).replace(/^deadline: .*$/m, 'deadline: 47h'))
      await shelved(await editor(), { entryId: entry.id, projectId: from.id, version })
      await decide(await owner(), entry.id, 2)
      const taken = await (await member()).ask(await at(made.id, '/store/take'), { method: 'POST', body: { base, number: 2, conflicts: 'ours' } })
      must(taken.status < 300, `taking the rest answered ${taken.status} ${short(taken.text)}`)
      const flow = (await filesNow(made.id)).files.get(FLOW)!
      same([/^title: .*$/m.exec(flow)?.[0], /^deadline: .*$/m.exec(flow)?.[0]], ['title: Our own title', 'deadline: 47h'], 'the title and the deadline')
      return 'the own title stayed, and the new deadline came'
    },
  },
  {
    id: 'STO-019', area: 'store', kind: 'Negative', priority: 'P1', title: 'Taking what does not fit',
    steps: 'Take a version that the project has, one that is not there, one that waits, one into a project that is from no store, and one on an old version of the project.', expected: 'Each is refused with its own reason, and the project stays as it is.',
    async run() {
      const { from, entry } = await approved()
      const by = await member()
      const made = await used(by, { entryId: entry.id, number: 1 })
      await shelved(await editor(), { entryId: entry.id, projectId: from.id, version: await change(from.id, FLOW, titled('Second')) })
      const take = async (id: string, body: object) => by.ask(await at(id, '/store/take'), { method: 'POST', body })
      const said = [`has it: ${reasonOf(await take(made.id, { base: 1, number: 1 }))}`, `not there: ${(await take(made.id, { base: 1, number: 9 })).status}`, `waits: ${(await take(made.id, { base: 1, number: 2 })).status}`]
      await decide(await owner(), entry.id, 2)
      said.push(`from no store: ${reasonOf(await take((await project([], undefined, by)).id, { base: 1, number: 2 }))}`)
      await change(made.id, NOTE, noteWith('Meanwhile.'), by)
      said.push(`old: ${reasonOf(await take(made.id, { base: 1, number: 2 }))}`)
      same(said, ['has it: has_it', 'not there: 404', 'waits: 404', 'from no store: no_origin', 'old: newer_version'], 'the answers')
      same((await filesNow(made.id)).version, 2, 'the version of the project')
      return said.join(', ')
    },
  },
  {
    id: 'STO-020', area: 'store', kind: 'Function', priority: 'P0', title: 'Taken out: nobody finds it, and what was made from it stays',
    steps: 'Take out an entry from which a project was made, use it by its address, and bring it back.', expected: 'An editor does not find it and cannot use it. The project works and hears nothing. After bringing it back everything is as before.',
    async run() {
      const { entry } = await approved()
      const by = await member()
      const made = await used(by, { entryId: entry.id, number: 1 })
      const out = await (await admin()).take<Entry>(await store(`/${entry.id}/withdraw`), { method: 'POST' })
      must(out.withdrawn, 'it is not taken out')
      must((await seen(by, entry.id)) === undefined, 'an editor finds it')
      refusal(await use(by, { entryId: entry.id, number: 1 }, 'x'), 404, 'using it')
      const late = await use(await owner(), { entryId: entry.id, number: 1 }, 'x')
      must(late.status === 409 && reasonOf(late) === 'withdrawn', `the owner: ${late.status} ${short(late.text)}`)
      must((await filesNow(made.id)).files.size > 10, 'the project lost its files')
      same((await originOf(made.id))?.newer ?? null, null, 'what the project hears')
      await (await admin()).take(await store(`/${entry.id}/bring-back`), { method: 'POST' })
      must((await seen(by, entry.id))?.uses === 1, 'it did not come back')
      return 'out, the project stays, back again'
    },
  },
  {
    id: 'STO-021', area: 'store', kind: 'Function', priority: 'P1', title: 'Deleted for good',
    steps: 'Delete an entry that is in the store, then take it out first and delete it. Look at the project that was made from it and at the one it comes from.', expected: 'The first press is refused. Afterwards both projects are there, and the one that was made from it no longer names the store.',
    async run() {
      const { from, entry } = await approved()
      const made = await used(await member(), { entryId: entry.id, number: 1 })
      const by = await owner()
      const early = await by.ask(await store(`/${entry.id}`), { method: 'DELETE' })
      must(early.status === 409 && reasonOf(early) === 'in_store', `${early.status} ${short(early.text)}`)
      await remove(by)(entry.id)
      refusal(await by.ask(await store(`/${entry.id}/versions/1/package`)), 404, 'its files')
      same(await originOf(made.id), null, 'where the project is from')
      must((await filesNow(made.id)).files.size > 10 && (await filesNow(from.id)).files.size > 10, 'a project lost its files')
      return 'gone, and both projects are whole'
    },
  },
  {
    id: 'STO-022', area: 'store', kind: 'Security', priority: 'P0', title: 'A viewer looks and changes nothing, and an editor does not approve',
    steps: 'A viewer lists, reads and compares, then uses, puts in, takes and decides. An editor decides, takes out, brings back and deletes.', expected: 'The viewer reads everything that is approved and gets 403 for the rest. The editor gets 403 for each decision.',
    async run() {
      const { from, entry } = await approved()
      const looks = await viewer()
      for (const rest of ['', `/${entry.id}/versions/1/package`, `/${entry.id}/compare?from=1&to=1`]) must((await looks.ask(await store(rest))).status === 200, `a viewer cannot read ${rest || 'the list'}`)
      const said = [
        refusal(await use(looks, { ready: 'offer' }, 'x'), 403, 'a viewer uses'), refusal(await putIn(looks, { projectId: from.id, version: 1 }), 403, 'a viewer puts in'),
        refusal(await looks.ask(await at(from.id, '/store/take'), { method: 'POST', body: { base: 1, number: 1 } }), 403, 'a viewer takes'), refusal(await decide(looks, entry.id, 1), 403, 'a viewer decides'),
      ]
      const edits = await editor()
      said.push(refusal(await decide(edits, entry.id, 1), 403, 'an editor decides'))
      for (const [method, rest] of [['POST', '/withdraw'], ['POST', '/bring-back'], ['DELETE', '']] as const) said.push(refusal(await edits.ask(await store(`/${entry.id}${rest}`), { method }), 403, `an editor: ${method} ${rest}`))
      return `${said.length} refusals`
    },
  },
  {
    id: 'STO-023', area: 'store', kind: 'Boundary', priority: 'P1', title: 'The longest and the strangest words',
    steps: 'Put in 200 letters of title, 2,000 of description and of what is new. Then one more of each, an empty title, a description of blanks, an area that is none, and signs that turn the direction of a text.', expected: 'The longest go in and come back as they were. Everything beyond is refused.',
    async run() {
      const by = await editor()
      const from = await used(by, { ready: 'offer' })
      const body = { projectId: from.id, version: 1 }
      const html = '<script>alert(1)</script> & "quotes" 🧾 '
      const long = (most: number) => `${html}${'ä'.repeat(most - [...html].length - 1)}.`
      const words = { title: long(200), description: long(2000), note: long(2000) }
      const { open } = await shelved(by, { ...body, ...words })
      same({ title: open!.title, description: open!.description, note: open!.note }, words, 'the words that came back')
      const wrong = { title: long(201), 'an empty title': '', description: long(2001), 'a description of blanks': '  ', note: long(2001), area: 'cooking', 'a sign that nobody sees': 'a\u202Eb' }
      const field = (name: string) => (name === 'an empty title' || name === 'a sign that nobody sees' ? 'title' : name.startsWith('a description') ? 'description' : name)
      for (const [name, value] of Object.entries(wrong)) refusal(await putIn(by, { ...body, [field(name)]: value }), 400, name)
      return `the longest are kept, ${Object.keys(wrong).length} are refused`
    },
  },
  {
    id: 'STO-024', area: 'store', kind: 'Boundary', priority: 'P1', title: 'After thirty versions the oldest one goes',
    steps: 'Make a project from version 1, then approve 30 more versions.', expected: '30 are kept. The project hears of the newest one, and that nobody can tell the changes apart any more. Taking them is refused with that reason.',
    async run() {
      const { from, entry } = await approved()
      const made = await used(await member(), { entryId: entry.id, number: 1 })
      const [puts, decides] = [await editor(), await owner()]
      for (let number = 2; number <= 31; number++) {
        const put = await putIn(puts, { entryId: entry.id, projectId: from.id, version: 1, title: `Scenario: offers ${number}` })
        must(put.status === 201, `version ${number}: ${put.status} ${short(put.text)}`)
        must((await decide(decides, entry.id, number)).status === 200, `approving version ${number} did not work`)
      }
      const there = await Promise.all([1, 2, 31].map(async (number) => (await decides.ask(await store(`/${entry.id}/versions/${number}/package`))).status))
      same(there, [404, 200, 200], 'versions 1, 2 and 31')
      const { newer } = await originOf(made.id)
      same([newer.number, newer.comparable], [31, false], 'what the project hears')
      const taken = await (await member()).ask(await at(made.id, '/store/take'), { method: 'POST', body: { base: 1, number: 31 } })
      must(taken.status === 409 && reasonOf(taken) === 'not_kept', `${taken.status} ${short(taken.text)}`)
      return '30 kept, and the project is told'
    },
  },
  {
    id: 'STO-025', area: 'store', kind: 'Data integrity', priority: 'P1', title: 'The project behind an entry is deleted, and a project from the store is copied',
    steps: 'Delete the project that was put in. Use the entry. Copy the new project, and approve a newer version.', expected: 'The entry works without its project. The copy knows where it is from, and hears of the newer version too.',
    async run() {
      const { from, entry } = await approved()
      const by = await member()
      must((await (await editor()).ask(await at(from.id), { method: 'DELETE' })).status < 300, 'deleting did not work')
      const made = await used(by, { entryId: entry.id, number: 1 })
      const copy = await by.take<Project>(`${await studio()}/projects`, { method: 'POST', body: { title: 'Scenario: a copy', from: { projectId: made.id, version: 1 } } })
      cleanLater(copy.id)
      same((await originOf(copy.id)).entryId, entry.id, 'where the copy is from')
      await shelved(by, { entryId: entry.id, projectId: made.id, version: await change(made.id, FLOW, titled('From the new project'), by) })
      await decide(await owner(), entry.id, 2)
      same((await originOf(copy.id)).newer?.number, 2, 'what the copy hears')
      return 'the entry goes on with another project behind it'
    },
  },
  {
    id: 'STO-026', area: 'store', kind: 'Performance', priority: 'P2', title: 'A store with a hundred projects',
    steps: 'Put 100 projects in and approve them. Open the list twenty times.', expected: 'Each time all of them are there, and 19 of 20 answers come within half a second.',
    async run() {
      const [puts, decides] = [await editor(), await owner()]
      const from = await used(puts, { ready: 'offer' })
      const numbers = Array.from({ length: 100 }, (_, index) => index)
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let index = numbers.pop(); index !== undefined; index = numbers.pop()) {
          const { id } = await shelved(puts, { projectId: from.id, version: 1, title: `Scenario: one of many ${index}` })
          must((await decide(decides, id, 1)).status === 200, 'approving did not work')
        }
      }))
      const times: number[] = []
      for (let turn = 0; turn < 20; turn++) {
        const answer = await (await viewer()).ask<{ entries: Entry[] }>(await store())
        must(answer.status === 200 && answer.body.entries.filter(({ newest }) => newest?.title.startsWith('Scenario: one of many')).length === 100, `the list: ${answer.status}`)
        times.push(answer.ms)
      }
      times.sort((a, b) => a - b)
      must(times[18]! < 500, `19 of 20 answers took up to ${Math.round(times[18]!)} ms`)
      return `middle ${Math.round(times[10]!)} ms, 19 of 20 within ${Math.round(times[18]!)} ms`
    },
  },
]

export default [...own, ...ready]
