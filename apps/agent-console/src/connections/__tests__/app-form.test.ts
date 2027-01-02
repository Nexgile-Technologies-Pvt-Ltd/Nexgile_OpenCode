/** What an area allows of a ready system, as its page writes it into the settings. The whole form is held beside the real schema in `scripts/__tests__/connection-forms-page.test.ts`. */
import { expect, test } from 'bun:test'
import { loadApp } from '@nexgile/agent-connectors/catalogue'
import { type Draft, type Form, problemsOf, settingsOf } from '../../http-services/form.ts'
import { allowedBy, asksFewer, asksNobodyIn, boundsOf, draftForApp, formOfApp, heldAlike, isAlike, isUnmarkedCopy, listOf, listOfAll, neededIn, rulesIn, sharedBy, toBeNamed, waitingIn, withList, withListFor, withNobodyAsked, withRules, wordsOfApp, worksForMore } from '../app-form.ts'

const todoist = (await loadApp('todoist'))!
const draft = (more: Draft['more'] = {}): Draft => ({ way: 'key', values: {}, pairs: {}, test: false, more: { app: 'todoist', ...more } })
const set = (...names: string[]) => new Set(names)

test('without lists everything of the catalogue is allowed, and beside a list of actions nothing may start work', () => {
  expect(rulesIn(draft())).toEqual({ actions: null, starts: null })
  expect(rulesIn(draft({ actions: ['find-tasks'] }))).toEqual({ actions: set('find-tasks'), starts: set() })
  expect(rulesIn(draft({ starts: ['task-finished'] }))).toEqual({ actions: null, starts: set('task-finished') })
})

test('the lists stand in the settings in the order of the alphabet, and "everything" has none', () => {
  const some = withRules(draft(), { actions: set('find-tasks', 'add-task'), starts: set() })
  expect(some.more).toEqual({ app: 'todoist', actions: ['add-task', 'find-tasks'], starts: [] })
  expect(withRules(some, { actions: null, starts: null }).more).toEqual({ app: 'todoist' })
})

test('whoever comes from a release begins with what it does there, and with the account that it wants (#2211)', async () => {
  const [google, microsoft] = [(await loadApp('google-workspace'))!, (await loadApp('microsoft-365'))!]
  const formWith = (...ways: string[]) => ({ kind: 'app', fields: [], account: [], signIn: ways.map((way) => ({ way, isOne: false, isUsual: false, fields: [] })) }) as unknown as Form
  const begun = (app: typeof google, query: string, ...ways: string[]) => { const { way, more } = draftForApp(formOfApp(formWith(...ways), app), app, neededIn(new URLSearchParams(query))); return [way, more] }
  expect(begun(microsoft, 'access=itself&actions=read-rows', 'person', 'area')).toEqual(['area', { app: 'microsoft-365', actions: ['read-rows'], starts: [] }])
  expect(begun(google, 'access=person&actions=put-text-back,insert-text', 'person', 'area')).toEqual(['person', { app: 'google-workspace', actions: ['insert-text', 'put-text-back'], starts: [] }])
  // what this version of the catalogue does not know is left out: the Runtime would refuse it
  expect(begun(todoist, 'access=itself&actions=find-tasks,of-later&starts=task-finished,of-later', 'key')).toEqual(['key', { app: 'todoist', actions: ['find-tasks'], starts: ['task-finished'] }])
  // without a release everything is as before
  expect(neededIn(new URLSearchParams('kind=app&app=todoist&access=itself'))).toBeNull()
  expect(begun(microsoft, '', 'person', 'area')).toEqual(['person', { app: 'microsoft-365' }])
})

test('a field that can be held to a list stands there while its action is allowed, and loses the list with it', () => {
  const [adds] = boundsOf(todoist, { actions: null, starts: set() }).filter(({ field }) => field === 'project')
  expect(adds).toMatchObject({ field: 'project', isNeeded: false, of: 'values' })
  const held = withList(draft(), adds!, ['7', '9'])
  expect([listOf(held, adds!), held.more]).toEqual([['7', '9'], { app: 'todoist', only: { [adds!.id]: { project: ['7', '9'] } } }])
  expect(boundsOf(todoist, { actions: set('find-tasks'), starts: set() }).map(({ id }) => id)).not.toContain(adds!.id)
  expect(withRules(held, { actions: set('find-tasks'), starts: set() }).more).toEqual({ app: 'todoist', actions: ['find-tasks'], starts: [] })
  // an empty list is none: it would allow nothing
  expect(withList(held, adds!, []).more).toEqual({ app: 'todoist' })
  // and the one of another field stays
  const both = withList(held, { id: 'task-finished', field: 'project' }, ['7'])
  expect(withList(both, adds!, []).more?.only).toEqual({ 'task-finished': { project: ['7'] } })
})

