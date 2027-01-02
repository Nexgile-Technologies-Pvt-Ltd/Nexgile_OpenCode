/** WIS-1 against PostgreSQL, with real files and real threads: questions to the code index on the platform (`code-index/hosted/search`). */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { UsesOfThing } from '@nexgile/code-graph'
import { usesPage } from '@nexgile/server-core/services/code-graph/uses-page'
import type { CodebaseIndex } from '@nexgile/shared/codebase-index'
import { CODE_USES_LIMITS } from '@nexgile/shared/protocol'
import { ownerOf } from '../src/code-index/hosted/search/copies.ts'
import type { Asker, HostedCodeSearch } from '../src/code-index/hosted/search/index.ts'
import { clearPersonAccessCache } from '../src/modules/repository-rights/person-access.ts'
import { hasNode } from '../../../packages/code-graph/src/__tests__/helpers.ts'
import { graphOf, hostedCodeWorld, inWorkspace, type HostedCodeWorld } from './helpers/hosted-code-world.ts'

// node starts and builds an index in most of these tests: five seconds do not last on a busy machine
setDefaultTimeout(60_000)

let h: HostedCodeWorld
const A = () => h.ctx.orgA.id
const who = (): Asker => ({ orgId: A(), userId: h.ctx.members.A.viewer.userId })
const search = () => h.deps.hostedCode

const MAIL = {
  'src/mail.ts': '/** Sends a mail to a customer. */\nexport function sendMail(to: string, text: string) {\n  return post(to, text)\n}\nfunction post(to: string, text: string) {\n  return { to, text }\n}\n',
  'src/reminder.ts': "import { sendMail } from './mail'\n/** Reminds a customer of an open invoice by mail. */\nexport function remind(customer: { mail: string }) {\n  sendMail(customer.mail, 'open invoice')\n}\n",
  'src/tests/mail.test.ts': "import { sendMail } from '../mail'\ntest('sends', () => sendMail('a@acme.test', 'x'))\n",
}
const SHOP = {
  'app/Checkout.php': '<?php\nclass Checkout {\n  /** The invoice of an order, sent to the customer by mail. */\n  public function sendInvoice($order) {\n    $this->mailer->send($order->customer);\n  }\n}\n',
  'db/invoice.sql': 'CREATE TABLE invoice (id int, customer_id int, total numeric);\nCREATE PROCEDURE send_mail(p_to varchar) AS BEGIN NULL; END;\n',
}
const TOOLS = { 'tool.py': 'def convert(path):\n    """Converts a picture."""\n    return path\n' }

beforeAll(async () => {
  h = await hostedCodeWorld('hcs')
})
afterAll(() => h?.close())
beforeEach(async () => {
  await h.w.t.admin`update repositories set removed_at = now() where removed_at is null`
  await h.w.t.admin`update org_git_settings set code_index_scope = 'all', agent_reads_person_access = false`
  await h.sweep(true)
  await h.passes(2)
})

async function indexed(name: string, files: Record<string, string>, graph?: Buffer | null, isPublic?: true) {
  const repo = await h.repository(A(), { name, ...(isPublic ? { isPublic } : {}) })
  const commit = await h.code.push(repo.id, files, undefined, graph)
  await h.sweep()
  await h.settle()
  return { ...repo, commit }
}
const QUESTIONS = ['where do we send mails', 'invoice of a customer', 'sendMail', 'send_mail', 'convert picture', 'Checkout', 'test sends mail', 'nothing of this is there xyzzy']

