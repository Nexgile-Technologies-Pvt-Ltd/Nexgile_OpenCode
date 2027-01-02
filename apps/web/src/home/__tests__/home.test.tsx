/**
 * The first page (docs/cloud/home.md) with the real English strings: each kind of thing that waits says what to do and
 * leads to the page where it is done, the order of the page follows what there is, and the setup list knows its steps.
 */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import type { OrgHome, OrgHomeWaitingEntry, OrgSetup } from '@nexgile/platform-client'
import { errorAnswer, fakeFetch, IDS, meBody } from '../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../shell/platform'
import { matchShellRoute } from '../../shell/router'
import { HomeView, orderOf, type HomeViewProps } from '../HomePage'
import { HomeStore } from '../home-store'
import { handedWords, hasRoom, setupSteps } from '../setup-steps'
import { waitingId } from '../WaitingCards'
import { chatPath, waitingWords, type Words } from '../waiting-words'
import { recentOf } from '../WorkParts'
import { ago, home, id, NOW, RECENT, RUNNING, setup, TODAY, WAITING } from './fixtures'

setupI18n()
const say = ({ key, values }: Words): string => i18n.t(key, values)
const ORG: HomeViewProps['org'] = { orgId: IDS.acme, slug: 'acme', name: 'Acme', personal: false, role: 'owner' }

function render(props: Partial<HomeViewProps> = {}): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <HomeView person={{ id: IDS.user, displayName: 'Olivia Owner' }} org={ORG} products={{ specs: true, studio: true, ai: true }} home={home()} setup={null} now={NOW} {...props} />
    </I18nextProvider>,
  )
}