test('the words of the system come in the language of the person', () => {
  for (const language of ['en', 'de'] as const) expect(wordsOfApp(todoist, language).part({ name: 'token', isLong: false }).said?.label).toBe(todoist.sign_in.key!.title[language])
  expect(wordsOfApp(todoist, 'en').part({ name: 'secret', isLong: false }).label).toBe('connect.part.secret')
  expect([wordsOfApp(todoist, 'en').way('constructor').label, wordsOfApp(todoist, 'en').field('fields.later').label]).toEqual([null, null])
})

test('a program with a certificate names its account only where the system has one, and its key is a private key', async () => {
  const salesforce = (await loadApp('salesforce'))!
  const fields = [{ name: 'client_id', type: 'text', isRequired: true }, { name: 'user', type: 'text', isRequired: false }]
  const form = { fields: [], account: [], signIn: ['key', 'program', 'certificate', 'service_account'].map((way) => ({ way, isOne: false, isUsual: false, fields: way === 'certificate' ? fields : [] })) } as unknown as Form
  const certificateOf = (app: typeof salesforce) => formOfApp(form, app).signIn.find(({ way }) => way === 'certificate')?.fields.map(({ name, isRequired }) => [name, isRequired])
  expect(certificateOf(salesforce)).toEqual([['client_id', true], ['user', true]])
  const { account: _, ...asItself } = salesforce.sign_in.certificate!
  expect(certificateOf({ ...salesforce, sign_in: { ...salesforce.sign_in, certificate: asItself } })).toEqual([['client_id', true]])
  expect(formOfApp(form, todoist).signIn.map(({ way }) => way)).not.toContain('certificate')
  expect(formOfApp(form, salesforce).secretsOf!('certificate').map(({ name }) => name)).toEqual(['key', 'key_password'])
  const words = wordsOfApp(salesforce, 'en')
  expect(words.field('certificate.user').said).toEqual({ label: salesforce.sign_in.certificate!.account!.title.en, example: salesforce.sign_in.certificate!.account!.example })
  expect(words.part({ name: 'key', isLong: true }).label).toBe('connect.part.private_key')
})

test('an app that is installed there is no certificate, and the key that the system has made for it has no password', async () => {
  const [github, salesforce] = [(await loadApp('github'))!, (await loadApp('salesforce'))!]
  const form = { fields: [], account: [], signIn: [{ way: 'certificate', isOne: false, isUsual: false, fields: [{ name: 'client_id', type: 'text', isRequired: true }, { name: 'user', type: 'text', isRequired: false }] }] } as unknown as Form
  const { signIn, secretsOf } = formOfApp(form, github)
  expect(signIn[0]!.fields.map(({ name, isRequired }) => [name, isRequired])).toEqual([['client_id', true], ['user', true]])
  expect(secretsOf!('certificate').map(({ name }) => name)).toEqual(['key'])
  expect([github, salesforce].map((app) => wordsOfApp(app, 'en').way('certificate').label)).toEqual(['connect.way.app.installed', 'connect.way.app.certificate'])
  expect(wordsOfApp(github, 'en').way('key').label).toBe('connect.way.app.key')
})

test('a key that the system has made has no password, and nobody is told to make a certificate for it', async () => {
  const [docusign, salesforce] = [(await loadApp('docusign'))!, (await loadApp('salesforce'))!]
  const form = { fields: [], account: [], signIn: [{ way: 'certificate', isOne: false, isUsual: false, fields: [] }] } as unknown as Form
  expect([docusign, salesforce].map((app) => formOfApp(form, app).secretsOf!('certificate').map(({ name }) => name))).toEqual([['key'], ['key', 'key_password']])
  expect([docusign, salesforce].map((app) => wordsOfApp(app, 'en').way('certificate').label)).toEqual(['connect.way.app.keyThere', 'connect.way.app.certificate'])
})