describe('the same answers as in a workspace', () => {
  test('words in one repository: the passages with their text, as an agent reads them', async () => {
    const repo = await indexed('acct/mail', MAIL)
    for (const query of QUESTIONS) {
      const there = await inWorkspace(MAIL, (index) => index.search(query, { maxHits: 5, maxChars: 6_000 }))
      const here = await search().words(who(), { query, repositoryIds: [repo.id], maxHitsEach: 5, maxChars: 6_000, excerpt: null })
      expect([query, here.hits]).toEqual([query, there.hits.map((hit) => ({ ...hit, repositoryId: repo.id }))])
      if (here.hits.length > 0) expect([...here.searched.values()]).toMatchObject([{ id: repo.id, fullName: 'acct/mail', commit: repo.commit, files: 3, isPartly: false }])
    }
  })

  test('words over several repositories: the order of the runner', async () => {
    const repos = [{ ...(await indexed('acct/mail', MAIL)), files: MAIL }, { ...(await indexed('acct/shop', SHOP)), files: SHOP }, { ...(await indexed('acct/tools', TOOLS)), files: TOOLS }]
    for (const query of QUESTIONS) {
      // github/reading.ts: ten of each repository where there are three at most, five lines, most words first
      const lists = await Promise.all(repos.map(({ id, files }) => inWorkspace(files as Record<string, string>, async (index: CodebaseIndex) => (await index.search(query, { maxHits: 10, excerpt: 5 })).hits.map((hit) => ({ ...hit, repositoryId: id })))))
      const there = lists.flat().sort((a, b) => (b.matched ?? 0) - (a.matched ?? 0) || b.score - a.score)
      const here = await search().words(who(), { query })
      expect([query, here.hits]).toEqual([query, there])
      expect(here).toMatchObject({ searchedCount: 3, notSearched: [], problem: null })
    }
    expect((await search().words(who(), { query: 'invoice', maxHits: 1 })).hits).toHaveLength(1)
    expect(await search().words(who(), { query: '?!' })).toMatchObject({ words: 0, hits: [] })
    // Only the ones that are named
    expect(new Set((await search().words(who(), { query: 'mail invoice', repositoryIds: [repos[1]!.id] })).hits.map((hit) => hit.repositoryId))).toEqual(new Set([repos[1]!.id]))
  })

  test('names over several repositories, the closest first', async () => {
    const [mail, shop] = [await indexed('acct/mail', MAIL), await indexed('acct/shop', SHOP)]
    for (const text of ['sendMail', 'send', 'invoice', 'Mail']) {
      const found = await search().names(who(), { text })
      const there = await inWorkspace(MAIL, (index) => index.symbolsNow(text, 20))
      expect(found.hits.filter((hit) => hit.repositoryId === mail.id)).toEqual(there.map((hit) => ({ ...hit, repositoryId: mail.id })))
      expect(found.hits.length).toBeGreaterThan(0)
    }
    expect((await search().names(who(), { text: 'sendMail' })).hits[0]).toMatchObject({ name: 'sendMail', path: 'src/mail.ts', line: 2, repositoryId: mail.id })
    expect((await search().names(who(), { text: 'sendInvoice' })).hits[0]).toMatchObject({ repositoryId: shop.id, path: 'app/Checkout.php' })
    expect((await search().names(who(), { text: 's' })).hits).toEqual([])
    expect((await search().names(who(), { text: 'send', limit: 1 })).hits).toHaveLength(1)
  })

  test.skipIf(!hasNode)('who calls something, also by a column, which is looked for in the text of the files', async () => {
    const files = { ...MAIL, ...SHOP, 'src/total.ts': "export const totals = () => db.query('SELECT total FROM invoice')\nexport const all = () => db.query('SELECT * FROM invoice')\n" }
    const questions = [{ symbol: 'sendMail', steps: 3 }, { symbol: 'sendMail', steps: 1 }, { symbol: 'invoice', column: 'total', steps: 3 }, { symbol: 'sendMial', steps: 3 }]
    const { graph, answers } = await graphOf(files, questions)
    const repo = await indexed('acct/all', files, graph)
    for (const [i, question] of questions.entries()) {
      const { rows, maybe, ...thing } = answers[i] as UsesOfThing
      const got = (await search().uses(who(), { repositoryId: repo.id, ...question }))!
      expect([question, got.answer]).toEqual([question, { state: 'answered', graph: { commit: repo.commit, builtAt: expect.any(Number), files: 6, newer: false }, ...thing, ...usesPage(rows, maybe, { tests: true, offset: 0, limit: CODE_USES_LIMITS.pageSize }) }])
    }
    expect((answers[2] as UsesOfThing).rows.map((row) => row.file)).toContain('src/total.ts')
    const { answer } = (await search().uses(who(), { repositoryId: repo.id, symbol: 'sendMail', steps: 1 }))! as { answer: { uses: Array<{ name: string; file: string }>; counts: { calls: number }; inTests: number } }
    expect(answer.uses.map((use) => `${use.name} ${use.file}`)).toContain('remind src/reminder.ts')
    expect(answer.inTests).toBeGreaterThan(0)
    const without = (await search().uses(who(), { repositoryId: repo.id, symbol: 'sendMail', steps: 1, tests: false }))! as { answer: { uses: Array<{ file: string }> } }
    expect(without.answer.uses.some((use) => use.file.includes('test'))).toBe(false)
    const page = (await search().uses(who(), { repositoryId: repo.id, symbol: 'sendMail', steps: 1, offset: 1, limit: 1 }))! as { answer: { uses: unknown[]; total: number } }
    expect([page.answer.uses.length, page.answer.total]).toEqual([1, (answer as unknown as { total: number }).total])
  })

  test('one file, with what looks like a password masked', async () => {
    const repo = await indexed('acct/mail', { ...MAIL, 'src/key.ts': "export const token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'\n" })
    const { file, commit } = (await search().file(who(), { repositoryId: repo.id, path: 'src/mail.ts' })) as { file: { text: string; size: number }; commit: string }
    expect([file.text, commit]).toEqual([MAIL['src/mail.ts'], repo.commit])
    expect(((await search().file(who(), { repositoryId: repo.id, path: 'src/key.ts' })) as { file: { text: string } }).file.text).not.toContain('abcdefghijklmnop')
    expect(((await search().file(who(), { repositoryId: repo.id, path: 'src/none.ts' })) as { file: null }).file).toBeNull()
    expect((await search().words(who(), { query: 'token' })).hits[0]!.text).not.toContain('abcdefghijklmnop')
  })
})