describe('what waits', () => {
  const words = (entry: OrgHomeWaitingEntry) => {
    const { product, title, lines, action } = waitingWords(entry, 'acme', NOW)
    return { product, title: say(title), lines: lines.map(say), action: say(action), href: action.href }
  }
  test('every kind says whose it is, what to do and where', () => {
    expect(words(WAITING.approval)).toEqual({ product: 'specs', title: 'Approve the design of Loyalty points', lines: ['Marco Ruiz asked you 2 hours ago', 'In Checkout revamp'], action: 'Read and approve', href: '/o/acme/specs/CHK/s/loyalty/design' })
    expect(words(WAITING.release)).toEqual({ product: 'studio', title: 'Approve the release of Refund a customer', lines: ['Lena Fischer asked you 1 hour ago', 'Release 1.2.0'], action: 'Look at the release', href: `/o/acme/studio/projects/${id(5)}/releases?release=${id(6)}` })
    expect(words(WAITING.pull_request)).toMatchObject({ product: 'agents', lines: ['Every check has passed', 'Somebody approved it', 'Checkout revamp, finished 20 minutes ago'], href: 'https://github.com/acme/shop/pull/1' })
    expect(words(WAITING.run)).toMatchObject({ product: 'agents', action: 'Answer', href: `/o/acme/agents/w/${id(9)}?route=projects%2Fproject%2Fp1&thread=t1` })
    expect(words(WAITING.join_requests)).toEqual({ product: 'people', title: 'Priya Rao and 2 other people ask to join', lines: ['Waiting since yesterday', 'With an address at your verified domain'], action: 'Decide', href: '/o/acme/settings/members' })
    expect(words({ ...WAITING.join_requests, people: 1, name: null } as OrgHomeWaitingEntry).title).toBe('priya@acme.test asks to join')
    expect(words(WAITING.role_requests)).toEqual({ product: 'people', title: 'Victor Viewer asks for the role Editor', lines: ['Waiting since yesterday', 'They can only read now'], action: 'Decide', href: '/o/acme/settings/members' })
    expect(words({ ...WAITING.role_requests, people: 2 } as OrgHomeWaitingEntry).title).toBe('Victor Viewer and one other person ask for the role Editor')
    expect(words(WAITING.budget_requests)).toEqual({ product: 'people', title: 'Mia Member asks for $20.00 more', lines: ['Waiting since yesterday', 'Their work waits until somebody answers'], action: 'Read and answer', href: '/account/usage?space=acme' })
    expect(words({ ...WAITING.budget_requests, requests: 3, name: null } as OrgHomeWaitingEntry)).toMatchObject({ title: 'Somebody asks for $20.00 more', lines: ['Waiting since yesterday', '2 other requests wait too'] })
    expect(words(WAITING.chat).title).toBe('“Compare supplier contracts” waits for your answer')
    expect(words({ ...WAITING.chat, title: null } as OrgHomeWaitingEntry).title).toBe('A chat waits for your answer')
    expect(words(WAITING.questions)).toMatchObject({ product: 'specs', href: `/answer/acme/${id(10)}` })
    expect(words(WAITING.automation)).toMatchObject({ lines: ['It wants to use the tool http_request', 'The question ends in 1 hour'], action: 'Decide' })
    expect(words(WAITING.comments)).toMatchObject({ lines: ['In 2 conversations of yours', 'In Checkout revamp'], action: 'Read the answers' })
  })
  test('somebody who stands in for another reads for whom, and a release to sign does not say who asked', () => {
    expect(words({ ...WAITING.approval, askedBy: null, standsInFor: 'Ana' } as OrgHomeWaitingEntry).lines).toEqual(['Asked 2 hours ago', say({ key: 'web.home.waiting.standsIn', values: { person: 'Ana' } }), 'In Checkout revamp'])
    const sign = words({ ...WAITING.release, step: 'sign' } as OrgHomeWaitingEntry)
    expect(sign.lines.join()).not.toContain('Lena')
    expect(sign.title).toBe('Sign the release of Refund a customer')
  })
  test('a check that failed and a change that was asked for are marked, no answer is not', () => {
    const marks = (checks: unknown, review: unknown) => waitingWords({ ...WAITING.pull_request, checks, review } as OrgHomeWaitingEntry, 'acme', NOW).lines.map(line => line.mark ?? null)
    expect(marks('failing', 'changes_requested')).toEqual(['bad', 'bad', null])
    expect(marks('pending', 'review_required')).toEqual([null, null, null])
    expect(marks(null, null)).toEqual([null, null])
  })
  test('every address inside the app is a page of the app', () => {
    for (const entry of Object.values(WAITING)) {
      const { action } = waitingWords(entry, 'acme', NOW)
      if (action.external) continue
      expect(matchShellRoute(action.href).name, entry.kind).not.toBe('notFound')
    }
  })
  test('comments on a document of a project, and on the project when the document has no page', () => {
    const at = (part: object) => waitingWords({ ...WAITING.comments, ...part } as OrgHomeWaitingEntry, 'acme', NOW).action.href
    expect(at({})).toContain('/specs/CHK/s/loyalty/design')
    expect(at({ specSlug: null, documentName: 'glossary', documentKind: 'context' })).toContain('/specs/CHK/')
    expect(at({ specSlug: null, documentName: null })).toBe('/o/acme/specs/CHK')
  })
  test('answers on two documents of one spec are two different titles; a document of the project itself has its own name', () => {
    const title = (part: object) => words({ ...WAITING.comments, title: 'Pay by invoice', ...part } as OrgHomeWaitingEntry).title
    expect(['requirements', 'bugfix', 'design', 'tasks', 'contract'].map((documentKind) => title({ documentKind }))).toEqual([
      'New answers on the requirements of Pay by invoice',
      'New answers on the bug analysis of Pay by invoice',
      'New answers on the design of Pay by invoice',
      'New answers on the tasks of Pay by invoice',
      'New answers on Pay by invoice',
    ])
    expect(title({ specSlug: null, documentName: 'billing', documentKind: 'design' })).toBe('New answers on Pay by invoice')
  })
  test('each has a name of its own in the list', () => {
    const ids = Object.values(WAITING).map(waitingId)
    expect(new Set(ids).size).toBe(ids.length)
  })
  test('a chat opens at its session, else at its project, else at its workspace', () => {
    const chat = { workspaceId: 'w', runnerProjectId: 'p' }
    expect(chatPath('acme', { ...chat, sessionId: 's 1' })).toBe(`/o/acme/agents/w/w?route=${encodeURIComponent('allSessions/session/s 1')}`)
    expect(chatPath('acme', chat)).toBe('/o/acme/agents/w/w?route=projects%2Fproject%2Fp')
    // a thread that waits is open beside its project's chat, not somewhere further up in it
    expect(chatPath('acme', { ...chat, threadId: 'thr/1' })).toBe('/o/acme/agents/w/w?route=projects%2Fproject%2Fp&thread=thr%2F1')
    expect(chatPath('acme', { workspaceId: 'w', runnerProjectId: null })).toBe('/o/acme/agents/w/w')
  })
})