test('what only a program needs is missing for a program, and for nobody else', async () => {
  const box = (await loadApp('box'))!
  const way = (name: string, fields: object[] = []) => ({ way: name, isOne: false, isUsual: false, fields })
  const form = formOfApp({ fields: [], account: [], signIn: [way('area'), way('person'), way('program')] } as unknown as Form, box)
  const empty = draftForApp(form, box)
  const missing = (draft: Draft) => [...problemsOf(form, draft)].map(([at, { kind }]) => [at, kind])
  expect(missing({ ...empty, way: 'program' })).toEqual([['fields.enterprise', 'missing']])
  expect(missing({ ...empty, way: 'program', values: { 'fields.enterprise': '  ' } })).toEqual([['fields.enterprise', 'missing']])
  expect(missing({ ...empty, way: 'program', values: { 'fields.enterprise': '4711001' } })).toEqual([])
  for (const other of ['area', 'person']) expect(missing({ ...empty, way: other })).toEqual([])
})

test('what a system wants only to tell by itself what is new may stay empty, and the key of its service account has no password', async () => {
  const google = (await loadApp('google-workspace'))!
  const form = { fields: [], account: [], signIn: [{ way: 'service_account', isOne: false, isUsual: false, fields: [] }] } as unknown as Form
  const ofGoogle = formOfApp(form, google)
  expect(ofGoogle.fields[0]!.fields!.map(({ name, isRequired }) => [name, isRequired])).toEqual([['mail_topic', false], ['push_account', false], ['mail_checked_by', false], ['many_at_once', false], ['mail_warning', false]])
  expect(ofGoogle.secretsOf!('service_account').map(({ name }) => name)).toEqual(['key'])
  expect([problemsOf(ofGoogle, draftForApp(ofGoogle, google)).size, wordsOfApp(google, 'en').more!('fields'), wordsOfApp(google, 'en').more!('')]).toEqual([0, 'connect.app.tells', null])
  const empty = draftForApp(ofGoogle, google)
  expect(settingsOf(ofGoogle, empty)).not.toHaveProperty('fields')
  expect(settingsOf(ofGoogle, { ...empty, values: { 'fields.mail_topic': 'projects/p/topics/t' } })).toMatchObject({ fields: { mail_topic: 'projects/p/topics/t' } })
  const salesforce = (await loadApp('salesforce'))!
  expect(formOfApp(form, salesforce).fields[0]!.fields!.map(({ name, isRequired }) => [name, isRequired])).toEqual([['site', true], ['mail_warning', false]])
})

test('who has signed the certificate is asked only for a system that can run on a server of the company', async () => {
  const form = { fields: [{ name: 'at_once', type: 'number', isRequired: false }, { name: 'ca', type: 'text', isRequired: false }], account: [], signIn: [{ way: 'key', isOne: false, isUsual: false, fields: [] }] } as unknown as Form
  const asked = async (id: string) => formOfApp(form, (await loadApp(id))!).fields.some(({ name }) => name === 'ca')
  expect(await Promise.all(['n8n', 'github', 'jira-data-center', 'todoist', 'contentful', 'slack'].map(asked))).toEqual([true, true, true, false, false, false])
})

test('where a smaller key opens some of the actions, a new connection begins with these and with no start', async () => {
  const algolia = (await loadApp('algolia'))!
  const form = { fields: [], account: [], signIn: [{ way: 'key', isOne: false, isUsual: false, fields: [] }] } as unknown as Form
  expect(draftForApp(formOfApp(form, algolia), algolia).more).toEqual({ app: 'algolia', actions: ['find', 'read-record'], starts: [] })
  expect(draftForApp(formOfApp(form, todoist), todoist).more).toEqual({ app: 'todoist' })
})

test('mailboxes are asked for only where the system has some, and in words of their own beside an account', async () => {
  const list = { name: 'acts_for', type: 'names' as const, isRequired: false }
  const client = { name: 'client_id', type: 'text' as const, isRequired: true, longest: 200 }
  const form = { fields: [], signIn: ['program', 'certificate', 'area', 'person'].map((way) => ({ way, fields: [client, list] })), secretsOf: () => [] } as unknown as Form
  const [office, dynamics] = [(await loadApp('microsoft-365'))!, (await loadApp('dynamics'))!]
  const names = (app: typeof office) => Object.fromEntries(formOfApp(form, app).signIn.map(({ way, fields }) => [way, fields.map(({ name }) => name)]))
  expect(names(office)).toEqual({ program: ['client_id', 'acts_for'], certificate: ['client_id', 'acts_for'], area: ['client_id', 'acts_for'], person: ['client_id', 'acts_for'] })
  expect(names(dynamics)).toEqual({ program: ['client_id'], certificate: ['client_id'], area: ['client_id'], person: ['client_id'] })
  const words = wordsOfApp(office, 'en')
  expect(['program', 'certificate', 'area', 'person'].map((way) => [words.stands!(`${way}.acts_for`, draft()), words.field(`${way}.acts_for`).label])).toEqual([
    ['first', 'connect.field.mailboxes'], ['first', 'connect.field.mailboxes'], ['first', 'connect.field.mailboxes.beside'], ['first', 'connect.field.mailboxes.beside'],
  ])
})

