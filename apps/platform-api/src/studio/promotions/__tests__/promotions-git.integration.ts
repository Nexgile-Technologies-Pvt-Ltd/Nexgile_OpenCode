/**
 * BLD-9: one branch comes into another one as a pull request, on each of the Git hosts, over a real repository: it is opened, renewed, merged from Studio and at
 * the host, closed, taken back, and what came is brought back.
 * Run by `bun run test:platform promotions-git` with TEST_DATABASE_URL; one host alone with TALKING_HOST.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioFileInput } from '@nexgile/platform-client'
import { TALKING } from '../../../../test/helpers/talking.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { HostRequestError } from '../../../specs/repo-sync/host-error-types.ts'
import { hostWith } from '../../git/__tests__/git-world.ts'
import { DRAFTS } from '../../ontology/__tests__/map-world.ts'
import { reportOf } from '../../releases/__tests__/releases-world.ts'
import { decide, refused } from './promotions-world.ts'
import { promotionsGitWorld, type PromotionsGitWorld } from './promotions-git-world.ts'

setDefaultTimeout(120_000)

const file = (path: string, content: string): StudioFileInput => ({ path, content })
const FLOW = 'workflows/pay.yaml'
const flow = (...steps: string[]): string => `# How it is paid\nid: pay\nsteps:\n${steps.map((step, i) => `  - id: s${i}\n    title: ${step}\n    kind: agent\n`).join('')}`
const LETTER = 'documents/letter.md'
const letter = (words: string): string => `---\nid: letter\ntitle: Letter\n---\n${words}\n`
const FILES = [file(FLOW, flow('Read it', 'Pay it')), file(LETTER, letter('Dear customer')), file('documents/old.md', letter('Old'))]

const only = process.env.TALKING_HOST
for (const name of TALKING.filter((one) => !only || one === only)) {
  describe(`a pull request at ${name}`, () => {
    let x: PromotionsGitWorld
    beforeAll(async () => {
      x = await promotionsGitWorld(`bld9${TALKING.indexOf(name)}`, name)
    }, 180_000)
    afterAll(() => x?.close(), 60_000)
    beforeEach(() => {
      x.g.w.clock.now += 61_000
      Object.assign(x.state, { around: undefined, isAway: false, needs: null })
      x.g.env.host = () => x.host.under.host
    })
    const inStep = async (id: string): Promise<void> => {
      expect(await x.g.connection(id)).toMatchObject({ state: 'in_step', problem: null })
    }

    test('is opened with one commit, shows its checks and comments, and a person merges it from Studio', async () => {
      const { main, form, folder, branch } = await x.start(FILES)
      await x.p.save(form, [file(FLOW, flow('Read the letter', 'Pay it')), file('documents/new.md', letter('New'))], x.eddie, ['documents/old.md'])
      await x.g.work()
      expect((await x.p.look(form, main)).ways).toEqual({ direct: null, pull_request: null })
      const asked = await x.p.bring(form, main, x.eddie, { way: 'pull_request', message: 'The new form' })
      expect(asked).toMatchObject({ way: 'pull_request', state: 'open', ended: null, request: { number: null, at: 'making', changedThere: false, problem: null } })
      refused(await x.p.step(main, asked.id, 'merge', x.eddie, { head: 'a'.repeat(40), way: 'merge' }), 409, 'conflict')
      expect(refused(await x.p.ask(form, main), 409, 'conflict')).toMatchObject({ reason: 'waits_already', promotion: asked.id })
      await x.g.work()
      const open = await x.read(main, asked)
      const number = open.request!.number!
      expect(open).toMatchObject({ state: 'open', request: { at: 'open', changedThere: false, problem: null } })
      expect(open.request!.url).toMatch(x.host.under.pullRequestUrl)
      const pull = await x.host.under.pullRequest(number)
      expect(pull).toMatchObject({ base: 'main', title: 'Refunds: The new form' })
      expect(pull.head).toMatch(new RegExp(`^nexgile/studio/${branch}-into-main-[0-9a-f]{8}$`))
      expect(pull.body).toContain(`Bring "${branch}" into "main": version 2 of the project "Refunds" in Nexgile Studio, 3 files.`)
      expect(pull.body).toContain(`/studio/projects/${main}/git?bring=${asked.id}`)
      // one commit on top of the branch into which it goes, with the files of the project alone
      expect(x.git.count('main', pull.head)).toBe(1)
      expect(x.git.changes(x.git.head('main')!, pull.head).map(({ path }) => path).sort()).toEqual(['documents/new.md', FLOW].map((path) => `${folder}/${path}`))
      expect(x.inGit(folder, pull.head)).toEqual(await x.p.files(form))
      expect((await x.p.branches(main)).outside!.branches.map(({ name: one }) => one)).not.toContain(pull.head)

      await x.host.driver.build(number, 'failed')
      await x.host.voice('olaf').send({ number, head: x.host.head(number), decision: 'comment', body: 'Is this <b>right</b>?', comments: [] }, { tries: async () => {}, stands: async () => {}, gone: async () => {} })
      const seen = await x.p.atHost(main, asked.id)
      expect(seen).toMatchObject({ number, state: 'open', head: x.host.head(number), me: { account: 'linked', login: x.host.names.vera }, more: false })
      expect(seen.checks.map(({ state }) => state)).toContain('failed')
      expect(seen.conversations!.flatMap(({ comments }) => comments.map(({ text }) => text)).join('\n')).toContain('right')
      expect(seen.ways.length).toBeGreaterThan(0)
      expect((await x.p.atHost(main, asked.id, x.victor)).me).toMatchObject({ account: 'not_linked', login: null })

      expect((await x.p.get(main, asked.id)).may).toMatchObject({ merge: true, withdraw: true, renew: true })
      expect((await x.p.get(main, asked.id, x.victor)).may).toMatchObject({ merge: false, withdraw: false, renew: false })
      refused(await x.p.step(main, asked.id, 'merge', x.victor, { head: seen.head, way: seen.ways[0] }), 403, 'forbidden')
      expect(refused(await x.p.step(main, asked.id, 'merge', x.olivia, { head: seen.head, way: seen.ways[0] }), 409, 'conflict')).toMatchObject({ reason: 'account', needs: 'not_linked' })
      expect(refused(await x.p.step(main, asked.id, 'merge', x.eddie, { head: 'a'.repeat(40), way: seen.ways[0] }), 409, 'conflict')).toMatchObject({ reason: 'head_moved', head: seen.head })
      expect(x.host.isMerged(number)).toBe(false)

      // the host says no at the last moment, and nothing is half done
      const before = [x.git.head('main'), await x.p.newest(main)]
      x.state.around = () => async () => ({ status: 405, headers: new Headers(), body: { message: 'Two approvals are missing' }, words: 'Two approvals are missing' })
      expect(refused(await x.p.step(main, asked.id, 'merge', x.eddie, { head: seen.head, way: seen.ways[0] }), 409, 'conflict')).toMatchObject({ reason: 'host', words: expect.stringContaining('Two approvals are missing') })
      await x.g.work()
      expect([x.git.head('main'), await x.p.newest(main), (await x.read(main, asked)).state]).toEqual([...before, 'open'])
      x.state.around = undefined

      const res = await x.p.step(main, asked.id, 'merge', x.eddie, { head: seen.head, way: seen.ways[0] })
      expect([res.status, res.text]).toEqual([200, expect.stringMatching(/"state":"(merged|asked)"/)])
      await x.g.work()
      if (!x.host.isMerged(number)) await x.minute()
      const done = await x.read(main, asked)
      expect(done).toMatchObject({ state: 'done', target: { before: 1, version: 2 }, changedFiles: 3, request: { number, problem: null } })
      expect(await x.p.files(main)).toEqual(await x.p.files(form))
      expect((await x.g.versions(main))[0]).toMatchObject({ version: 2, author: { id: x.eddie.userId } })
      expect(await x.p.look(form, main)).toMatchObject({ files: { total: 0 }, comes: 0 })
      expect((await x.p.branches(main)).branches.find(({ id }) => id === form)).toMatchObject({ ahead: 0, behind: 0 })
      await inStep(main)
      await inStep(form)
      expect(x.inGit(folder)).toEqual(await x.p.files(main))
      // pressed twice
      expect((await x.p.step(main, asked.id, 'merge', x.eddie, { head: seen.head, way: seen.ways[0] })).body).toEqual({ state: 'merged' })

      // and back again, as a commit of its own
      const undone = await x.p.undo(done)
      expect(undone.undone).toMatchObject({ version: 3 })
      await x.g.work()
      expect(await x.p.files(main)).toEqual(await x.p.files(main, x.eddie, 1))
      expect(x.inGit(folder)).toEqual(await x.p.files(main))
    })

    test('waits while a check never ends: the page says so, nothing else happens, and a person takes it back', async () => {
      const { main, form } = await x.start(FILES)
      await x.p.save(form, [file('documents/new.md', letter('New'))], x.eddie)
      const asked = await x.request(form, main)
      await x.host.driver.build(asked.request!.number!, 'running')
      for (let hour = 0; hour < 3; hour++) {
        x.g.w.clock.now += 3_600_000
        await x.minute()
      }
      expect((await x.p.atHost(main, asked.id)).checks.map(({ state }) => state)).toContain('pending')
      expect(await x.read(main, asked)).toMatchObject({ state: 'open', request: { number: asked.request!.number, problem: null } })
      expect([await x.p.newest(main), (await x.p.get(main, asked.id)).may.withdraw]).toEqual([1, true])
      expect((await x.p.step(main, asked.id, 'withdraw', x.eddie)).status).toBe(200)
      expect((await x.read(main, asked)).state).toBe('withdrawn')
    })

    test('is merged at the host as one commit, and Studio sees it within a minute', async () => {
      const { main, form, folder } = await x.start(FILES)
      await x.p.save(form, [file(FLOW, flow('Read the letter', 'Pay it'))])
      const open = await x.request(form, main)
      // something of both: a file in Studio, and one that somebody pushed to the folder just before
      await x.p.save(main, [file('documents/beside.md', letter('Beside'))], x.adam)
      await x.g.work()
      x.git.write('main', { [`${folder}/documents/pushed.md`]: letter('Pushed') })
      await x.merge(open, true)
      await x.minute()
      expect(await x.read(main, open)).toMatchObject({ state: 'done', changedFiles: 1, request: { number: open.request!.number } })
      expect(await x.told(open)).toEqual([[x.eddie.userId, 'came_in', null]])
      const files = await x.p.files(main)
      expect(files).toMatchObject({ [FLOW]: flow('Read the letter', 'Pay it'), 'documents/beside.md': letter('Beside'), 'documents/pushed.md': letter('Pushed') })
      expect(x.inGit(folder)).toEqual(files)
      expect((await x.p.look(form, main)).files.total).toBe(0)
      // what others had is no part of it: bringing it back leaves it
      await x.p.undo(await x.read(main, open))
      expect(await x.p.files(main)).toEqual({ ...files, [FLOW]: flow('Read it', 'Pay it') })
    })

    test('gets something newer of the branch, and a new one when the target went on', async () => {
      const { main, form, folder } = await x.start(FILES)
      await x.p.save(form, [file(FLOW, flow('Read the letter', 'Pay it')), file(LETTER, letter('Dear customer,'))])
      const open = await x.request(form, main)
      const first = open.request!.number!
      await x.p.save(form, [file(LETTER, letter('Dear customer')), file('documents/more.md', letter('More'))])
      expect((await x.p.get(main, open.id)).stale).toBe('source')
      const newest = { version: await x.p.newest(form), target: await x.p.newest(main) }
      expect((await x.p.step(main, open.id, 'renew', x.eddie, newest)).body).toMatchObject({ state: 'open', source: { version: 3 }, request: { number: first, at: 'making' } })
      await x.g.work()
      expect(await x.read(main, open)).toMatchObject({ request: { number: first, at: 'open', changedThere: false } })
      const { head } = await x.host.under.pullRequest(first)
      expect([x.git.count('main', head), x.inGit(folder, head)]).toEqual([2, await x.p.files(form)])

      // the target changes the same place: the request stands on something old, and a person decides
      await x.p.save(main, [file(FLOW, flow('Read all of it', 'Pay it'))], x.adam)
      await x.g.work()
      expect((await x.p.get(main, open.id)).stale).toBe('conflicts')
      const now = { version: await x.p.newest(form), target: await x.p.newest(main) }
      expect(refused(await x.p.step(main, open.id, 'renew', x.eddie, now), 409, 'conflict')).toMatchObject({ reason: 'both_changed', open: 1 })
      const { conflicts } = await x.p.look(form, main)
      expect((await x.p.step(main, open.id, 'renew', x.eddie, { ...now, decisions: decide(conflicts, 'mine') })).status).toBe(200)
      await x.g.work()
      const second = await x.read(main, open)
      expect(second.request!.number).toBeGreaterThan(first)
      expect(await x.host.requests.requestToRead(first)).toMatchObject({ state: 'closed' })
      expect(x.git.head(head)).toBeNull()
      expect(await x.host.under.pullRequest(second.request!.number!)).toMatchObject({ body: expect.stringContaining('A person decided about each in Studio.') })
      await x.merge(second)
      await x.minute()
      expect(await x.read(main, open)).toMatchObject({ state: 'done', decided: 1 })
      expect(await x.p.files(main)).toEqual(await x.p.files(form))
      expect(x.inGit(folder)).toEqual(await x.p.files(main))
      await inStep(main)
    })

    test('ends when somebody closes it there, takes it back here, or deletes the branch', async () => {
      const { main, form } = await x.start(FILES)
      await x.p.save(form, [file(FLOW, flow('Read the letter', 'Pay it'))])
      const one = await x.request(form, main)
      await x.closeThere(one)
      await x.minute()
      expect(await x.read(main, one)).toMatchObject({ state: 'closed', target: { version: null } })
      expect(await x.told(one)).toEqual([[x.eddie.userId, 'closed', null]])
      refused(await x.p.step(main, one.id, 'withdraw'), 409, 'conflict')

      const two = await x.request(form, main)
      expect(two.request!.number).toBeGreaterThan(one.request!.number!)
      const { head } = await x.host.under.pullRequest(two.request!.number!)
      expect((await x.p.step(main, two.id, 'withdraw')).body).toMatchObject({ state: 'withdrawn' })
      await x.g.work()
      expect(await x.host.requests.requestToRead(two.request!.number!)).toMatchObject({ state: 'closed' })
      expect(x.git.head(head)).toBeNull()

      const three = await x.request(form, main)
      expect((await x.g.w.call(x.eddie, 'DELETE', `/api/v1/orgs/${x.g.A}/studio/projects/${main}/branches/${form}?version=${await x.p.newest(form)}`)).status).toBe(204)
      await x.g.work()
      expect(await x.read(main, three)).toMatchObject({ state: 'withdrawn', source: { id: null } })
      expect(await x.host.requests.requestToRead(three.request!.number!)).toMatchObject({ state: 'closed' })
      expect(await x.p.newest(main)).toBe(1)
    })

    test('into a protected branch comes with the yes of somebody who may release, and for no other commit', async () => {
      const { main, form, folder } = await x.start(FILES)
      await x.p.protect(main, main, x.olivia)
      await x.p.save(form, [file(FLOW, flow('Read the letter', 'Pay it'))])
      const open = await x.request(form, main)
      const details = await x.p.get(main, open.id)
      expect([details.needs!.yes!.because, details.may.merge]).toEqual([['protected'], false])
      const { head, ways } = await x.p.atHost(main, open.id)
      expect(refused(await x.p.step(main, open.id, 'merge', x.eddie, { head, way: ways[0] }), 409, 'conflict').reason).toBe('needs_yes')
      expect((await x.p.step(main, open.id, 'answer', x.adam, { said: 'yes', note: 'Good', target: 1 })).body).toMatchObject({ state: 'open', answers: [{ said: 'yes' }] })
      expect(await x.p.get(main, open.id)).toMatchObject({ needs: { yes: null }, may: { merge: true } })
      expect(await x.told(open)).toEqual([[x.eddie.userId, 'yes', x.adam.userId]])
      await x.merge(open)
      await x.minute()
      expect(await x.read(main, open)).toMatchObject({ state: 'done', target: { version: 2 } })
      expect((await x.told(open)).map(([who, what]) => [who, what]).sort()).toEqual([[x.adam.userId, 'came_in'], [x.eddie.userId, 'came_in']].sort())
      await inStep(main)

      // somebody pushes to the second one after the yes: what is merged there is not what they saw
      await x.p.save(form, [file(FLOW, flow('Read the letter', 'Book it'))])
      const next = await x.request(form, main)
      await x.p.step(main, next.id, 'answer', x.adam, { said: 'yes', target: 2 })
      await x.pushTo(next, { [`${folder}/${FLOW}`]: flow('Read the letter', 'Give it away') })
      await x.minute()
      expect(await x.p.get(main, next.id)).toMatchObject({ promotion: { request: { changedThere: true } }, needs: { yes: { because: ['protected', 'changed_there'] } }, may: { merge: false, renew: false } })
      expect(refused(await x.p.step(main, next.id, 'renew', x.eddie, { version: await x.p.newest(form), target: 2 }), 409, 'conflict').reason).toBe('changed_there')
      expect(refused(await x.p.step(main, next.id, 'merge', x.eddie, { head: x.host.head(next.request!.number!), way: ways[0] }), 409, 'conflict').reason).toBe('changed_there')
      await x.merge(next)
      await x.minute()
      expect(await x.p.newest(main)).toBe(2)
      expect((await x.g.connection(main)).problem).toMatchObject({ code: 'protected_here' })
      expect(await x.read(main, next)).toMatchObject({ state: 'open', request: { at: 'merged' } })
      refused(await x.p.step(main, next.id, 'withdraw'), 409, 'conflict')
      // a person who may release looks at what is there, and lets it in
      await x.g.decide(main, { take: 'git' }, x.adam)
      await x.g.work()
      expect(await x.read(main, next)).toMatchObject({ state: 'done', target: { version: 3 } })
      expect((await x.p.files(main))[FLOW]).toBe(flow('Read the letter', 'Give it away'))
      await inStep(main)

      // also when whoever asked for it may release: they have not seen what somebody put on top of it
      await x.p.save(form, [file(FLOW, flow('Open the letter', 'Book it'))])
      const third = await x.request(form, main, x.olivia)
      expect((await x.p.get(main, third.id)).needs).toMatchObject({ yes: null })
      await x.pushTo(third, { [`${folder}/${FLOW}`]: flow('Open the letter', 'Give half of it away') })
      await x.minute()
      expect((await x.p.get(main, third.id)).needs!.yes!.because).toEqual(['protected', 'changed_there'])
      await x.merge(third)
      await x.minute()
      expect([await x.p.newest(main), (await x.g.connection(main)).problem]).toMatchObject([3, { code: 'protected_here' }])
      if (name !== 'GitHub') return
      // GitHub says who merged it: a person who may release the project and looked at it there
      await x.g.w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login) values (${x.adam.userId}, 'github', 7001, 'olaf-there') on conflict do nothing`
      await x.g.decide(main, { take: 'git' }, x.adam)
      await x.g.work()
      await x.p.save(form, [file(FLOW, flow('Open the envelope', 'Book it'))])
      const fourth = await x.request(form, main)
      await x.pushTo(fourth, { [`${folder}/${FLOW}`]: flow('Open the envelope', 'Ask twice first') })
      await x.merge(fourth)
      await x.tellOfMerge(7001)
      await x.minute()
      expect(await x.read(main, fourth)).toMatchObject({ state: 'done', target: { version: 5 } })
      expect((await x.p.files(main))[FLOW]).toBe(flow('Open the envelope', 'Ask twice first'))
    })

    test('goes the way of the organisation from development through the test to live, and every step holds', async () => {
      const LIMIT = 'agents/letter-reader.yaml'
      const reader = DRAFTS.find(({ path }) => path === LIMIT)!
      const limit = (most: number, title = 'Reads the letter') => file(LIMIT, reader.content.replace(/^max_model_calls: .*$/m, `max_model_calls: ${most}`).replace(/^title: .*$/m, `title: ${title}`))
      const { main, form, folder, branch } = await x.start([...DRAFTS.filter((one) => one !== reader), limit(10), file(LETTER, letter('Dear customer'))])
      const call = async (who: Person, method: string, path: string, body?: unknown) => {
        const answer = await x.g.w.call(who, method, `/api/v1/orgs/${x.g.A}/studio${path}`, body)
        expect([answer.status < 300, answer.text.slice(0, 300)]).toEqual([true, expect.any(String)])
        return answer.body
      }
      const needs = { tests: false, second: false, people: [], title: null, judge: null }
      const inTest = `test-of-${branch}`
      const way = await call(x.olivia, 'POST', '/ways', {
        name: `Way of ${branch}`, isDefault: false, steps: [
          { id: null, name: 'Development', branch: { kind: 'others' }, needs, places: [] }, { id: null, name: 'Test', branch: { kind: 'named', name: inTest }, needs, places: [] },
          { id: null, name: 'Live', branch: { kind: 'main' }, needs: { ...needs, tests: true, second: true }, places: [] },
        ],
      })
      await call(x.olivia, 'PUT', `/projects/${main}/way`, { choice: 'own', wayId: way.id })
      const test = await x.p.branch(main, inTest, x.adam)
      await x.p.save(test, [limit(50)], x.adam)
      await call(x.eddie, 'POST', `/projects/${form}/way/values`, { file: LIMIT, path: ['max_model_calls'] })
      await x.p.save(form, [limit(1, 'Reads all letters'), file(LETTER, letter('Dear customer, hello'))])
      await x.g.work()
      expect(refused(await x.p.ask(form, main, x.eddie, { way: 'pull_request' }), 409, 'conflict')).toEqual({ reason: 'skips_step', step: { id: way.steps[1].id, name: 'Test' } })

      // into the test: its limit stays, in the pull request too, and it waits for a yes
      const one = await x.request(form, test)
      expect(x.inGit(folder, (await x.host.under.pullRequest(one.request!.number!)).head)).toMatchObject({ [LIMIT]: limit(50, 'Reads all letters').content, [LETTER]: letter('Dear customer, hello') })
      expect((await x.p.get(main, one.id)).needs).toMatchObject({ yes: { because: ['protected'] }, step: { kind: 'next', to: { name: 'Test' } } })
      await x.p.step(main, one.id, 'answer', x.adam, { said: 'yes', target: 2 })
      await x.merge(one)
      await x.minute()
      expect(await x.read(main, one)).toMatchObject({ state: 'done' })
      expect((await x.p.files(test))[LIMIT]).toBe(limit(50, 'Reads all letters').content)

      // into live: first the tests, then a second person
      expect(refused(await x.p.ask(test, main, x.eddie, { way: 'pull_request' }), 409, 'conflict')).toEqual({ reason: 'step_not_ready', missing: ['tests'] })
      const report = await reportOf(new Map(Object.entries(await x.p.files(test)).map(([path, content]) => [path, new TextEncoder().encode(content)])), { at: new Date(x.g.w.clock.now - 3_600_000) })
      await call(x.eddie, 'POST', `/projects/${test}/test-reports`, { content: Buffer.from(report).toString('base64') })
      const two = await x.request(test, main)
      expect(await x.p.get(main, two.id)).toMatchObject({ needs: { yes: { because: ['protected', 'second'] }, step: { to: { name: 'Live' }, tests: { ok: true }, second: { ok: false } } }, may: { merge: false } })
      const { head, ways } = await x.p.atHost(main, two.id)
      expect(refused(await x.p.step(main, two.id, 'merge', x.eddie, { head, way: ways[0] }), 409, 'conflict').reason).toBe('needs_yes')
      // somebody merges it at the host all the same: it does not come in
      await x.merge(two)
      await x.minute()
      expect([await x.p.newest(main), (await x.g.connection(main)).problem]).toMatchObject([1, { code: 'protected_here' }])
      expect(await x.read(main, two)).toMatchObject({ state: 'open', request: { at: 'merged' } })
      // until a second person has said yes: Adam wrote something of the test, so his yes would not bring it on, and is not taken
      expect(refused(await x.p.step(main, two.id, 'answer', x.adam, { said: 'yes', target: 1 }), 409, 'conflict').reason).toBe('not_yours')
      await x.minute()
      expect(await x.p.get(main, two.id)).toMatchObject({ promotion: { state: 'open', target: { version: null }, answers: [] }, needs: { yes: { because: ['protected', 'second'] } } })
      expect((await x.p.step(main, two.id, 'answer', x.olivia, { said: 'yes', target: 1 })).status).toBe(200)
      await x.minute()
      const live = await x.read(main, two)
      expect(live).toMatchObject({ state: 'done', target: { version: 2 } })
      const files = await x.p.files(main)
      expect(files).toMatchObject({ [LIMIT]: limit(10, 'Reads all letters').content, [LETTER]: letter('Dear customer, hello') })
      expect(x.inGit(folder)).toEqual(files)
      await inStep(main)
      // and back: live is as before, with a letter that came later
      await x.p.save(main, [file('documents/later.md', letter('Later'))], x.adam)
      await x.p.undo(live, x.adam)
      expect(await x.p.files(main)).toEqual({ ...(await x.p.files(main, x.eddie, 1)), 'documents/later.md': letter('Later') })
    })

    test('is there once, wherever the program stops while it makes it', async () => {
      const { main, form } = await x.start(FILES)
      const { host } = x.host.under
      const steps = new Set<string>()
      await x.p.save(form, [file(FLOW, flow('Read it', 'Step 0'))])
      const { id } = await x.p.bring(form, main, x.eddie, { way: 'pull_request' })
      // each call once goes wrong before the host has it, and once after that: the answer is lost
      x.g.env.host = () => hostWith(host, async (when, call) => {
        if (!['createBranch', 'createBlob', 'createTree', 'createCommit', 'commitFiles', 'updateBranch', 'openPullRequest', 'findOpenPullRequest', 'getBranchHead'].includes(call) || steps.has(`${when} ${call}`)) return
        steps.add(`${when} ${call}`)
        throw new HostRequestError('gitlab', 'made up', 503, 'made up', true)
      })
      for (let round = 0; round < 40 && (await x.p.get(main, id)).promotion.request!.number === null; round++) await x.minute()
      x.g.env.host = () => host
      // it waits longer each time, and ten minutes at most
      for (let round = 0; round < 11 && (await x.p.get(main, id)).promotion.request!.problem; round++) await x.minute()
      const open = (await x.p.get(main, id)).promotion
      expect([open.request!.number, open.request!.problem, steps.size > 5]).toEqual([expect.any(Number), null, true])
      const { items } = await x.host.requests.openRequests(100)
      expect(items.filter(({ headRef }) => headRef.includes(id.replaceAll('-', '').slice(-8))).map(({ number }) => number)).toEqual([open.request!.number!])
      await x.merge(open)
      await x.minute()
      expect(await x.read(main, open)).toMatchObject({ state: 'done' })
      expect(await x.p.files(main)).toEqual(await x.p.files(form))
    })
  })
}
