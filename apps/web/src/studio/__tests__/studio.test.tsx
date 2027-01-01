/**
 * The Studio area (STU-1) without a browser: its addresses, the start page for each role, a personal space and an
 * organisation with one approver, what a failed call says, and that the pages call the API only through the platform client.
 * In the browser: apps/web/e2e/studio/home.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { ROLE_ACTIONS, STUDIO_ACTIONS, type OrgRole, type StudioHome, type StudioProject } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../shell/__tests__/fake-fetch'
import { SpaceWording } from '../../shell/space-wording'
import { StudioHomeStore } from '../home-store'
import { DeletedList, DeletedProjects } from '../project/DeletedProjects'
import { matchStudioRoute, studioPath, studioProjectPath, studioSearchPath } from '../paths'
import { studioProblem } from '../studio-errors'
import { StudioHomeView, type StudioHomeViewProps } from '../StudioHomePage'

setupI18n()

const ACTIONS = (role: OrgRole) => STUDIO_ACTIONS.filter(action => ROLE_ACTIONS[role].includes(action))
const homeOf = (role: OrgRole, over: Partial<StudioHome> = {}): StudioHome => ({ actions: ACTIONS(role), releaseApproval: 'possible', ...over })
const AT = '2026-12-20T08:00:00.000Z'
const PERSON = { id: IDS.user, name: 'Olivia Owner' }
const PROJECT: StudioProject = {
  id: IDS.created, title: 'Refund a customer', description: 'Letters & invoices', version: 3, files: 12, sizeBytes: 4000, createdAt: AT, createdBy: PERSON, updatedAt: AT, updatedBy: PERSON, deleted: null,
}
const ready = (home: StudioHome | null, over: Partial<StudioHomeViewProps['snapshot']> = {}) => ({ home, projects: [], error: null, reading: false, ...over })

function render(props: Partial<StudioHomeViewProps>, personal = false): string {
  const view = <StudioHomeView snapshot={ready(homeOf('owner'))} orgSlug="acme-dev" mayInvite onRetry={() => {}} onNew={() => {}} search="" onSearch={() => {}} {...props} />
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>{personal ? <SpaceWording personal>{view}</SpaceWording> : view}</I18nextProvider>)
}

/** The rights the page lists, and whether it says the person has each. */
const rightsIn = (html: string) => Object.fromEntries([...html.matchAll(/data-studio-right="([^"]+)" data-has="(true|false)"/g)].map(([, action, has]) => [action!, has === 'true']))
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

describe('the addresses', () => {
  test('the start page with or without a slash; every other address is not found, without a request', () => {
    for (const rest of ['', '/', '//']) expect(matchStudioRoute(rest), JSON.stringify(rest)).toEqual({ page: 'home' })
    for (const rest of ['projects', 'projects/x', `projects/${IDS.acme}/nothing`, `projects/${IDS.acme}/picture/more`, `x/${IDS.acme}`, 'x', 'x/', '../agents', 'home', '%2F', 'مشروع', '项目']) expect(matchStudioRoute(rest), rest).toEqual({ page: 'notFound' })
  })
  test('a project, in the view that the address names, and with what is open in it', () => {
    const project = { page: 'project', projectId: IDS.acme, view: 'picture' } as const
    for (const rest of [`projects/${IDS.acme}`, `projects/${IDS.acme.toUpperCase()}/`, `projects/${IDS.acme}/picture`]) expect(matchStudioRoute(rest), rest).toEqual(project)
    expect(matchStudioRoute(`projects/${IDS.acme}/map`)).toEqual({ ...project, view: 'map' })
    expect(matchStudioRoute(`projects/${IDS.acme}/tables`)).toEqual({ ...project, view: 'tables' })
    expect(studioProjectPath('acme', IDS.acme, 'map', { entry: 'rule/refund-limit' })).toBe(`/o/acme/studio/projects/${IDS.acme}/map?entry=rule%2Frefund-limit`)
    expect(studioProjectPath('a b', IDS.acme)).toBe(`/o/a%20b/studio/projects/${IDS.acme}`)
    expect(studioProjectPath('acme', IDS.acme, 'picture', { workflow: 'refund', step: 'a&b', other: null })).toBe(`/o/acme/studio/projects/${IDS.acme}?workflow=refund&step=a%26b`)
  })
  test('the short name is encoded', () => {
    expect([studioPath('studio'), studioPath('a b')]).toEqual(['/o/studio/studio', '/o/a%20b/studio'])
  })
})

describe('the start page', () => {
  test('leads everybody to the Runtimes', () => {
    for (const role of ['owner', 'viewer'] as const) expect(render({ snapshot: ready(homeOf(role)) }), role).toMatch(/<a href="\/o\/acme-dev\/studio\/runtimes"[^>]*>Runtimes, where released agents run<\/a>/)
  })
  test('says for each role what it may do, in words too', () => {
    for (const role of ['owner', 'admin', 'editor', 'viewer'] as const) {
      const html = render({ snapshot: ready(homeOf(role)), hasSkills: true })
      expect([role, rightsIn(html)]).toEqual([role, Object.fromEntries(STUDIO_ACTIONS.map(action => [action, ROLE_ACTIONS[role].includes(action)]))])
      expect(textOf(html).match(/You can:/g)?.length ?? 0).toBe(ACTIONS(role).length)
      expect(textOf(html).match(/You can't:/g)?.length ?? 0).toBe(STUDIO_ACTIONS.length - ACTIONS(role).length)
      expect(html).not.toContain('data-studio-approval')
    }
  })
  test('the library of skills stands where the shared texts were, and its right only with it (LIB-2)', () => {
    const [before, now] = [false, true].map((hasSkills) => render({ snapshot: ready(homeOf('owner')), hasSkills }))
    expect([before!.includes('/studio/texts"'), before!.includes('/studio/skills"'), Object.hasOwn(rightsIn(before!), 'studio.skill.approve')]).toEqual([true, false, false])
    expect([now!.includes('/studio/texts"'), now!.includes('/studio/skills"'), rightsIn(now!)['studio.skill.approve']]).toEqual([false, true, true])
  })
  test('an empty Studio: who may make a project reads where theirs will be, a viewer who can make one', () => {
    expect(textOf(render({ snapshot: ready(homeOf('editor')) }))).toContain('The projects that you and your team make will be listed here.')
    expect(textOf(render({ snapshot: ready(homeOf('viewer')) }))).toContain('Owners, admins and editors can make them.')
  })
  test('its projects: each one is a link with its title as the name, and who may make one has the button', () => {
    const projects = [PROJECT, { ...PROJECT, id: IDS.beta, title: 'مشروع <b>', description: '', updatedBy: { id: IDS.user, name: null } }]
    const html = render({ snapshot: ready(homeOf('editor'), { projects }) })
    expect(html).not.toContain('data-studio-empty')
    expect([...html.matchAll(/<a href="([^"]+\/projects\/[^"]+)"[^>]*>([^<]*(?:&lt;b&gt;)?)<\/a>/g)].map(([, href, name]) => [href, name])).toEqual([[`/o/acme-dev/studio/projects/${IDS.created}`, 'Refund a customer'], [`/o/acme-dev/studio/projects/${IDS.beta}`, 'مشروع &lt;b&gt;']])
    expect(textOf(html)).toMatch(/Letters &amp; invoices Changed .+ by Olivia Owner/)
    expect(textOf(html).match(/ by /g)).toHaveLength(1)
    expect(html).toContain('data-studio-new')
    expect(render({ snapshot: ready(homeOf('viewer'), { projects }) })).not.toContain('data-studio-new')
    expect([render({}), render({ snapshot: ready(homeOf('viewer')) })].map(empty => empty.includes('data-studio-new'))).toEqual([true, false])
  })
  test('a search among the projects, from six on: by the words of the name and the description, in any order, without case and accents (#1663)', () => {
    const projects = [...Array.from({ length: 299 }, (_, index) => ({ ...PROJECT, id: `${IDS.created.slice(0, -3)}${String(index).padStart(3, '0')}`, title: `Process ${index}` })), { ...PROJECT, title: 'Prüfe die Reklamation', description: 'For the plant in Lyon' }]
    const found = (search: string, among = projects) => {
      const html = render({ snapshot: ready(homeOf('editor'), { projects: among }), search })
      return { rows: html.match(/data-studio-project-row/g)?.length ?? 0, says: /role="status"[^>]*>([^<]*)</.exec(html)?.[1], value: /type="search"[^>]* value="([^"]*)"/.exec(html)?.[1], none: html.includes('data-found-none') }
    }
    expect(found('')).toEqual({ rows: 300, says: '300 projects', value: '', none: false })
    expect(found('   ')).toEqual({ rows: 300, says: '300 projects', value: '   ', none: false })
    expect(found('lyon PRUFE')).toEqual({ rows: 1, says: '1 of 300 projects has these words', value: 'lyon PRUFE', none: false })
    expect(found('process 29')).toEqual({ rows: 12, says: '12 of 300 projects have these words', value: 'process 29', none: false })
    expect(found('lyon process')).toEqual({ rows: 0, says: '0 of 300 projects have these words', value: 'lyon process', none: true })
    // Few projects have no search, unless a link brings one
    expect(found('', projects.slice(0, 5))).toEqual({ rows: 5, says: undefined, value: undefined, none: false })
    expect(found('', projects.slice(0, 6)).value).toBe('')
    expect(found('lyon', projects.slice(-2))).toEqual({ rows: 1, says: '1 of 2 projects has these words', value: 'lyon', none: false })
    expect([studioSearchPath('a b', ' rechnung & co '), studioSearchPath('a b', '  ')]).toEqual(['/o/a%20b/studio?search=rechnung+%26+co', '/o/a%20b/studio'])
  })
  test('one person who may approve: says that nobody could approve, with the ways to a second one for who may', () => {
    const one = homeOf('owner', { releaseApproval: 'one_approver' })
    const owner = render({ snapshot: ready(one), orgSlug: 'a b' })
    expect(owner).toContain('data-studio-approval="one_approver"')
    expect(owner).toContain('href="/o/a%20b/settings/members"')
    expect(owner).toContain('href="/o/a%20b/settings/members#invite"')
    const editor = render({ snapshot: ready(homeOf('editor', { releaseApproval: 'one_approver' })), mayInvite: false })
    expect(textOf(editor)).toContain('Only one person here may approve')
    expect(editor).not.toContain('settings/members')
  })
  test('a personal space: no second person, no invitation, and no word of a team or an organisation of its own', () => {
    const home = homeOf('owner', { releaseApproval: 'personal_space', actions: STUDIO_ACTIONS.filter(a => a !== 'studio.release.approve') })
    const html = render({ snapshot: ready(home), mayInvite: false }, true)
    expect(html).toContain('data-studio-approval="personal_space"')
    expect(textOf(html)).toContain('You are alone in your personal space, so you can build and test business agents here, but not release them.')
    expect(rightsIn(html)['studio.release.approve']).toBe(false)
    expect(textOf(html)).toContain('The projects that you make will be listed here.')
    expect(textOf(html)).not.toMatch(/your team|this organisation/i)
    expect(html).not.toContain('settings/members')
  })
  test('loading says so; a failed first read shows the problem with Retry, a failed later one keeps the page', () => {
    const loading = render({ snapshot: ready(null, { reading: true }) })
    expect(loading).toContain('role="status"')
    expect(textOf(loading)).toContain('Loading Studio…')
    expect(loading).not.toContain('data-studio-rights')
    const failed = render({ snapshot: ready(null, { error: { status: 500, code: 'internal', requestId: 'req_1' } }) })
    expect(failed).toContain('data-studio-problem="web.common.unexpectedWithId"')
    expect(failed).toContain('>Retry</button>')
    expect(failed).not.toContain('Loading Studio')
    expect(render({ snapshot: ready(null, { error: { status: 500, code: 'internal' }, reading: true }) })).toMatch(/<button[^>]*disabled=""[^>]*>Retry/)
    const later = render({ snapshot: ready(homeOf('owner'), { error: { code: 'network' } }) })
    expect(later).toContain('data-studio-problem="cloud.common.offline"')
    expect(later).toContain('data-studio-rights')
  })
})

describe('studioProblem', () => {
  test('a sentence for each refusal, and nothing for what the session shows itself', () => {
    const key = (status: number, code: string, more: object = {}) => studioProblem({ status, code, ...more })
    expect(key(403, 'feature_disabled')).toEqual({ key: 'web.flags.disabled', switchedOff: true })
    expect(key(403, 'forbidden')).toEqual({ key: 'studio.errors.notAllowed' })
    expect(key(404, 'not_found')).toEqual({ key: 'studio.errors.gone' })
    expect(key(422, 'limit_reached', { details: { limit: 'studio_projects_per_org', max: 500 } })).toEqual({ key: 'studio.errors.projectLimit', values: { max: 500 } })
    // one that no page knows is still no surprise: there is no room, and how much there is
    expect(key(422, 'limit_reached', { details: { limit: 'something_else', max: 5 } })).toEqual({ key: 'studio.errors.full', values: { max: 5 } })
    expect(key(422, 'limit_reached', { details: { limit: 'something_else' } }).key).toBe('web.common.unexpected')
    for (const [limit, words] of Object.entries({ studio_ways: 'studio.ways.refused.limit', studio_step_values: 'studio.ways.refused.valueLimit', studio_tool_texts_calls: 'studio.map.texts.refused.limit' }))
      expect(key(422, 'limit_reached', { details: { limit, max: 20 } })).toEqual({ key: words, values: { max: 20 } })
    expect(key(429, 'rate_limited', { retryAfterSeconds: 12 })).toEqual({ key: 'web.common.rateLimited', values: { seconds: 12 } })
    expect(studioProblem({ code: 'timeout' })).toEqual({ key: 'cloud.common.offline' })
    expect(studioProblem({ status: 0, code: 'network', details: { reason: 'answered_on_the_way' } })).toEqual({ key: 'studio.errors.onTheWay' })
    expect(key(500, 'internal')).toEqual({ key: 'web.common.unexpected' })
    expect(key(401, 'unauthenticated').silent).toBe(true)
    expect(studioProblem(new Error('x'))).toEqual({ key: 'web.common.unexpected' })
  })
})

describe('the limits (#1684)', () => {
  /** Each limit of Studio that a person can reach, and the words that say what they can do now. */
  const WAYS_ON: Record<string, string> = {
    'studio.errors.projectLimit': 'choose Project, Delete the project', 'studio.errors.projectLimit_personalSpace': 'choose Project, Delete the project',
    'studio.errors.versionLimit': 'choose Project, New project from this one', 'studio.errors.storageLimit': 'choose Project, New project from this one',
    'studio.errors.fileLimit': 'Delete files', 'studio.errors.packageSize': 'Delete files', 'studio.errors.hasReleases': 'Take back its releases first',
    'studio.errors.runtimeLimit': 'Remove one', 'studio.errors.runtimeLimit_personalSpace': 'Remove one',
    'studio.code.newFile.most': 'Delete one', 'studio.code.newFile.mostFiles': 'Delete one', 'studio.canvas.leftOut_other': 'Move some steps',
    'studio.map.refused.limit': 'First take out some', 'studio.tables.columns.full': 'Take one out first',
    'studio.tests.refused.sets': 'Delete one first', 'studio.tests.refused.cases': 'Keep fewer', 'studio.tests.refused.bytes': 'Keep fewer', 'studio.tests.refused.fileSize': 'Split it', 'studio.tests.file.tooLarge': 'Split it',
    'studio.try.input.fileTooLarge': 'Take a smaller file', 'studio.try.refused.tooLarge': 'Take a smaller file', 'studio.try.refused.answerTooLarge': 'Give only what the step asks for', 'studio.try.refused.mostAnswers': 'Start a new try',
    'studio.try.refused.oursDay': 'Go on later', 'studio.try.refused.oursOpen': 'Wait for one',
    'studio.releases.refused.tooLarge': 'Choose the JSON file', 'studio.releases.refused.tooLong': 'Make its largest files smaller',
    'studio.assistant.errors.chats': 'Delete one', 'studio.assistant.errors.chatFull': 'Start a new one', 'studio.assistant.errors.dayAnswers': 'You can go on from', 'studio.assistant.errors.tooLarge': 'Make the change by hand',
    'studio.assistant.documents.errors.tooMany': 'Remove one', 'studio.assistant.documents.errors.chars': 'Leave one out', 'studio.assistant.documents.errors.size': 'Attach only the part',
  }
  test('each says what a person can do, and names no button that is not there', () => {
    for (const [key, words] of Object.entries(WAYS_ON)) expect(i18n.t(key), key).toContain(words)
    expect([i18n.t('studio.project.menu'), i18n.t('studio.project.delete.menu'), i18n.t('studio.project.copy.heading')]).toEqual(['Project', 'Delete the project', 'New project from this one'])
  })
  test('what the service calls them leads to these sentences', () => {
    for (const [limit, key] of Object.entries({
      studio_projects_per_org: 'projectLimit', studio_runtimes_per_org: 'runtimeLimit', studio_versions_per_project: 'versionLimit', studio_stored_bytes: 'storageLimit', studio_files_per_package: 'fileLimit', studio_package_bytes: 'packageSize',
    })) expect(studioProblem({ status: 422, code: 'limit_reached', details: { limit, max: 7 } })).toEqual({ key: `studio.errors.${key}`, values: { max: 7 } })
    expect(studioProblem({ status: 409, code: 'conflict', details: { reason: 'has_releases' } })).toEqual({ key: 'studio.errors.hasReleases' })
  })
})

describe('the deleted projects', () => {
  const list = (projects: StudioProject[]) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><DeletedList projects={projects} orgSlug="a b" /></I18nextProvider>)
  test('are a list that is closed at first, for whoever may bring one back', () => {
    const deleted = <DeletedProjects client={createWebPlatformClient({ onUnauthorized: () => {} })} orgId={IDS.acme} orgSlug="acme-dev" />
    const html = render({ snapshot: ready(homeOf('editor')), deleted })
    expect(html).toMatch(/<button type="button" aria-expanded="false"[^>]*>.*Deleted projects<\/button>/)
    expect(render({ snapshot: ready(homeOf('viewer')), deleted })).not.toContain('Deleted projects')
  })
  test('each one leads to its page, and says who deleted it and until when it can be brought back', () => {
    const deleted = { at: AT, by: PERSON, goneAt: '2027-01-19T08:00:00.000Z' }
    const html = list([{ ...PROJECT, title: 'Refund <b>', deleted }, { ...PROJECT, id: IDS.beta, deleted: { ...deleted, by: { id: IDS.user, name: null } } }])
    expect(html).toContain('data-deleted-projects="2"')
    expect(html).toContain(`href="/o/a%20b/studio/projects/${IDS.created}"`)
    expect(html).toContain('Refund &lt;b&gt;')
    expect(textOf(html)).toMatch(/Olivia Owner deleted it.*brought back until .*2027/)
    expect(textOf(list([]))).toContain('No project was deleted in the last 30 days.')
  })
})

describe('the calls', () => {
  function setUp(handler: () => Answer | Promise<Answer>, projects: StudioProject[] = []) {
    const { fetch, requests } = fakeFetch(request => (request.path.endsWith('/projects') ? { status: 200, body: { projects, limit: 500 } } : handler()))
    return { store: new StudioHomeStore(createWebPlatformClient({ onUnauthorized: () => {}, fetch }), IDS.acme), requests }
  }

  test('the start page reads GET /studio and the projects of the open organisation once, also when it is asked twice', async () => {
    const { store, requests } = setUp(() => ({ status: 200, body: homeOf('viewer') }), [PROJECT])
    expect(store.getSnapshot()).toEqual({ home: null, projects: [], error: null, reading: true })
    await Promise.all([store.read(), store.read()])
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([`GET /api/v1/orgs/${IDS.acme}/studio`, `GET /api/v1/orgs/${IDS.acme}/studio/projects`])
    expect(store.getSnapshot()).toEqual({ home: homeOf('viewer'), projects: [PROJECT], error: null, reading: false })
  })
  test('a failure keeps the last answer, and Retry takes the error away', async () => {
    let answer: Answer = { status: 200, body: homeOf('editor') }
    const { store } = setUp(() => answer)
    await store.read()
    answer = errorAnswer(403, 'feature_disabled', { flag: 'studio.enabled' })
    await store.read()
    expect(store.getSnapshot()).toMatchObject({ home: homeOf('editor'), reading: false })
    expect(studioProblem(store.getSnapshot().error).switchedOff).toBe(true)
    answer = { status: 200, body: homeOf('admin') }
    await store.read()
    expect(store.getSnapshot()).toEqual({ home: homeOf('admin'), projects: [], error: null, reading: false })
  })
  test('an answer that is not the one of the route is a problem, not a page of nothing', async () => {
    const { store } = setUp(() => ({ status: 200, body: { actions: ['studio.everything'], releaseApproval: 'possible' } }))
    await store.read()
    expect(store.getSnapshot().home).toBeNull()
    expect(studioProblem(store.getSnapshot().error).key).toStartWith('web.common.unexpected')
  })

  test('no file of Studio reaches the API past the platform client', () => {
    const src = join(import.meta.dir, '..')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== '__tests__') walk(path)
        } else if (/\.tsx?$/.test(name)) files.push(path)
      }
    }
    walk(src)
    expect(files.length).toBeGreaterThanOrEqual(5)
    const around = files.filter(path => /\bfetch\s*\(|XMLHttpRequest|\bEventSource\s*\(|\bWebSocket\s*\(|['"`]\/api\/v1/.test(readFileSync(path, 'utf-8')))
    // the page for programs shows them the addresses of the API, and asks for nothing there itself (OPN-1); the way into a trial is a link that the browser opens in a tab of its own (HST-1), and so is the file with the measurements of a month (RDY-8)
    expect(around.map(path => relative(src, path).replaceAll('\\', '/')).sort()).toEqual(['hosted/TrialCard.tsx', 'hosted/watch/StatePage.tsx', 'programs/examples.ts'])
    for (const path of ['hosted/TrialCard.tsx', 'hosted/watch/StatePage.tsx']) {
      const page = readFileSync(join(src, path), 'utf-8')
      expect(page).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|\bEventSource\s*\(|\bWebSocket\s*\(/)
      expect(page.match(/['"`]\/api\/v1/g)).toHaveLength(1)
    }
  })
})