describe('the page', () => {
  const order = (html: string) => ['data-home-waiting', 'data-home-box', 'data-home-products', 'data-home-work', 'data-home-setup=', 'data-home-today', 'data-home-facts']
    .flatMap(part => (html.includes(part) ? [[html.indexOf(part), part.replace(/^data-home-|=$/g, '')] as const] : [])).sort((a, b) => a[0] - b[0]).map(([, part]) => part)

  test('what waits comes before the box; without it the box is first, with the products below', () => {
    const waiting = Object.values(WAITING)
    expect(orderOf(home({ waiting, waitingTotal: 8 }))).toBe('waiting')
    expect(orderOf(home({ running: RUNNING }))).toBe('quiet')
    expect(orderOf(home())).toBe('first')
    const busy = render({ home: home({ waiting, waitingTotal: 14, running: RUNNING, recent: RECENT, today: TODAY }) })
    expect(order(busy)).toEqual(['waiting', 'box', 'work', 'today', 'facts'])
    expect(busy).toContain('14 things wait for you')
    expect(order(render({ home: home({ recent: RECENT }) }))).toEqual(['box', 'products', 'facts'])
  })
  test('the first day shows what the products are for, a day with work does not', () => {
    expect(render()).toContain(en['web.home.picture.specs.question'])
    expect(render({ home: home({ recent: RECENT }) })).not.toContain(en['web.home.picture.specs.question'])
  })
  test('an organisation that uses no AI: no Cowork, nothing of a model or of what agents may spend, and the box begins a spec', () => {
    const html = render({ products: { specs: true, studio: false, ai: false } })
    expect(html).not.toContain('/agents')
    expect(html).toContain('/o/acme/specs/start')
    const facts = html.slice(html.indexOf('data-home-facts'))
    expect(facts).toContain('repositor')
    for (const key of ['web.home.facts.noModel', 'web.home.facts.model', 'web.home.facts.noPrice'] as const) expect(facts).not.toContain(en[key])
    expect(facts).not.toContain('$')
  })
  test('the products that are off are not offered', () => {
    const html = render({ products: { specs: false, studio: false, ai: true } })
    expect(html).toContain('/o/acme/agents/open')
    expect(html).not.toContain('/specs/start')
    expect(html).not.toContain('/studio/start')
  })
  test('a viewer has no box and no products, and is told whom to ask', () => {
    const html = render({ org: { ...ORG, role: 'viewer' }, home: home({ today: TODAY }) })
    expect(order(html)).toEqual(['today', 'facts'])
    expect(html).toContain(en['web.home.line.look'])
  })
  test('the greeting has the first name, or none', () => {
    const heading = (displayName: string | null) => /<h1[^>]*>([^<]*)</.exec(render({ person: { id: IDS.user, displayName } }))![1]
    expect(heading('Olivia Owner')).toEndWith(', Olivia')
    for (const nobody of [null, '  ']) expect(heading(nobody)).not.toContain(',')
  })
  test('what goes on, an agent of somebody else and each deed of today link to their page', () => {
    const html = render({ home: home({ running: RUNNING, recent: RECENT, today: TODAY }) })
    expect(html).toContain('$1.40 of $5.00')
    expect(html).toContain('Up to $5.00 a task')
    const free = render({ home: home({ running: [{ ...RUNNING[0]!, spentUsd: 0, withoutPrice: true }], facts: { ...home().facts, withoutPrice: true } }) })
    expect(free).toContain('Cost not known')
    expect(free).toContain('No limit in dollars: the AI model has no price yet')
    expect(free).not.toContain('$5.00')
    expect(html).toContain('/o/acme/specs/CHK/items/CHK-14')
    expect(html).toContain('$1.40 of $5.00')
    for (const deed of ['approved the design of Loyalty points', 'started the spec Loyalty points', 'worked on the spec Loyalty points', 'commented on Loyalty points', 'changed the agent Refund a customer', 'joined Acme']) expect(html).toContain(deed)
    // recent work goes on in the document that the person worked on, and in the spec where that was none
    expect(html).toContain('href="/o/acme/specs/CHK/s/loyalty/requirements"')
    const without = RECENT.map((one) => (one.kind === 'spec' ? { ...one, document: null } : one))
    expect(render({ home: home({ recent: without }) })).toContain('href="/o/acme/specs/CHK/s/loyalty"')
    // what was approved is what opens; the others open the spec
    expect([...html.matchAll(/href="(\/o\/acme\/specs\/CHK\/s\/[^"]*)"[^>]*aria-label="[^"]*Loyalty points"/g)].map(([, href]): string | null => href!.split('/s/')[1]!.split('/')[1] ?? null)).toEqual(['design', null, null, null])
  })
  test('two chats of a project in the same workspace are two lines of their own', () => {
    const chat = { kind: 'chat', title: 'Change the tax rate', workspaceId: id(9), sessionId: null, runnerProjectId: 'shop' } as const
    const recent: OrgHome['recent'] = [{ ...chat, at: ago(5) }, { ...chat, at: ago(9) }, RECENT[0]!]
    expect(new Set(recent.map((one) => recentOf(one, 'acme').key)).size).toBe(3)
    expect(render({ home: home({ recent }) }).split('data-home-recent-link').length - 1).toBe(3)
  })
  test('a name is text, whatever it holds', () => {
    const html = render({ home: home({ recent: [{ ...RECENT[1]!, specName: '<img src=x onerror=alert(1)>' } as never] }) })
    expect(html).not.toContain('<img')
  })
})