test('the first mailbox of a program is more than before, and one beside an account is not', () => {
  const of = (way: string, people: string): Draft => ({ way, values: { [`${way}.acts_for`]: people }, pairs: {}, test: false })
  for (const way of ['program', 'certificate']) expect([worksForMore(of(way, ''), of(way, 'desk@acme.test')), worksForMore(of(way, 'desk@acme.test'), of(way, ''))]).toEqual([true, false])
  for (const way of ['area', 'person']) expect(worksForMore(of(way, ''), of(way, 'desk@acme.test'))).toBe(false)
})

test('a system in which people talk with agents takes the bot of the channel, and asks for no second key', async () => {
  const form = { fields: [], account: [], signIn: ['key', 'channel', 'area'].map((way) => ({ way, isOne: false, isUsual: false, fields: [] })) } as unknown as Form
  const waysAndParts = async (id: string) => {
    const { signIn, secretsOf } = formOfApp(form, (await loadApp(id))!)
    return signIn.map(({ way }) => [way, secretsOf!(way).map(({ name }) => name).join()])
  }
  expect([await waysAndParts('slack'), await waysAndParts('telegram'), await waysAndParts('discord')]).toEqual([[['area', 'secret'], ['channel', ''], ['key', 'token']], [['channel', ''], ['key', 'key']], [['key', 'key']]])
})

test('another name on the list of a service account is more than before, and one less is not', () => {
  const of = (people: string, way = 'service_account'): Draft => ({ way, values: { 'service_account.acts_for': people }, pairs: {}, test: false })
  const before = of('desk@acme.test\nmia@acme.test')
  expect(worksForMore(before, of('desk@acme.test\nmia@acme.test\nben@acme.test'))).toBe(true)
  expect([of('mia@acme.test'), of('Mia@acme.test\n\ndesk@acme.test\n'), of('', 'key')].map((after) => worksForMore(before, after))).toEqual([false, false, false])
  // of another way, everything is another one: that needs a second administrator anyway
  expect(worksForMore(of('', 'key'), before)).toBe(false)
})

test('only a made-up copy that nobody has marked for tests is told apart, whatever way signs in', () => {
  const of = (at: string, test: boolean, way = 'key'): Draft => ({ way, values: { made_up: at }, pairs: {}, test })
  expect([of('http://127.0.0.1:4160', false), of('http://127.0.0.1:4160', false, 'area')].map(isUnmarkedCopy)).toEqual([true, true])
  expect([of('http://127.0.0.1:4160', true), of('  ', false), of('', true), draft()].map(isUnmarkedCopy)).toEqual([false, false, false, false])
})