const why = (answer: { notSearched: Array<{ fullName: string; why: string }> }) => Object.fromEntries(answer.notSearched.map((r) => [r.fullName, r.why]))

describe('what cannot be searched is named with the reason', () => {
  test('one that is being made, one that failed, one that nobody wants; the others are searched', async () => {
    await indexed('acct/mail', MAIL)
    const off = await indexed('acct/off', MAIL)
    await h.w.t.admin`update hosted_code_indexes set choice = 'out' where repository_id = ${off.id}`
    await h.sweep(true)
    await h.repository(A(), { name: 'acct/failed' })
    h.code.says = (a) => (a.kind === 'pack' ? { state: 'failed', code: 'auth_failed' } : null)
    await h.sweep()
    await h.settle()
    h.code.says = () => null
    await h.repository(A(), { name: 'acct/new' })
    const got = await search().words(who(), { query: 'mail' })
    expect(why(got)).toEqual({ 'acct/failed': 'failed', 'acct/new': 'building', 'acct/off': 'off' })
    expect([got.searchedCount, new Set(got.hits.map((hit) => hit.repositoryId)).size]).toEqual([1, 1])
    // After a new push that fails, what is there is searched on
    const again = await h.repository(A(), { name: 'acct/again' })
    await h.code.push(again.id, SHOP)
    await h.sweep()
    await h.settle()
    h.code.says = (a) => (a.kind === 'pack' && a.request.kind === 'index' ? { state: 'failed', code: 'fetch_failed' } : null)
    await h.w.t.admin`update hosted_code_indexes set due_at = ${new Date(h.w.clock.now)}, wanted_at = ${new Date(h.w.clock.now)} where repository_id = ${again.id}`
    await h.settle()
    h.code.says = () => null
    expect((await h.row(again.id))!.state).toBe('failed')
    expect((await search().words(who(), { query: 'invoice', repositoryIds: [again.id] })).hits.length).toBeGreaterThan(0)
    // A repository of nobody, and one of another organisation: not there at all
    const other = await h.repository(h.ctx.orgB.id)
    expect(await search().words(who(), { query: 'mail', repositoryIds: [crypto.randomUUID(), other.id] })).toMatchObject({ hits: [], searchedCount: 0, notSearched: [] })
    expect(await search().uses(who(), { repositoryId: other.id, symbol: 'x' })).toBeNull()
    expect(await search().file(who(), { repositoryId: other.id, path: 'x' })).toBeNull()
  })

  test('no graph: words and names are found, and who calls something says so', async () => {
    const repo = await indexed('acct/mail', MAIL, null)
    expect((await search().names(who(), { text: 'sendMail' })).hits.length).toBeGreaterThan(0)
    expect((await search().uses(who(), { repositoryId: repo.id, symbol: 'sendMail' }))!.answer).toBe('not_available')
  })

  test('a storage that takes long: "loading" after the time that was given, and it is there for the next question', async () => {
    const [fast, slow] = [await indexed('acct/fast', MAIL), await indexed('acct/slow', MAIL)]
    const slowObject = (await h.files(slow.id)).find((f) => f.kind === 'index')!.object_id as string
    const gate = Promise.withResolvers<void>()
    const copy = h.copy({ objects: { ...h.deps.objects, read: async (orgId: string, id: string, o?: object) => (id === slowObject && (await gate.promise), h.deps.objects.read(orgId, id, o as never)) } as never })
    const got = await copy.words(who(), { query: 'mail', waitMs: 1_500 })
    expect(new Set(got.hits.map((hit) => hit.repositoryId))).toEqual(new Set([fast.id]))
    expect(why(got)).toEqual({ 'acct/slow': 'loading' })
    gate.resolve()
    expect((await copy.words(who(), { query: 'mail' })).searchedCount).toBe(2)
  })

  test('the storage is away: what was asked before is answered on, the others are "not available", and nothing is deleted', async () => {
    const [held, other] = [await indexed('acct/held', MAIL), await indexed('acct/other', MAIL)]
    let away = false
    const copy = h.copy({ objects: { ...h.deps.objects, read: async (...a: Parameters<typeof h.deps.objects.read>) => { if (away) throw new Error('no answer'); return h.deps.objects.read(...a) } } as never })
    await copy.words(who(), { query: 'mail', repositoryIds: [held.id] })
    away = true
    const got = await copy.words(who(), { query: 'mail' })
    expect(new Set(got.hits.map((hit) => hit.repositoryId))).toEqual(new Set([held.id]))
    expect(why(got)).toEqual({ 'acct/other': 'not_available' })
    away = false
    expect((await copy.words(who(), { query: 'mail' })).searchedCount).toBe(2)
    expect((await h.files(other.id)).map((f) => f.object_state)).toEqual(['ready', 'ready'])
  })

  test('a file that was changed on this disk does not open: it is fetched again', async () => {
    const repo = await indexed('acct/mail', MAIL)
    const dir = mkdtempSync(join(tmpdir(), 'hosted-code-changed-'))
    try {
      const copy = h.copy({}, { dir })
      const before = await copy.words(who(), { query: 'mail' })
      await copy.close()
      const [name] = readdirSync(dir).filter((n) => n.endsWith('.sealed'))
      const bytes = readFileSync(join(dir, name!))
      bytes[bytes.length - 100]! ^= 1
      writeFileSync(join(dir, name!), bytes)
      const again = h.copy({}, { dir })
      expect((await again.words(who(), { query: 'mail' })).hits).toEqual(before.hits)
      expect(readFileSync(join(dir, name!)).equals(bytes)).toBe(false)
      // What lies there cannot be read without the key
      expect(readFileSync(join(dir, name!)).toString('latin1')).not.toContain('sendMail')
      // A program that starts again finds it there
      await again.close()
      const third = h.copy({ objects: { ...h.deps.objects, read: async () => { throw new Error('nobody needs the storage') } } as never }, { dir })
      expect((await third.words(who(), { query: 'mail' })).hits).toEqual(before.hits)
      expect(repo.commit).toBe([...before.searched.values()][0]!.commit)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('bytes in the storage that are not what was sealed: not available, and it is made again', async () => {
    const repo = await indexed('acct/mail', MAIL)
    const read = async (orgId: string, id: string) => new Response(new Uint8Array(Buffer.from(await new Response(await h.deps.objects.read(orgId, id)).arrayBuffer()).fill(7, 200, 300))).body!
    const copy = h.copy({ objects: { ...h.deps.objects, read } as never })
    expect(why(await copy.words(who(), { query: 'mail' }))).toEqual({ 'acct/mail': 'not_available' })
    // It is only a moment old: a machine would make the same one
    expect((await h.row(repo.id))!.due_at).toBeNull()
    h.w.clock.now += 3_600_000
    await copy.words(who(), { query: 'mail' })
    expect((await h.row(repo.id))!.due_at).not.toBeNull()
    await h.settle()
    expect((await search().words(who(), { query: 'mail' })).searchedCount).toBe(1)
  })

  test('little room on the disk: the one that was asked longest ago goes, and comes back; one that is larger than all the room is "not available"', async () => {
    const repos = [await indexed('acct/one', MAIL), await indexed('acct/two', SHOP), await indexed('acct/three', TOOLS)]
    const sizes = await Promise.all(repos.map(async (r) => Number((await h.files(r.id)).find((f) => f.kind === 'index')!.bytes)))
    const dir = mkdtempSync(join(tmpdir(), 'hosted-code-small-'))
    try {
      const copy = h.copy({}, { dir, diskBytes: Math.max(...sizes) + 2_000 })
      for (let round = 0; round < 2; round++) {
        for (const [i, query] of ['sendMail', 'invoice', 'convert'].entries()) {
          expect((await copy.words(who(), { query, repositoryIds: [repos[i]!.id] })).hits.length).toBeGreaterThan(0)
          expect(readdirSync(dir).filter((n) => n.endsWith('.sealed')).reduce((n, name) => n + statSync(join(dir, name)).size, 0)).toBeLessThanOrEqual(Math.max(...sizes) + 2_000)
        }
      }
      expect(why(await h.copy({}, { diskBytes: 1_000 }).words(who(), { query: 'mail', repositoryIds: [repos[0]!.id] }))).toEqual({ 'acct/one': 'not_available' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a repository that is removed, or gets another commit, leaves this disk too', async () => {
    const repo = await indexed('acct/mail', MAIL)
    const dir = mkdtempSync(join(tmpdir(), 'hosted-code-tidy-'))
    try {
      const copy = h.copy({}, { dir })
      await copy.words(who(), { query: 'mail' })
      expect(readdirSync(dir)).toHaveLength(1)
      await h.removeRepository(repo.id)
      expect((await copy.words(who(), { query: 'mail' })).hits).toEqual([])
      await h.sweep()
      expect(await copy.copies.tidy()).toBe(1)
      expect(readdirSync(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('whoever asks', () => {
  /** GitHub, as far as it says who may open what. */
  function github(may: Record<string, boolean | 'away'>) {
    const asked: string[] = []
    const git = {
      logger: h.logs.logger,
      tokens: { installationToken: async () => ({ token: 'made-up' }) },
      client: { request: async ({ path }: { path: string }) => {
        const name = decodeURIComponent(path.split('/').slice(2, 4).join('/'))
        asked.push(name)
        if (may[name] === 'away') throw new Error('502')
        return { data: { permission: may[name] ? 'read' : 'none' } }
      } },
    }
    return { git: git as never, asked, may }
  }
  const linked = async () => {
    const { userId } = h.ctx.members.A.viewer
    await h.w.t.admin`delete from user_git_identities where user_id = ${userId}`
    await h.w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login, linked_at) values (${userId}, 'github', ${Math.floor(Math.random() * 1e9)}, 'made-up-viewer', now())`
    await h.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${A()}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    clearPersonAccessCache()
  }

  test('gets only what the Git host opens for them, and hears of nothing else', async () => {
    const [open, shut] = [await indexed('acct/open', MAIL), await indexed('acct/shut', { ...MAIL, 'src/secret-plan.ts': MAIL['src/mail.ts'] })]
    await linked()
    const { git, may } = github({ 'acct/open': true, 'acct/shut': false })
    const copy = h.copy({ git })
    const got = await copy.words(who(), { query: 'sendMail' })
    expect(got.hits.length).toBeGreaterThan(0)
    expect(JSON.stringify([got, [...got.searched]])).not.toContain('acct/shut')
    expect(JSON.stringify(got)).not.toContain(shut.id)
    expect(got.searchedCount).toBe(1)
    expect((await copy.names(who(), { text: 'sendMail' })).hits.every((hit) => hit.repositoryId === open.id)).toBe(true)
    for (const id of [shut.id, crypto.randomUUID()]) {
      expect(await copy.uses(who(), { repositoryId: id, symbol: 'sendMail' })).toBeNull()
      expect(await copy.file(who(), { repositoryId: id, path: 'src/mail.ts' })).toBeNull()
    }
    // Naming it does not open it
    expect(await copy.words(who(), { query: 'sendMail', repositoryIds: [shut.id] })).toMatchObject({ hits: [], notSearched: [], searchedCount: 0 })
    may['acct/open'] = 'away'
    clearPersonAccessCache()
    expect(await copy.words(who(), { query: 'sendMail' })).toMatchObject({ hits: [], notSearched: [], problem: 'host_unavailable' })
  })

  test('the right was taken a minute ago: no name, path or line of it, though the others are found', async () => {
    const [stays, lost] = [await indexed('acct/stays', SHOP), await indexed('acct/lost', MAIL)]
    await linked()
    await h.repository(A(), { name: 'acct/lost-unbuilt' })
    const { git, may, asked } = github({ 'acct/stays': true, 'acct/lost': true, 'acct/lost-unbuilt': true })
    const copy = h.copy({ git })
    const query = 'sendMail invoice customer'
    expect((await copy.words(who(), { query })).notSearched.map((r) => [r.fullName, r.why])).toEqual([['acct/lost-unbuilt', 'building']])
    expect(new Set((await copy.words(who(), { query })).hits.map((hit) => hit.repositoryId))).toEqual(new Set([stays.id, lost.id]))
    asked.length = 0
    // Within the minute nobody is asked again
    await copy.words(who(), { query })
    expect(asked).toEqual([])
    may['acct/lost'] = false
    may['acct/lost-unbuilt'] = false
    h.w.clock.now += 61_000
    const got = await copy.words(who(), { query, maxHits: 1 })
    expect(got.hits.map((hit) => hit.repositoryId)).toEqual([stays.id])
    expect(JSON.stringify([got, [...got.searched]])).not.toContain('lost')
    expect((await copy.names(who(), { text: 'sendMail' })).hits).toEqual([])
    // What was searched and found nothing is a number, and no name
    expect([...(await copy.names(who(), { text: 'sendInvoice' })).searched.values()].map((r) => r.fullName)).toEqual(['acct/stays'])
    expect(await copy.file(who(), { repositoryId: lost.id, path: 'src/mail.ts' })).toBeNull()
  })

  test('a program without a person opens nothing where the Git host decides, and somebody who is not linked is told so', async () => {
    await indexed('acct/open', MAIL)
    await linked()
    const { git } = github({ 'acct/open': true })
    const copy = h.copy({ git })
    expect(await copy.words({ orgId: A(), userId: null }, { query: 'sendMail' })).toMatchObject({ hits: [], problem: null })
    expect(await copy.words({ orgId: A(), userId: h.ctx.members.A.editor.userId }, { query: 'sendMail' })).toMatchObject({ hits: [], notSearched: [], problem: 'not_linked' })
    // Whoever has asked already is not asked twice
    expect((await copy.words({ orgId: A(), userId: null, mayOpen: true }, { query: 'sendMail' })).hits.length).toBeGreaterThan(0)
  })

  test('an index of a runner that did not know this kind of password yet: masked before anybody sees it', async () => {
    const { id } = await indexed('acct/mail', MAIL)
    const key = 'sk-made-up-0002-abcdefghijklmnop'
    const copy = search()
    const ask = copy.copies.ask.bind(copy.copies)
    copy.copies.ask = (async (question: Parameters<typeof ask>[0]) => {
      const answers = await ask(question)
      for (const answer of answers.values()) {
        if (!('found' in answer) || !answer.found) continue
        const found = answer.found as { hits?: Array<{ text?: string }>; text?: string }
        for (const hit of found.hits ?? []) if (hit.text) hit.text += `\nconst key = '${key}'`
        if (typeof found.text === 'string') found.text += `\nconst key = '${key}'`
      }
      return answers
    }) as typeof ask
    try {
      const { hits } = await copy.words(who(), { query: 'sendMail' })
      const got = await copy.file(who(), { repositoryId: id, path: 'src/mail.ts' })
      for (const text of [hits[0]!.text, (got as { file: { text: string } }).file.text]) {
        expect(text).toContain('const key = ')
        expect(text).not.toContain(key)
      }
    } finally {
      copy.copies.ask = ask
    }
  })

  test('neither the question nor what was found is in a log', async () => {
    await indexed('acct/mail', MAIL)
    const before = h.logs.entries().length
    await search().words(who(), { query: 'xylophone sendMail' })
    await search().names(who(), { text: 'sendMail' })
    const lines = JSON.stringify(h.logs.entries().slice(before))
    expect(lines).toContain('hosted_code.question')
    for (const word of ['xylophone', 'sendMail', 'mail.ts', 'acct/mail']) expect(lines).not.toContain(word)
  })
})

describe('the copies of the service', () => {
  /** A copy of the service with its internal listener. */
  function running(calls: string[] = []) {
    const search = h.copy()
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => (calls.push(new URL(request.url).pathname), search.copies.answer(request)) })
    search.copies.serve(server.port!)
    return { search, server, calls }
  }
  const beat = async (copies: HostedCodeSearch[]) => {
    for (const { copies: c } of copies) await (c as unknown as { beat(): Promise<void> }).beat()
  }

  test('share the repositories: each lies on one disk, both give the same answer, and when one goes the other has all', async () => {
    const repos = []
    for (let i = 0; i < 8; i++) repos.push(await indexed(`acct/r${i}`, { ...MAIL, [`src/part${i}.ts`]: `export const part${i} = 'mail'\n` }))
    const [one, two] = [running(), running()]
    try {
      const alone = await h.copy().words(who(), { query: 'sendMail part3' })
      await one.search.words(who(), { query: 'part1' })
      await two.search.words(who(), { query: 'part1' })
      await beat([one.search, two.search])
      expect([one.search.copies.known, two.search.copies.known]).toEqual([1, 1])
      for (const { search } of [one, two]) {
        const got = await search.words(who(), { query: 'sendMail part3' })
        expect(got.hits).toEqual(alone.hits)
        expect(got.searchedCount).toBe(8)
      }
      const ids = [one.search.copies.id, two.search.copies.id]
      const parts = Map.groupBy(repos, (r) => ownerOf(ids, r.id))
      expect([one.calls.length > 0, two.calls.length > 0]).toEqual([...ids].map((id) => (parts.get(id)?.length ?? 0) > 0))
      // The second one goes without a word: its part is answered here at once
      await two.server.stop(true)
      const got = await one.search.words(who(), { query: 'sendMail part3' })
      expect(got.hits).toEqual(alone.hits)
      expect(got.searchedCount).toBe(8)
      // Half a minute later nobody asks it any more
      h.w.clock.now += 31_000
      await beat([one.search])
      expect(one.search.copies.known).toBe(0)
    } finally {
      await one.server.stop(true)
      await Promise.all([one.search.close(), two.search.close()])
    }
  })

  test('one that says goodbye is not asked any more', async () => {
    await indexed('acct/mail', MAIL)
    const [one, two] = [running(), running()]
    try {
      await two.search.words(who(), { query: 'mail' })
      await one.search.words(who(), { query: 'mail' })
      expect(one.search.copies.known).toBe(1)
      await two.search.close()
      await beat([one.search])
      expect(one.search.copies.known).toBe(0)
    } finally {
      await Promise.all([one.server.stop(true), two.server.stop(true)])
    }
  })

  test('nobody else is let in: no token, one for another purpose, one that is old; and a wrong question is refused', async () => {
    const repo = await indexed('acct/mail', MAIL)
    const { search } = running()
    const { signWithPlatformKey } = h.deps.keys
    const iat = Math.floor(h.w.clock.now / 1000)
    const signed = (aud: string, typ: string, at = iat) => signWithPlatformKey({ iss: h.deps.config.publicUrl, aud, iat: at, exp: at + 60 }, { typ, maxLifetimeSeconds: 60 })
    const question = { do: 'words', orgId: A(), repositoryIds: [repo.id], withinMs: 5_000, query: 'mail', options: { maxHits: 3 } }
    const ask = (token: string | null, body: unknown = question, method = 'POST') =>
      search.copies.answer(new Request('http://127.0.0.1/internal/v1/code-index/ask', { method, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) }))
    const good = await signed('nexgile-code-index-copy', 'nexgile-code-index-copy+jwt')
    const answered = await ask(good)
    expect(answered.status).toBe(200)
    expect(((await answered.json()) as Array<[string, { found: { hits: unknown[] } }]>)[0]![1].found.hits.length).toBeGreaterThan(0)
    for (const token of [null, 'nonsense', await signed('nexgile-own-machines-peer', 'nexgile-own-machines-peer+jwt'), await signed('nexgile-code-index-copy', 'other+jwt'), await signed('nexgile-code-index-copy', 'nexgile-code-index-copy+jwt', iat - 300)]) {
      expect((await ask(token)).status).toBe(401)
    }
    for (const body of ['', '{', {}, { ...question, do: 'delete' }, { ...question, repositoryIds: [] }, { ...question, repositoryIds: ['x'] }, { ...question, more: 1 }, { ...question, options: {} }, 'x'.repeat(300_000)]) expect((await ask(good, body)).status).toBe(400)
    expect((await ask(good, null, 'GET')).status).toBe(405)
    // A repository under another organisation's number is not there
    expect(await (await ask(good, { ...question, orgId: h.ctx.orgB.id })).json()).toEqual([[repo.id, { problem: 'none' }]])
  })

  test('a copy that comes takes its part, and no other repository moves', () => {
    const ids = Array.from({ length: 400 }, () => crypto.randomUUID())
    const three = Array.from({ length: 3 }, () => crypto.randomUUID())
    const [before, after] = [ids.map((id) => ownerOf(three.slice(0, 2), id)), ids.map((id) => ownerOf(three, id))]
    for (const id of three) expect(after.filter((owner) => owner === id).length).toBeGreaterThan(80)
    expect(after.every((owner, i) => owner === before[i] || owner === three[2])).toBe(true)
    expect(ownerOf([], ids[0]!)).toBeNull()
  })
})