describe('the first week of somebody who was invited', () => {
  const spec = { kind: 'spec', mayWrite: true, projectKey: 'CHK', projectName: 'Checkout revamp', specSlug: 'loyalty', specName: 'Loyalty points' } as const
  const page = (welcome: OrgHome['welcome'], props: Partial<HomeViewProps> = {}, part: Partial<OrgHome> = {}) => render({ org: { ...ORG, role: 'editor' }, home: home({ welcome, ...part }), ...props })
  const line = (html: string) => /<p data-home-line="">([^<]*)</.exec(html)![1]

  test('who invited them, and the spec at the top with what they may do there', () => {
    const html = page({ invitedBy: 'Marco Ruiz', start: spec })
    expect(line(html)).toBe('Marco Ruiz invited you to Acme.')
    expect(html.indexOf('data-welcome="spec"')).toBeLessThan(html.indexOf('data-home-box'))
    expect(html).toContain('href="/o/acme/specs/CHK/s/loyalty"')
    expect(html).toContain(en['web.home.welcome.spec.writes'])
    expect(html).toContain(`>${en['web.home.welcome.spec.open']}<`)
  })
  test('a viewer reads, an administrator approves; an agent of Studio has its own words', () => {
    const viewer = page({ invitedBy: null, start: { ...spec, mayWrite: false } }, { org: { ...ORG, role: 'viewer' } })
    expect([line(viewer), viewer.includes(en['web.home.welcome.spec.reads']), viewer.includes(`>${en['web.home.welcome.spec.read']}<`)]).toEqual(['You were invited to Acme.', true, true])
    expect(page({ invitedBy: 'Marco Ruiz', start: spec }, { org: { ...ORG, role: 'admin' } })).toContain(en['web.home.welcome.spec.runs'])
    const agent = page({ invitedBy: 'Marco Ruiz', start: { kind: 'agent', studioProjectId: id(5), name: 'Refund a customer', mayWrite: true } })
    expect(agent).toContain(`href="/o/acme/studio/projects/${id(5)}"`)
    expect(agent).toContain(en['web.home.welcome.agent.writes'])
  })
  test('without anything to show: the line alone, and only until there is work', () => {
    const invited = { invitedBy: 'Marco Ruiz', start: null }
    expect([line(page(invited)), page(invited).includes('data-welcome=')]).toEqual(['Marco Ruiz invited you to Acme.', false])
    expect(line(page(invited, {}, { recent: RECENT }))).toBe(en['web.home.line.start'])
    // a viewer has no box, so the page says what they may do
    expect(line(page(invited, { org: { ...ORG, role: 'viewer' } }))).toBe(`Marco Ruiz invited you to Acme. ${en['web.home.line.look']}`)
    for (const none of [null, undefined]) expect(line(page(none))).toBe(en['web.home.line.start'])
  })
  test('what waits is counted in the line, and the card says who invited them', () => {
    const html = page({ invitedBy: 'Marco Ruiz', start: spec }, {}, { waiting: [WAITING.approval], waitingTotal: 1 })
    expect(line(html)).toBe('One thing waits for you')
    expect(html).toContain('<p>Marco Ruiz invited you to Acme.</p>')
  })
})