test('what waits for a person first can go out without one, action by action, and only while the area allows the action', async () => {
  const github = (await loadApp('github'))!
  const form = { fields: ['actions', 'starts', 'asks_nobody', 'at_once'].map((name) => ({ name, type: 'list', isRequired: false })), account: [], signIn: [], secretsOf: () => [] } as unknown as Form
  // it has a place of its own on the page, so the list of the other settings does not show it again
  expect(formOfApp(form, github).fields.map(({ name }) => name)).toEqual(['fields', 'at_once'])
  const empty = draftForApp(form, github)
  expect(waitingIn(github, { actions: null, starts: null })).toEqual(expect.arrayContaining(['publish-release', 'delete-release-draft']))
  expect(waitingIn(github, { actions: new Set(['find-issues', 'publish-release']), starts: null })).toEqual(['publish-release'])
  // what nobody can ever bring back always waits, so nobody is offered to let it go
  const hubspot = (await loadApp('hubspot'))!
  expect(hubspot.actions['forget-person']!.asks_first).toMatchObject([{ because: 'for_good' }])
  expect(waitingIn(hubspot, { actions: new Set(['forget-person', 'send-marketing-email']), starts: null })).toEqual(['send-marketing-email'])
  const free = withNobodyAsked(empty, ['publish-release', 'delete-release-draft'])
  expect(settingsOf(form, free)).toMatchObject({ app: 'github', asks_nobody: ['delete-release-draft', 'publish-release'] })
  expect([asksFewer(empty, free), asksFewer(free, empty), asksFewer(free, withNobodyAsked(free, ['publish-release']))]).toEqual([true, false, false])
  // what nobody may do any more is not named any more
  const less = withRules(free, { actions: new Set(['publish-release']), starts: new Set() })
  expect([...asksNobodyIn(less)]).toEqual(['publish-release'])
  expect(settingsOf(form, withRules(free, { actions: new Set(['find-issues']), starts: new Set() }))).not.toHaveProperty('asks_nobody')
  expect(settingsOf(form, withNobodyAsked(free, []))).not.toHaveProperty('asks_nobody')
})

test('what holds for the work of agents over there stands in the form at once, by a short name with the rest behind it', async () => {
  const [github, google, box] = [(await loadApp('github'))!, (await loadApp('google-workspace'))!, (await loadApp('box'))!]
  const stands = (app: typeof github) => Object.fromEntries(Object.keys(app.settings!).map((name) => [name, wordsOfApp(app, 'en').stands!(`fields.${name}`, draft())]))
  expect(stands(github)).toEqual({ branches: 'first', workflows: 'first', host: 'first', storage: 'first' })
  expect(stands(box)).toEqual({ enterprise: 'first' })
  // two are only so that Google tells by itself what is new
  expect(stands(google)).toEqual({ mail_topic: 'more', push_account: 'more', mail_checked_by: 'first', many_at_once: 'first', mail_warning: 'first' })
  for (const language of ['en', 'de'] as const) for (const [name, { title, example }] of Object.entries(github.settings!)) {
    const { said } = wordsOfApp(github, language).field(`fields.${name}`)
    expect(said!.label.length).toBeLessThan(160)
    expect(said!.example).toBe(example)
    expect([`${said!.label}. ${said!.hint}`, said!.label]).toContain(title[language].endsWith('.') || !title[language].includes('. ') ? title[language] : `${title[language]}.`)
  }
  expect(wordsOfApp(github, 'en').field('fields.host').said).toEqual({ label: 'Your own GitHub Enterprise Server: the name of the host in its address', hint: 'Without an entry, github.com.', example: 'github.example.com' })
})

test('one list holds for all actions that have the same field, and what is allowed later gets it too', async () => {
  const github = (await loadApp('github'))!
  const all = boundsOf(github, { actions: null, starts: null })
  const repos = all.filter((bound) => bound.field === 'repo')
  expect(repos.length).toBeGreaterThan(40)
  expect(new Set(repos.map((bound) => sharedBy(github, bound))).size).toBe(1)
  // the kind of an issue and that of a commit have the same name, and starts do not share a list
  expect(all.filter(({ field }) => field === 'kind').map((bound) => sharedBy(github, bound))).toEqual([null, null, null, null])
  expect(boundsOf(todoist, { actions: null, starts: null }).every((bound) => sharedBy(todoist, bound) === null)).toBeTrue()
  const forGithub = draftForApp({ fields: [], account: [], signIn: [] } as unknown as Form, github)
  const held = withListFor(forGithub, repos, ['acme/shop'])
  expect([isAlike(held, repos), Object.keys(held.more!.only as object).length, isAlike(withList(held, repos[3]!, []), repos)]).toEqual([true, repos.length, false])
  const only = (one: Draft, id: string) => listOf(one, { id, field: 'repo' })
  // first two are allowed, then a third one: it reaches no further than they do
  const two = withRules(held, { actions: set('make-issue', 'make-branch'), starts: set() })
  expect(Object.keys(two.more!.only as object).sort()).toEqual(['make-branch', 'make-issue'])
  const three = heldAlike(github, two, withRules(two, { actions: set('make-issue', 'make-branch', 'make-commit'), starts: set() }))
  expect(only(three, 'make-commit')).toEqual(['acme/shop'])
  // where each has a list of its own, a new one begins without
  const different = withList(two, { id: 'make-issue', field: 'repo' }, ['acme/tools'])
  expect(only(heldAlike(github, different, withRules(different, { actions: set('make-issue', 'make-branch', 'make-commit'), starts: set() })), 'make-commit')).toEqual([])
  // and one that somebody has freed stays free
  const freed = withList(three, { id: 'make-commit', field: 'repo' }, [])
  expect(only(heldAlike(github, freed, freed), 'make-commit')).toEqual([])
})

