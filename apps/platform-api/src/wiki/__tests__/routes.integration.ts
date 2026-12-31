/** WIS-3: the routes of a repository's wiki: who may do what, what a person changes, the limits, and two people at once. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ORG_ROLES, type Wiki, type WikiSettingsBody } from '@nexgile/platform-client'
import { firstTimes, whileDbAway } from '../../../test/helpers/db-away.ts'
import { GitHubError } from '../../modules/git/github/client.ts'
import { STOP_LOOK_MS } from '../run.ts'
import { madeUpRepository } from './made-up-repository.ts'
import { wikiWorld, type WikiWorld } from './wiki-world.ts'

let x: WikiWorld
beforeAll(async () => {
  x = await wikiWorld()
  // the clock stands still here: every repository would count as just connected (jobs.integration.ts tries that)
  for (const [who, orgId] of [[x.P.owner, x.A], [x.outsider, x.c.orgB.id]] as const) expect((await x.api.call(who, 'PUT', `/api/v1/orgs/${orgId}/wiki-settings`, { expectedVersion: 0, isAutomatic: false, monthlyUsd: 100 })).status).toBe(200)
}, 120_000)
afterAll(() => x?.close(), 60_000)

const FILES = madeUpRepository(20)
const settingsOf = (wiki: Wiki, over: Partial<WikiSettingsBody> = {}): WikiSettingsBody => ({
  expectedVersion: wiki.version, isOn: true, pace: 'hour', monthlyUsd: 20, audience: '', language: 'en', leftOut: [], model: null, ...over,
})

describe('from nothing to a wiki', () => {
  test('nobody asked yet: the page says what it would cost at most, and everybody may read that', async () => {
    const repo = await x.repository(FILES)
    expect(await x.wiki(repo.id)).toMatchObject({
      repository: { id: repo.id, fullName: repo.name, provider: 'github', defaultBranch: 'main' }, settings: null, file: null, version: 0, commit: null, pages: [], run: null, month: { usd: 0, limitUsd: 20 }, problem: null, models: ['made-up'], may: { manage: false, edit: false },
    })
    expect((await x.wiki(repo.id, x.P.editor)).may).toEqual({ manage: false, edit: true })
    expect((await x.wiki(repo.id, x.P.admin)).may).toEqual({ manage: true, edit: true })
  })

  test('an admin asks for it, the pages come one after the other, and each is read with its lines', async () => {
    const repo = await x.repository(FILES)
    const asked = await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    expect([asked.status, asked.body.wiki.run.state, asked.body.wiki.settings.pace]).toEqual([202, 'waiting', 'hour'])
    expect(await x.work()).toBeGreaterThan(0)
    const wiki = await x.wiki(repo.id)
    expect(wiki.run).toMatchObject({ kind: 'first', state: 'done', problem: null })
    expect(wiki.run!.costUsd).toBeGreaterThan(0)
    expect(wiki.month.usd).toBe(wiki.run!.costUsd)
    expect(wiki.commit).toBe(repo.host.branches.get('main')!)
    expect(wiki.pages.length).toBeGreaterThan(4)
    expect(wiki.pages.map((page) => page.slug)).toContain('start-and-test-it')
    for (const { slug, title } of wiki.pages) {
      const page = await x.page(repo.id, slug)
      expect(page).toMatchObject({ slug, title, commit: wiki.commit })
      for (const section of page.sections) {
        expect(section.byHand).toBeNull()
        for (const lines of section.lines) {
          const text = repo.host.fileAt('main', lines.path)!
          expect(text.split('\n').length).toBeGreaterThanOrEqual(lines.to)
          expect(lines).toMatchObject({ isChanged: false, url: expect.stringContaining(`/blob/${wiki.commit}/`) })
        }
      }
    }
    expect((await x.audits(repo.id)).map((row) => [row.action, row.actor, row.details.all])).toEqual([['wiki.write_requested', 'user', false]])
    const setup = await x.page(repo.id, 'start-and-test-it')
    const [word] = JSON.stringify(setup.sections.map((section) => section.blocks)).match(/[a-z]{9,}/)!
    const hits = (await x.api.call(x.P.viewer, 'GET', `${x.at(repo.id)}/search?q=${encodeURIComponent(word!.toUpperCase())}`)).body.hits
    expect(hits.map((hit: { page: string }) => hit.page)).toContain(setup.slug)
    expect(hits.every((hit: { page: string; text: string; title: string; heading: string }) => `${hit.text} ${hit.title} ${hit.heading}`.toLowerCase().includes(word!))).toBe(true)
    expect((await x.api.call(x.P.viewer, 'GET', `${x.at(repo.id)}/search?q=${encodeURIComponent('100% _nothing_ of it')}`)).body.hits).toEqual([])
    const listed = (await x.api.call(x.P.viewer, 'GET', `/api/v1/orgs/${x.A}/wikis?query=${encodeURIComponent(repo.name)}`)).body.items.filter((item: { repository: { id: string } }) => item.repository.id === repo.id)
    expect(listed).toEqual([{ repository: wiki.repository, state: 'ready', pages: wiki.pages.length, commit: wiki.commit, checkedAt: wiki.checkedAt, toLookAt: 0 }])
  })

  test('two people ask at once, and one asks twice: one run', async () => {
    const repo = await x.repository(FILES)
    const answers = await Promise.all([x.P.owner, x.P.admin, x.P.admin].map((who) => x.api.call(who, 'POST', `${x.at(repo.id)}/runs`, {})))
    expect(answers.map((res) => res.status)).toEqual([202, 202, 202])
    expect(new Set(answers.map((res) => res.body.wiki.run.startedAt)).size).toBe(1)
    expect((await x.audits(repo.id)).length).toBe(1)
    await x.work()
    expect((await x.wiki(repo.id)).run!.state).toBe('done')
  })

  test('two copies of the service are asked at the same moment: one run, one change, one entry each in the audit log', async () => {
    const repo = await x.repository(FILES)
    const other = x.makeApp()
    const asks = await Promise.all([x.api, other, x.api, other].map((copy) => copy.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})))
    expect(asks.map(({ status }) => status)).toEqual([202, 202, 202, 202])
    await x.work()
    const [count] = await x.w.t.admin`select count(*)::int as runs from repository_wiki_runs where repository_id = ${repo.id}`
    expect(count.runs).toBe(1)
    const page = await x.page(repo.id, 'start-and-test-it')
    const changes = await Promise.all([x.api, other].map((copy, n) => copy.call(x.P.editor, 'PUT', `${x.at(repo.id)}/pages/${page.slug}`, { expectedVersion: page.version, text: `${page.text}\n\n## Copy ${n}\n\nWritten here.\n` })))
    expect(changes.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await x.page(repo.id, page.slug)).sections.filter((section) => section.heading.startsWith('Copy'))).toHaveLength(1)
    expect((await x.audits(repo.id)).map((row) => row.action)).toEqual(['wiki.write_requested', 'wiki.page_changed'])
  })

  test('no model, a server without single files, no default branch: it says why, and no run begins', async () => {
    const repo = await x.repository(FILES)
    x.model.isThere = false
    try {
      expect((await x.wiki(repo.id)).problem).toBe('no_model')
      const res = await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
      expect([res.status, res.body.error.details.reason]).toEqual([409, 'no_model'])
    } finally {
      x.model.isThere = true
    }
    const none = await x.repository(FILES, { branch: null })
    expect((await x.api.call(x.P.admin, 'POST', `${x.at(none.id)}/runs`, {})).body.error.details.reason).toBe('no_branch')
    const plain = await x.repository(FILES, { provider: 'generic' })
    expect((await x.api.call(x.P.admin, 'POST', `${x.at(plain.id)}/runs`, {})).body.error.details.reason).toBe('plain_server')
    expect((await x.wiki(none.id)).settings).toBeNull()
  })

  test('stopped in the middle: what is written stays, and it goes on when somebody asks again', async () => {
    const repo = await x.repository(FILES)
    await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    let pages = 0
    x.model.answer = async (one) => {
      if (one.kind === 'page' && ++pages === 2) expect((await x.api.call(x.P.owner, 'POST', `${x.at(repo.id)}/runs/stop`)).status).toBe(200)
      // the run looks every few seconds whether somebody stopped it
      if (one.kind === 'page' && pages >= 2) await Bun.sleep(STOP_LOOK_MS + 500)
      return undefined
    }
    try {
      await x.work()
    } finally {
      x.model.answer = () => undefined
    }
    const stopped = await x.wiki(repo.id)
    expect(stopped.run).toMatchObject({ state: 'stopped', problem: 'stopped' })
    expect(stopped.pages.length).toBeGreaterThan(0)
    expect((await x.audits(repo.id)).map((row) => row.action)).toEqual(['wiki.write_requested', 'wiki.write_stopped'])
    // nothing to stop: nothing is noted
    expect((await x.api.call(x.P.owner, 'POST', `${x.at(repo.id)}/runs/stop`)).status).toBe(200)
    expect((await x.audits(repo.id)).length).toBe(2)
    await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    await x.work()
    const done = await x.wiki(repo.id)
    expect(done.run!.state).toBe('done')
    expect(done.pages.length).toBeGreaterThan(stopped.pages.length)
  })
})

describe('who may do what', () => {
  test('every role on every route, a stranger, nobody, and a repository of somebody else', async () => {
    const repo = await x.written(FILES)
    const theirs = await x.repository(FILES, { orgId: x.c.orgB.id })
    const [slug] = (await x.wiki(repo.id)).pages.map((page) => page.slug)
    const page = await x.page(repo.id, slug!)
    const settings = settingsOf(await x.wiki(repo.id))
    // bodies that change nothing, so that each role can be asked in turn
    const routes: Array<[string, string, unknown, readonly string[]]> = [
      ['GET', '', undefined, ORG_ROLES],
      ['GET', `/pages/${slug}`, undefined, ORG_ROLES],
      ['GET', '/search?q=tea', undefined, ORG_ROLES],
      ['POST', '/runs/stop', undefined, ['owner', 'admin']],
      ['PUT', '/settings', settings, ['owner', 'admin']],
      ['PUT', `/pages/${slug}`, { expectedVersion: page.version, text: page.text }, ['owner', 'admin', 'editor']],
      ['POST', `/pages/${slug}/decisions`, { expectedVersion: page.version, section: page.sections[0]!.id, decision: 'right' }, ['owner', 'admin', 'editor']],
    ]
    const answers: unknown[] = []
    for (const [method, path, body, may] of routes) {
      for (const role of ORG_ROLES) {
        const { status } = await x.api.call(x.P[role], method, `${x.at(repo.id)}${path}`, body)
        // a part that waits for no answer is told so, to who may give one
        answers.push([method, path, role, may.includes(role) ? (status === 200 || (path.endsWith('decisions') && status === 409) ? 'ok' : status) : status === 403 ? 'no' : status])
      }
      expect((await x.api.call(null, method, `${x.at(repo.id)}${path}`, body)).status).toBe(401)
      expect((await x.api.call(x.outsider, method, `${x.at(repo.id)}${path}`, body)).status).toBe(404)
      // A's own person asks for a repository of B under A's address
      expect((await x.api.call(x.P.owner, method, `${x.at(theirs.id)}${path}`, body)).status).toBe(404)
    }
    expect(answers).toEqual(routes.flatMap(([method, path, , may]) => ORG_ROLES.map((role) => [method, path, role, may.includes(role) ? 'ok' : 'no'])))
    for (const role of ['editor', 'viewer'] as const) {
      expect((await x.api.call(x.P[role], 'POST', `${x.at(repo.id)}/runs`, {})).status).toBe(403)
      expect((await x.api.call(x.P[role], 'DELETE', x.at(repo.id))).status).toBe(403)
    }
    expect((await x.api.call(x.P.viewer, 'POST', `${x.at(repo.id)}/pull-request`)).status).toBe(403)
    expect((await x.audits(repo.id)).map((row) => row.action)).toEqual(['wiki.write_requested'])
  })

  test('a token reads with wiki:read and nothing else, and changes nothing', async () => {
    const repo = await x.written(FILES)
    const token = async (scopes: string[], role?: string) => {
      const res = await x.api.call(x.P.owner, 'POST', `/api/v1/orgs/${x.A}/${role ? '' : 'me/'}api-tokens`, { name: `wiki ${scopes.join()} ${role ?? ''}`, scopes, ...(role ? { role } : {}) })
      expect([res.status, res.body.error ?? null]).toEqual([201, null])
      return { authorization: `Bearer ${res.body.token}` }
    }
    const [own, service, other] = [await token(['wiki:read']), await token(['wiki:read'], 'viewer'), await token(['repos:read'])]
    for (const path of ['', '/pages/start-and-test-it', '/search?q=tea']) {
      expect([path, (await x.api.call(null, 'GET', `${x.at(repo.id)}${path}`, undefined, own)).status]).toEqual([path, 200])
      expect([path, (await x.api.call(null, 'GET', `${x.at(repo.id)}${path}`, undefined, service)).status]).toEqual([path, 200])
      expect([path, (await x.api.call(null, 'GET', `${x.at(repo.id)}${path}`, undefined, other)).status]).toEqual([path, 403])
    }
    expect((await x.api.call(null, 'GET', `/api/v1/orgs/${x.A}/wikis`, undefined, service)).status).toBe(200)
    // it reads for a program, which manages and edits nothing
    expect((await x.api.call(null, 'GET', x.at(repo.id), undefined, own)).body.wiki.may).toEqual({ manage: false, edit: false })
    expect((await x.api.call(null, 'GET', x.at(repo.id), undefined, service)).body.wiki.may).toEqual({ manage: false, edit: false })
    for (const [method, path, body] of [['POST', '/runs', {}], ['DELETE', '', undefined], ['PUT', '/pages/start-and-test-it', { expectedVersion: 1, text: 'x' }], ['POST', '/pull-request', undefined]] as const) expect((await x.api.call(null, method, `${x.at(repo.id)}${path}`, body, own)).status).toBeGreaterThanOrEqual(401)
    expect((await x.wiki(repo.id)).pages.length).toBeGreaterThan(0)
  })

  test('only repositories that a person can open at the Git host: the wiki is one of the things they do not see', async () => {
    const open = await x.written(FILES, { isPrivate: false })
    const closed = await x.written(FILES, { isPrivate: true })
    const setting = (isOn: boolean) => x.api.call(x.P.owner, 'PUT', `/api/v1/orgs/${x.A}/git/settings`, { agentReadsPersonAccess: isOn })
    const service = await x.api.call(x.P.owner, 'POST', `/api/v1/orgs/${x.A}/api-tokens`, { name: 'wiki of people', scopes: ['wiki:read'], role: 'admin' })
    expect((await setting(true)).status).toBe(200)
    try {
      expect((await x.api.call(x.P.viewer, 'GET', x.at(open.id))).status).toBe(200)
      for (const who of [x.P.viewer, x.P.owner]) {
        for (const [method, path, body] of [
          ['GET', '', undefined], ['GET', '/pages/start-and-test-it', undefined], ['GET', '/search?q=tea', undefined],
        ] as const) expect([path, (await x.api.call(who, method, `${x.at(closed.id)}${path}`, body)).status]).toEqual([path, 404])
      }
      const page = await x.w.t.admin`select version from repository_wiki_pages where repository_id = ${closed.id} and slug = 'start-and-test-it'`
      for (const [method, path, body] of [
        ['POST', '/runs', {}], ['POST', '/runs/stop', undefined], ['PUT', '/settings', settingsOf(await x.wiki(open.id))], ['PUT', '/pages/start-and-test-it', { expectedVersion: page[0].version, text: 'Mine now.' }], ['POST', '/pull-request', undefined], ['DELETE', '', undefined],
      ] as const) expect([path, (await x.api.call(x.P.owner, method, `${x.at(closed.id)}${path}`, body)).status]).toEqual([path, 404])
      const listed = async (headers?: Record<string, string>) => ((await x.api.call(headers ? null : x.P.owner, 'GET', `/api/v1/orgs/${x.A}/wikis?limit=100`, undefined, headers)).body.items as Array<{ repository: { id: string } }>).map((item) => item.repository.id)
      expect(await listed()).toContain(open.id)
      expect(await listed()).not.toContain(closed.id)
      expect(await listed({ authorization: `Bearer ${service.body.token}` })).toEqual([])
    } finally {
      expect((await setting(false)).status).toBe(200)
    }
    expect((await x.wiki(closed.id)).pages.length).toBeGreaterThan(0)
  })

  test('who loses the right in the middle, leaves, or is signed out does nothing more, from the next request on', async () => {
    const repo = await x.written(FILES)
    const [lowered, left, signedOut] = [await x.member('editor', 'lowered'), await x.member('admin', 'left'), await x.member('admin', 'signed-out')]
    const page = await x.page(repo.id, 'start-and-test-it')
    const tries = async (who: typeof left) => Promise.all([
      ['GET', '', undefined], ['PUT', `/pages/${page.slug}`, { expectedVersion: page.version, text: 'Mine now.' }], ['POST', '/runs', {}], ['DELETE', '', undefined],
    ].map(async ([method, path, body]) => (await x.api.call(who, method as string, `${x.at(repo.id)}${path as string}`, body)).status))
    for (const who of [lowered, left, signedOut]) expect((await x.api.call(who, 'GET', x.at(repo.id))).body.wiki.may.edit).toBe(true)
    await x.w.t.admin`update memberships set role = 'viewer' where org_id = ${x.A} and user_id = ${lowered.userId}`
    await x.w.t.admin`delete from memberships where org_id = ${x.A} and user_id = ${left.userId}`
    await x.w.t.admin`update user_sessions set revoked_at = now() where user_id = ${signedOut.userId}`
    expect(await tries(lowered)).toEqual([200, 403, 403, 403])
    expect(await tries(left)).toEqual([404, 404, 404, 404])
    expect(await tries(signedOut)).toEqual([401, 401, 401, 401])
    expect((await x.page(repo.id, page.slug)).version).toBe(page.version)
    expect((await x.audits(repo.id)).map((row) => row.action)).toEqual(['wiki.write_requested'])
  })

  test('while the switch is off, there is none of it', async () => {
    const repo = await x.written(FILES)
    await x.flag(false)
    try {
      for (const [method, path] of [['GET', x.at(repo.id)], ['GET', `/api/v1/orgs/${x.A}/wikis`], ['GET', `/api/v1/orgs/${x.A}/wiki-settings`], ['POST', `${x.at(repo.id)}/runs`]] as const) {
        const res = await x.api.call(x.P.owner, method, path, method === 'POST' ? {} : undefined)
        expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      }
    } finally {
      await x.flag(true)
    }
    expect((await x.wiki(repo.id)).pages.length).toBeGreaterThan(0)
  })
})

describe('the settings', () => {
  test('are kept, noted by name, and refused when they are wrong or somebody was faster', async () => {
    const repo = await x.repository(FILES)
    const put = (body: unknown, who = x.P.admin) => x.api.call(who, 'PUT', `${x.at(repo.id)}/settings`, body)
    const first = await put(settingsOf(await x.wiki(repo.id), { pace: 'day', monthlyUsd: 4.004, audience: '  Support ', language: 'de', leftOut: ['legacy', 'legacy/', '*.sql'], model: 'made-up' }))
    expect([first.status, first.body.wiki?.settings]).toEqual([200, { isOn: true, pace: 'day', monthlyUsd: 4, audience: 'Support', language: 'de', leftOut: expect.arrayContaining(['*.sql']), model: 'made-up' }])
    const { version } = first.body.wiki as Wiki
    const same = await put({ ...first.body.wiki.settings, expectedVersion: version })
    expect([same.status, same.body.wiki.version]).toEqual([200, version])
    const late = await put(settingsOf(first.body.wiki, { expectedVersion: version - 1 }))
    expect([late.status, late.body.error.details]).toEqual([409, { reason: 'version_conflict', currentVersion: version }])
    for (const [over, path] of [
      [{ monthlyUsd: 0.1 }, 'monthlyUsd'], [{ monthlyUsd: 1e9 }, 'monthlyUsd'], [{ monthlyUsd: '5' }, 'monthlyUsd'], [{ pace: 'never' }, 'pace'], [{ language: 'not a language' }, 'language'], [{ audience: 'a\nb' }, 'audience'], [{ audience: 'x'.repeat(121) }, 'audience'],
      [{ audience: 'left\u202eright' }, 'audience'], [{ leftOut: ['../other'] }, 'leftOut'], [{ leftOut: ['a\nb'] }, 'leftOut'], [{ leftOut: Array.from({ length: 51 }, (_, i) => `f${i}/`) }, 'leftOut'], [{ model: 'no-such-model' }, 'model'], [{ more: 1 }, ''],
    ] as Array<[object, string]>) {
      const res = await put({ ...settingsOf(first.body.wiki), ...over })
      expect([over, res.status, JSON.stringify(res.body.error?.details ?? '').includes(path)]).toEqual([over, 400, true])
    }
    const both = await Promise.all([put(settingsOf(first.body.wiki, { pace: 'week' })), put(settingsOf(first.body.wiki, { pace: 'push' }), x.P.owner)])
    expect(both.map((res) => res.status).sort()).toEqual([200, 409])
    expect((await x.audits(repo.id)).map((row) => [row.action, row.details])).toEqual([
      ['wiki.settings_updated', { fields: ['pace', 'monthlyUsd', 'audience', 'language', 'leftOut', 'model'] }], ['wiki.settings_updated', { fields: ['pace', 'monthlyUsd', 'audience', 'language', 'leftOut', 'model'] }],
    ])
  })

  test('for other readers it is written again; for another pace it is not', async () => {
    const repo = await x.written(FILES)
    const put = async (over: Partial<WikiSettingsBody>) => (await x.api.call(x.P.admin, 'PUT', `${x.at(repo.id)}/settings`, settingsOf(await x.wiki(repo.id), over))).body.wiki as Wiki
    expect((await put({ pace: 'week' })).nextAt).toBeNull()
    expect((await put({ pace: 'week', audience: 'Support' })).nextAt).not.toBeNull()
    x.asked.length = 0
    await x.due()
    await x.work()
    expect(x.asked.filter((one) => one.kind === 'page').length).toBeGreaterThan(3)
    expect(x.asked.filter((one) => one.kind === 'page' && !one.message.includes('Readers: Support.')).map((one) => one.message.slice(0, 300))).toEqual([])
    expect((await x.wiki(repo.id)).nextAt).toBeNull()
  })

  test('of the whole organisation: the owners and admins say it, everybody reads it, and its limit holds for all wikis together', async () => {
    const path = `/api/v1/orgs/${x.A}/wiki-settings`
    const before = (await x.api.call(x.P.viewer, 'GET', path)).body
    expect(before.may).toEqual({ manage: false })
    expect(before.monthUsd).toBeGreaterThan(0)
    expect((await x.api.call(x.P.editor, 'PUT', path, { expectedVersion: before.version, isAutomatic: true, monthlyUsd: 50 })).status).toBe(403)
    const put = (expectedVersion: number, monthlyUsd: number) => x.api.call(x.P.admin, 'PUT', path, { expectedVersion, isAutomatic: false, monthlyUsd })
    const low = await put(before.version, 0.5)
    expect([low.status, low.body.settings]).toEqual([200, { isAutomatic: false, monthlyUsd: 0.5 }])
    expect((await put(before.version, 7)).body.error.details).toEqual({ reason: 'version_conflict', currentVersion: low.body.version })
    // each question costs a cent, and two are set aside for it: at half a dollar nothing goes any more once it is spent
    await x.w.t.admin`insert into repository_wiki_runs (id, org_id, repository_id, kind, state, cost_usd, started_at, ended_at) select ${Bun.randomUUIDv7()}, org_id, id, 'all', 'done', 0.49, ${new Date(x.w.clock.now)}, ${new Date(x.w.clock.now)} from repositories where org_id = ${x.A} limit 1`
    const repo = await x.written(FILES)
    const wiki = await x.wiki(repo.id)
    expect(wiki.run).toMatchObject({ state: 'failed', problem: 'org_limit', costUsd: 0 })
    expect((await put(low.body.version, 100)).status).toBe(200)
    await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    await x.work()
    expect((await x.wiki(repo.id)).run!.state).toBe('done')
    const rows = await x.w.t.admin`select details from audit_events where org_id = ${x.A} and action = 'wiki.org_settings_updated' order by occurred_at`
    expect(rows.map((row: { details: object }) => row.details)).toEqual([{ automatic: false, monthly_usd: 100 }, { automatic: false, monthly_usd: 0.5 }, { automatic: false, monthly_usd: 100 }])
  })
})

describe('a person changes a page', () => {
  const put = (id: string, slug: string, expectedVersion: number, text: string, who = x.P.editor) => x.api.call(who, 'PUT', `${x.at(id)}/pages/${slug}`, { expectedVersion, text })

  test('the part is theirs, with their name, and its lines are kept; the next run leaves it alone and says when the code beside it is another one', async () => {
    const repo = await x.written(FILES)
    const page = await x.page(repo.id, 'start-and-test-it')
    const text = `${page.text}\n\n## What to look at first\n\nThe server starts at port 3000. [[src/server.ts:4-6]] Ask Eddie for the key of the test shop.\n`
    const saved = await put(repo.id, page.slug, page.version, text)
    expect([saved.status, saved.body.error ?? null]).toEqual([200, null])
    const mine = saved.body.page.sections.at(-1)
    expect(mine).toMatchObject({ heading: 'What to look at first', byHand: { by: { id: x.P.editor.userId } }, toLookAt: null, lines: [{ path: 'src/server.ts', from: 4, to: 6, isChanged: false }] })
    expect(saved.body.page.sections.slice(0, -1).every((section: { byHand: unknown }) => section.byHand === null)).toBe(true)
    expect(saved.body.page.version).toBe(page.version + 1)
    expect((await x.audits(repo.id)).at(-1)).toMatchObject({ action: 'wiki.page_changed', by: x.P.editor.userId, details: { page: page.slug, parts: 1 } })

    // the code beside it moves: nothing to look at
    const server = repo.host.fileAt('main', 'src/server.ts')!
    await x.push(repo.id, { 'src/server.ts': `// one more line\n${server}` })
    x.w.clock.now += 3_700_000
    await x.due()
    await x.work()
    const moved = (await x.page(repo.id, page.slug)).sections.at(-1)!
    expect([moved.toLookAt, moved.lines.map((one) => [one.from, one.to])]).toEqual([null, [[5, 7]]])

    // it changes: the person is asked
    await x.push(repo.id, { 'src/server.ts': repo.host.fileAt('main', 'src/server.ts')!.replace('port = 3000', 'port = 4000') })
    x.w.clock.now += 3_700_000
    await x.due()
    await x.work()
    const changed = await x.page(repo.id, page.slug)
    const asked = changed.sections.at(-1)!
    expect(JSON.stringify(asked.blocks)).toContain('Ask Eddie for the key')
    expect(asked.toLookAt).toMatchObject({ commit: repo.host.branches.get('main')! })
    expect(asked.lines[0]!.isChanged).toBe(true)
    expect((await x.wiki(repo.id)).pages.find((one) => one.slug === page.slug)!.toLookAt).toBe(1)

    const decide = (decision: string, version = changed.version, who = x.P.editor) => x.api.call(who, 'POST', `${x.at(repo.id)}/pages/${page.slug}/decisions`, { expectedVersion: version, section: asked.id, decision })
    expect((await decide('right', changed.version - 1)).body.error.details.reason).toBe('version_conflict')
    expect((await decide('maybe')).status).toBe(400)
    const right = await decide('right')
    expect([right.status, right.body.page?.sections.at(-1).toLookAt, right.body.page?.sections.at(-1).lines[0].isChanged]).toEqual([200, null, false])
    expect((await decide('right', right.body.page.version)).body.error.details.reason).toBe('nothing_to_decide')
    expect((await x.audits(repo.id)).at(-1)).toMatchObject({ action: 'wiki.part_decided', details: { page: page.slug, part: asked.id, decision: 'right' } })
  })

  test('two people change it at once: the second one is told, and their words are not lost', async () => {
    const repo = await x.written(FILES)
    const page = await x.page(repo.id, 'start-and-test-it')
    const answers = await Promise.all([put(repo.id, page.slug, page.version, `${page.text}\n\n## One\n\nFrom the editor.\n`), put(repo.id, page.slug, page.version, `${page.text}\n\n## Two\n\nFrom the admin.\n`, x.P.admin)])
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409])
    const now = await x.page(repo.id, page.slug)
    expect(answers.find((res) => res.status === 409)!.body.error.details).toEqual({ reason: 'version_conflict', currentVersion: now.version })
    expect(now.sections.filter((section) => section.byHand).length).toBe(1)
  })

  test('what cannot stand on a page is refused with the reason, and nothing is saved', async () => {
    const repo = await x.written(FILES)
    const page = await x.page(repo.id, 'start-and-test-it')
    for (const [text, says] of [
      ['   \n ', 'empty'],
      [`${page.text}\n\n## Key\n\nUse ghp_${'a1B2'.repeat(9)} for it.\n`, 'password, a key or a token'],
      [`${page.text}\n\n## Lines\n\nHere. [[src/nothing.ts:1-2]]\n`, 'src/nothing.ts:1-2'],
      [`${page.text}\n\n## Lines\n\nHere. [[src/server.ts:900-901]]\n`, 'src/server.ts:900-901'],
      [Array.from({ length: 61 }, (_, i) => `## ${i}\n\nA part.`).join('\n\n'), 'at most 60 headings'],
      [`## A\n\n${Array.from({ length: 61 }, (_, i) => `Line. [[src/orders/orders${i}.ts:1]]`).join(' ')}`, 'at most'],
    ] as const) {
      const res = await put(repo.id, page.slug, page.version, text)
      expect([says, res.status, JSON.stringify(res.body.error?.details ?? '').includes(says)]).toEqual([says, 400, true])
    }
    expect((await put(repo.id, 'no-such-page', 1, 'x')).status).toBe(404)
    expect((await put(repo.id, page.slug, page.version, 'x'.repeat(60_001))).status).toBe(400)
    expect(await x.page(repo.id, page.slug)).toEqual(page)
  })

  test('what they write is text: signs of HTML, links that run something, and other scripts stay words', async () => {
    const repo = await x.written(FILES)
    const page = await x.page(repo.id, 'start-and-test-it')
    const text = '## <script>alert(1)</script>\n\nPress <img src=x onerror=alert(1)> or [here](javascript:alert(1)). 日本語の説明。 العربية\n\n| a | b |\n| --- | --- |\n| `x|y` | <b>z</b> |\n'
    const saved = await put(repo.id, page.slug, page.version, text)
    expect(saved.status).toBe(200)
    expect(saved.body.page.sections.map((section: { heading: string }) => section.heading)).toEqual(['<script>alert(1)</script>'])
    expect(JSON.stringify(saved.body.page.sections[0].blocks)).toMatch(/日本語の説明。.*العربية/)
    // the page is read again as it was written
    const again = await put(repo.id, page.slug, saved.body.page.version, saved.body.page.text)
    expect([again.status, again.body.page.version]).toEqual([200, saved.body.page.version])
  })

  test('words can be changed while the Git host is away; new lines cannot, and it says that it is the host', async () => {
    const repo = await x.written(FILES)
    const page = await x.page(repo.id, 'start-and-test-it')
    repo.host.failNext('readFileAt', new GitHubError('contents', 503, 'away'))
    const lines = await put(repo.id, page.slug, page.version, `${page.text}\n\n## Lines\n\nHere. [[src/log.ts:1]]\n`)
    expect([lines.status, lines.body.error.details?.reason]).toEqual([503, 'host_unavailable'])
    const words = await put(repo.id, page.slug, page.version, `${page.text}\n\n## Words\n\nOnly words.\n`)
    expect(words.status).toBe(200)
  })

  test('the database is away for the save: an error, and the same request works after it', async () => {
    const repo = await x.written(FILES)
    const page = await x.page(repo.id, 'start-and-test-it')
    const text = `${page.text}\n\n## Once\n\nOnly once.\n`
    const refused = await whileDbAway(x.w.t.db, firstTimes(1, 'wiki.page.save'), async () => {
      expect((await put(repo.id, page.slug, page.version, text)).status).toBeGreaterThanOrEqual(500)
    })
    expect(refused).toEqual(['wiki.page.save'])
    expect((await put(repo.id, page.slug, page.version, text)).status).toBe(200)
    expect((await x.page(repo.id, page.slug)).sections.filter((section) => section.heading === 'Once').length).toBe(1)
  })

  test('a person who is gone is no name any more, and their part stays theirs', async () => {
    const repo = await x.written(FILES)
    const who = await x.member('editor', 'gone')
    const page = await x.page(repo.id, 'start-and-test-it')
    expect((await put(repo.id, page.slug, page.version, `${page.text}\n\n## Mine\n\nWritten by somebody who leaves.\n`, who)).status).toBe(200)
    await x.w.t.admin`update repository_wiki_sections set written_by = null where written_by = ${who.userId}`
    const mine = (await x.page(repo.id, page.slug)).sections.at(-1)!
    expect(mine.byHand).toMatchObject({ by: { id: null } })
  })
})

describe('deleted', () => {
  test('all of it is gone, what was spent counts on, and it does not come back by itself', async () => {
    const repo = await x.written(FILES)
    const { month } = await x.wiki(repo.id)
    const gone = await x.api.call(x.P.admin, 'DELETE', x.at(repo.id))
    expect([gone.status, gone.body.wiki.settings, gone.body.wiki.pages, gone.body.wiki.month.usd]).toEqual([200, null, [], month.usd])
    const [left] = await x.w.t.admin`select (select count(*)::int from repository_wiki_pages where repository_id = ${repo.id}) as pages, (select count(*)::int from repository_wiki_runs where repository_id = ${repo.id}) as runs`
    expect({ ...left }).toEqual({ pages: 0, runs: 1 })
    expect((await x.api.call(x.P.viewer, 'GET', `${x.at(repo.id)}/pages/start-and-test-it`)).status).toBe(404)
    await x.due()
    await x.work()
    expect((await x.wiki(repo.id)).settings).toBeNull()
    expect((await x.api.call(x.P.admin, 'DELETE', x.at(repo.id))).status).toBe(200)
    expect((await x.audits(repo.id)).map((row) => row.action)).toEqual(['wiki.write_requested', 'wiki.deleted'])
  })

  test.each([1, 2, 3, 4, 5])('while it is written: the run ends, and nothing is written into nothing (%d)', async (nth) => {
    const repo = await x.repository(FILES)
    await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    let isGone = false
    let asked = 0
    let status = 0
    x.model.answer = async (one) => {
      if (one.kind === 'page' && !isGone && ++asked === nth) {
        isGone = true
        status = (await x.api.call(x.P.owner, 'DELETE', x.at(repo.id))).status
      }
      return undefined
    }
    try {
      await x.work()
    } finally {
      x.model.answer = () => undefined
    }
    const wiki = await x.wiki(repo.id)
    expect([status, wiki.settings, wiki.pages, wiki.run?.state]).toEqual([200, null, [], 'stopped'])
  })
})

test('the list goes on page by page, the ones with a wiki first, and a made-up cursor is refused', async () => {
  const all: string[] = []
  let cursor: string | null = null
  do {
    const res = await x.api.call(x.P.viewer, 'GET', `/api/v1/orgs/${x.A}/wikis?limit=5${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    expect(res.status).toBe(200)
    all.push(...res.body.items.map((item: { repository: { id: string }; state: string }) => `${item.state === 'none' ? 1 : 0} ${item.repository.id}`))
    cursor = res.body.nextCursor
  } while (cursor)
  expect(new Set(all).size).toBe(all.length)
  expect(all.length).toBeGreaterThan(15)
  const [{ n }] = await x.w.t.admin`select count(*)::int as n from repositories where org_id = ${x.A} and provider <> 'generic'`
  expect(all.length).toBe(n)
  for (const bad of ['x', Buffer.from('[1,2]').toString('base64url'), Buffer.from('[0,"yesterday","x"]').toString('base64url')]) expect((await x.api.call(x.P.viewer, 'GET', `/api/v1/orgs/${x.A}/wikis?cursor=${bad}`)).status).toBe(400)
})