describe('the setup list', () => {
  const steps = (part: Parameters<typeof setup>[0] = {}, who: Partial<Parameters<typeof setupSteps>[1]> = {}) => setupSteps(setup(part), { personal: false, who: { role: 'owner' }, usesAi: true, ...who })
  test('five steps for the owner of a company, in one order', () => {
    expect(steps().map(step => [step.id, step.done])).toEqual([['ai', false], ['people', false], ['signIn', false], ['git', false], ['limits', false]])
    expect(steps({ aiModel: 'starter', people: { members: 1, invited: 2 }, signIn: 'on', git: { connections: 1, repositories: 0 }, limits: { policySaved: true, taskLimitUsd: 5, dayLimitUsd: 200, withoutPrice: false } }).every(step => step.done)).toBe(true)
  })
  test('a step nobody can finish is left out: company sign-in for an administrator, without the plan, and both of them alone', () => {
    const ids = (...args: Parameters<typeof steps>) => steps(...args).map(step => step.id)
    expect(ids({}, { who: { role: 'admin' } })).toEqual(['ai', 'people', 'git', 'limits'])
    expect(ids({ signIn: 'not_in_plan' })).toEqual(['ai', 'people', 'git', 'limits'])
    expect(ids({}, { personal: true })).toEqual(['ai', 'git', 'limits'])
    // CTL-3: somebody whose own role lets them change the organisation, but neither invite nor keep its secrets
    expect(ids({}, { who: { role: 'editor', rights: ['organisation.change', 'git.manage'] } })).toEqual(['git', 'limits'])
  })
  test('an organisation that uses no AI has decided that: nothing is left to connect, and there are no limits of agents to look at', () => {
    const none = (part: Parameters<typeof steps>[0] = {}) => steps(part, { usesAi: false })
    expect(none().map(step => [step.id, step.done])).toEqual([['ai', true], ['people', false], ['signIn', false], ['git', false]])
    // a connection that it kept changes nothing about it
    for (const aiModel of ['none', 'own'] as const) expect([say(none({ aiModel })[0]!.state), i18n.t(none({ aiModel })[0]!.action), none({ aiModel })[0]!.part]).toEqual(['This organisation uses no AI.', 'Change', undefined])
  })
  test('what each says', () => {
    const said = (part: Parameters<typeof setup>[0], step: string) => { const one = steps(part).find(({ id: name }) => name === step)!; return [say(one.state), i18n.t(one.action)] }
    expect(said({}, 'ai')).toEqual(['No agent can answer without one.', 'Connect'])
    expect(said({ aiModel: 'starter' }, 'ai')).toEqual(['The starter model is on, with a daily limit.', 'Use your own'])
    // whether it answers is not known here: a key can be saved that could not be tried (QAL-1)
    expect(said({ aiModel: 'own' }, 'ai')).toEqual(['Your own connection is in use.', 'Change'])
    // the button that says Connect leads to the form, not to a page of settings that has it somewhere
    expect((['none', 'starter', 'own'] as const).map((aiModel) => steps({ aiModel })[0]!.part)).toEqual(['#connect', '#connect', undefined])
    expect(said({ people: { members: 4, invited: 1 } }, 'people')).toEqual(['One invitation is on its way.', 'Invite'])
    expect(said({ people: { members: 4, invited: 0 } }, 'people')).toEqual(['4 people are here.', 'Invite'])
    expect(said({ signIn: 'domain' }, 'signIn')[1]).toBe('Go on')
    expect(said({ git: { connections: 1, repositories: 12 } }, 'git')).toEqual(['12 repositories are connected.', 'Change'])
    expect(said({}, 'limits')).toEqual(['Safe defaults are on: up to $5.00 a task and $200.00 a day.', 'Review'])
    // a limit in dollars stops nothing while the model has no price, and the step does not say that it does
    const noPrice = { taskLimitUsd: 5, dayLimitUsd: 200, withoutPrice: true }
    for (const policySaved of [false, true]) {
      expect(said({ limits: { policySaved, ...noPrice } }, 'limits')).toEqual(['No price for the AI model yet, so no limit in dollars.', 'Enter the price'])
      // and has no tick beside such words (QAL-1)
      expect(steps({ limits: { policySaved, ...noPrice } }).at(-1)!.done).toBe(false)
    }
  })
  test('a step that a colleague has says who and until when; it can be handed over only where there are colleagues', () => {
    const handover = { id: id(70), step: 'git' as const, email: 'it@acme.test', createdAt: ago(5), expiresAt: '2026-12-30T10:00:00.000Z', acceptedAt: null, finishedAt: null, note: null }
    const at = Date.parse('2026-12-28T10:00:00.000Z')
    const git = (handovers: OrgSetup['handovers'], part = {}, now = at) => setupSteps({ ...setup(), handovers, ...part }, { personal: false, who: { role: 'owner' }, usesAi: true }, now).find(step => step.id === 'git')!
    const line = (...handovers: OrgSetup['handovers']) => say(git(handovers).handed!)
    const opened = { ...handover, acceptedAt: ago(5) }
    expect(line(handover)).toBe('it@acme.test has the link until Dec 30, 2026.')
    expect(line(opened)).toBe('it@acme.test is on it. The step stays open to them until Dec 30, 2026.')
    expect(line(opened, { ...handover, id: id(71), email: 'dns@acme.test' })).toBe('2 colleagues have this step.')
    // whoever is done comes before whoever still works: the step waits for the reader
    const finished = { ...opened, id: id(72), email: 'kim@acme.test', finishedAt: '2026-12-28T09:00:00.000Z', expiresAt: '2026-12-28T09:00:00.000Z' }
    expect(line(opened, finished)).toBe('kim@acme.test is done, since Dec 28, 2026.')
    // over, and said so
    const late = Date.parse('2026-12-31T10:00:00.000Z')
    expect([say(git([opened], {}, late).handed!), say(git([handover], {}, late).handed!)]).toEqual(['it@acme.test had the step until Dec 30, 2026 and did not say that it is done.', 'it@acme.test did not open the link. It worked until Dec 30, 2026.'])
    // the step is done while a link still works: the line says so, and who had it longer ago is as before (QAL-1)
    const row = (one: OrgSetup['handovers'][number], now: number, isDone: boolean) => say(handedWords(one, now, isDone))
    expect([row(handover, at, true), row(opened, at, true)]).toEqual(Array(2).fill('The step is done. The link of it@acme.test still works until Dec 30, 2026.'))
    expect(row(finished, at, true)).toBe('kim@acme.test is done, since Dec 28, 2026.')
    expect(row(handover, late, true)).toBe(row(handover, late, false))
    // its email never arrived: said while the step waits for them, and no longer once they opened the link, the time is over or the step is done (#2215)
    const lost = { ...handover, notArrived: true as const }
    expect(row(lost, at, false)).toStartWith('The email to it@acme.test did not arrive. Is the address right?')
    expect([row(lost, late, false), row(lost, at, true)]).toEqual([row(handover, late, false), row(handover, at, true)])
    // done is said as done, whoever did it; who still has it can be taken off
    const connected = git([opened, finished], { git: { connections: 1, repositories: 12 } })
    expect([say(connected.state), connected.handed, connected.handovers.map(one => one.email)]).toEqual(['12 repositories are connected.', null, ['it@acme.test']])
    expect(steps({ handovers: [handover] }).map(step => [step.id, step.handStep, step.handovers.length])).toEqual([['ai', null, 0], ['people', null, 0], ['signIn', 'sign_in', 0], ['git', 'git', 1], ['limits', 'limits', 0]])
    expect(steps({}, { personal: true }).every(step => step.handStep === null)).toBe(true)
  })
  test('a step has room for five colleagues at a time', () => {
    const one = (n: number, over = false) => ({ id: id(70 + n), step: 'git' as const, email: `it${n}@acme.test`, createdAt: ago(5), expiresAt: over ? '2026-12-27T10:00:00.000Z' : '2026-12-30T10:00:00.000Z', acceptedAt: null, finishedAt: null, note: null })
    const at = Date.parse('2026-12-28T10:00:00.000Z')
    expect(hasRoom({ handovers: [1, 2, 3, 4].map(n => one(n)) }, at)).toBe(true)
    expect(hasRoom({ handovers: [1, 2, 3, 4, 5].map(n => one(n)) }, at)).toBe(false)
    expect(hasRoom({ handovers: [one(1), one(2), one(3), one(4), one(5, true)] }, at)).toBe(true)
  })
  test('shows while something is left, and leads to the settings', () => {
    const html = render({ setup: setup() })
    expect(html).toContain('data-home-setup="0"')
    for (const page of ['ai', 'members', 'sso', 'git']) expect(html).toContain(`/o/acme/settings/${page}`)
    expect(html).toContain('Acme is open. What do you want to get done?')
    expect(render({ setup: setup({ aiModel: 'own', people: { members: 5, invited: 0 }, signIn: 'on', git: { connections: 1, repositories: 12 }, limits: { policySaved: true, taskLimitUsd: 5, dayLimitUsd: 200, withoutPrice: false } }) })).not.toContain('data-home-setup=')
  })
})