test('what needs a list has one for all of its actions, and stands never together with what needs none', async () => {
  for (const [id, name, count] of [['discord', 'channel', 9], ['telegram', 'chat', 14]] as const) {
    const app = (await loadApp(id))!
    const all = boundsOf(app, { actions: null, starts: null }).filter(({ field, isNeeded }) => field === name && isNeeded)
    const shared = Map.groupBy(all, (bound) => sharedBy(app, bound))
    // "make-thread" says "Number of the channel" and means no thread, so it has a list of its own
    expect([...shared].filter(([key]) => key !== null).map(([, some]) => some.length), id).toEqual([count])
    expect(all.every(({ hasInside }) => hasInside === (id === 'discord')), id).toBeTrue()
    const some = shared.get(sharedBy(app, all[0]!))!
    // whoever had a list for one of them only gets one list with everything that stood there
    const old = withList(draftForApp({ fields: [], account: [], signIn: [] } as unknown as Form, app), some[1]!, ['1', '2'])
    const other = withList(old, some[3]!, ['2', '3'])
    expect([isAlike(other, some), listOfAll(other, some), isAlike(withListFor(other, some, listOfAll(other, some)), some)]).toEqual([false, ['1', '2', '3'], true])
  }
  // Notion holds nothing back without a list, so its fields stay with each other
  const notion = (await loadApp('notion'))!
  const mixed = { ...notion, actions: { ...notion.actions, 'make-row': { ...notion.actions['make-row']!, bounds: { database: { of: 'values' as const, needed: true } } } } } as unknown as typeof notion
  const [needed] = boundsOf(mixed, { actions: null, starts: null }).filter((bound) => bound.isNeeded)
  expect(sharedBy(mixed, needed!)).toBeNull()
})

test('no page has a box for each of a hundred actions', async () => {
  for (const id of ['github', 'microsoft-365', 'google-workspace']) {
    const app = (await loadApp(id))!
    const bounds = boundsOf(app, { actions: null, starts: null })
    expect(new Set(bounds.map((bound) => sharedBy(app, bound) ?? `${bound.id}/${bound.field}`)).size, `${id}, of ${bounds.length}`).toBeLessThanOrEqual(35)
  }
})

test('what is more private than the rest is allowed only when somebody ticks it, and holds no other action back', async () => {
  const office = (await loadApp('microsoft-365'))!
  const everything = { actions: null, starts: null }
  const all = Object.keys(office.actions)
  // what was said in a meeting, and what works on the rights and the bin of a site or needs a right that nobody has given yet
  const named = toBeNamed(office)
  expect(named).toEqual(expect.arrayContaining(['read-meeting-notes', 'give-right', 'delete-site-below', 'list-thrown-away']))
  expect(named).toEqual(all.filter((id) => office.actions[id]!.when_named === true))
  expect(allowedBy(office, everything)).toEqual(all.filter((id) => !named.includes(id)))
  expect(allowedBy(office, { actions: set('read-meeting-notes', 'read-cells'), starts: set() })).toEqual(['read-cells', 'read-meeting-notes'].sort((one, other) => all.indexOf(one) - all.indexOf(other)))
  expect([toBeNamed(todoist), allowedBy(todoist, everything)]).toEqual([[], Object.keys(todoist.actions)])
  // the same holds for the yes of a person and for the lists
  const strict = { ...office, actions: { ...office.actions, 'read-meeting-notes': { ...office.actions['read-meeting-notes']!, asks_first: [{ because: 'many' as const }], bounds: { meeting: { of: 'values' as const } } } } }
  expect(waitingIn(strict, everything)).toEqual(waitingIn(office, everything))
  expect(boundsOf(strict, everything)).toEqual(boundsOf(office, everything))
  const alone = { actions: set('read-meeting-notes'), starts: set() }
  expect([waitingIn(strict, alone), boundsOf(strict, alone).map(({ id, field }) => [id, field])]).toEqual([['read-meeting-notes'], [['read-meeting-notes', 'meeting']]])
})