describe('HomeStore', () => {
  function store(mayManage: boolean, answers: { home: () => { status: number; body: unknown }; setup?: () => { status: number; body: unknown } }) {
    const { fetch, requests } = fakeFetch(({ path }) => (path.endsWith('/home') ? answers.home() : path.endsWith('/setup') ? answers.setup!() : { status: 200, body: meBody() }))
    return { store: new HomeStore(createWebPlatformClient({ onUnauthorized: () => {}, fetch }), IDS.acme, mayManage), requests }
  }
  test('only whoever may manage the organisation asks for its setup', async () => {
    const plain = store(false, { home: () => ({ status: 200, body: home() }) })
    await plain.store.read()
    expect(plain.requests.map(request => request.path)).toEqual([`/api/v1/orgs/${IDS.acme}/home`])
    expect(plain.store.getSnapshot()).toEqual({ home: home(), setup: null, error: null })
    const owner = store(true, { home: () => ({ status: 200, body: home() }), setup: () => ({ status: 200, body: setup() }) })
    await owner.store.read()
    expect(owner.store.getSnapshot().setup).toEqual(setup())
  })
  test('a setup that does not answer keeps nothing from the page; a read that fails leaves what is there', async () => {
    let fail = false
    const { store: owner } = store(true, { home: () => (fail ? errorAnswer(500, 'internal') as never : { status: 200, body: home({ recent: RECENT }) }), setup: () => errorAnswer(500, 'internal') as never })
    await owner.read()
    expect(owner.getSnapshot()).toMatchObject({ home: { recent: [{}, {}, {}] }, setup: null, error: null })
    fail = true
    await owner.read()
    expect(owner.getSnapshot().home?.recent).toHaveLength(3)
    expect(owner.getSnapshot().error).not.toBeNull()
  })
  test('an older answer never replaces a newer one', async () => {
    const waiting: ((body: unknown) => void)[] = []
    const client = { call: () => new Promise(resolve => waiting.push(resolve)) }
    const store = new HomeStore(client as never, IDS.acme, false)
    const first = store.read()
    const second = store.read()
    waiting[1]!(home({ recent: RECENT }))
    await second
    waiting[0]!(home())
    await first
    expect(store.getSnapshot().home?.recent).toHaveLength(3)
  })
})

describe('a question for a number (USE-10)', () => {
  const member = { ...ORG, role: 'viewer' as const }
  test('where nobody can ask, the page is as it was', () => {
    expect(render()).not.toContain('You can also ask for a number')
    expect(render({ org: member })).not.toContain('data-home-box')
  })
  test('where somebody can, the box says so; whoever may start nothing has a box for that alone', () => {
    expect(render({ home: home({ asks: true }) })).toContain('You can also ask for a number')
    const html = render({ home: home({ asks: true }), org: member })
    expect(html).toContain('What do you want to know?')
    expect(html).not.toContain('data-home-products')
    expect(html).not.toContain('data-home-code')
  })
})
