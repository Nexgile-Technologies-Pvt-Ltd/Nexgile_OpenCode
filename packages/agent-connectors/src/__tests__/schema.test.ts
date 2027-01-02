/** What a description may not say, each with the words that its author reads. */
import { expect, test } from 'bun:test'
import { readApp } from '../../scripts/read.ts'
import { APPS } from '../all/index.ts'
import { asksFirstOf, seeEachOther } from '../calls/index.ts'
import { type AppDescription, AppDescriptionSchema, leavesRecord } from '../schema/index.ts'

const good = readApp('todoist')
type Change = (app: Record<string, any>) => void
const said = (change: Change): string => {
  const app = structuredClone(good) as unknown as Record<string, any>
  change(app)
  const result = AppDescriptionSchema.safeParse(app)
  return result.success ? 'taken' : result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('\n')
}

test('the example is taken as it is', () => {
  expect(said(() => {})).toBe('taken')
})

/** A system that tells everybody the same. */
function asNobody(app: any): void {
  app.sign_in = { none: true }
  app.rights = {}
  delete app.account.name
  for (const [id, action] of Object.entries<any>(app.actions)) if (action.changes) delete app.actions[id]; else action.right = []
  delete app.starts
}
function withCertificate(app: Record<string, any>, as: 'client' | 'grant'): Record<string, any> {
  app.sign_in.certificate = { token_url: 'https://todoist.com/oauth/token', as, algorithm: 'RS256' }
  return app.sign_in.certificate
}
const forAccount = (app: Record<string, any>): Record<string, any> => Object.assign(withCertificate(app, 'grant'), { account: { title: { en: 'Account', de: 'Konto' }, example: 'mia' } })
/** An app that somebody has installed over there. */
function withInstalled(app: Record<string, any>): Record<string, any> {
  return (app.sign_in.certificate = {
    token_url: 'https://todoist.com/installed/${account}/tokens', as: 'bearer', algorithm: 'RS256', answer: { token: 'token', ends_at: 'expires_at' },
    account: { title: { en: 'Installation', de: 'Installation' }, example: '12', pattern: '^[0-9]+$' },
  })
}
/** A company can run the system itself. Whoever says so says where everything is there. */
function withOwnServer(a: Record<string, any>): Record<string, any> {
  a.settings = { host: { title: { en: 'Server', de: 'Server' }, example: 'tasks.example.com', optional: true }, storage: { title: { en: 'Storage', de: 'Speicher' }, example: 'files.example.com', optional: true } }
  const there = 'https://${settings.host}'
  return (a.own_server = {
    setting: 'host', docs: 'https://developer.example.com/own', rights_page: `${there}/apps`, stores: ['files'],
    addresses: { ...Object.fromEntries(Object.keys(a.addresses).map((name) => [name, `${there}/${name}`])), files: 'https://*.${settings.storage}' },
    ...(a.sign_in.key && { key: { from: `${there}/keys` } }), ...(a.sign_in.consent && { consent: { authorize_url: `${there}/authorize`, token_url: `${there}/token` } }),
  })
}
function withProgram(a: Record<string, any>, extra: Record<string, string>): void {
  a.sign_in.program = { token_url: 'https://api.todoist.com/token', extra }
}
function withCompany(a: Record<string, any>): void {
  a.settings = { company: { title: { en: 'x', de: 'x' }, example: '1', optional: true } }
}
/** Its hooks lie at an address that not everybody has, and take a signature in the place of the key. */
function signsAtHooks(a: Record<string, any>): void {
  a.settings = { hooks: { title: { en: 'x', de: 'x' }, example: 'hooks.example.com', optional: true } }
  a.addresses.hooks = 'https://${settings.hooks}'
  a.sign_in.key.as = { header: 'X-Key', signs: { at: ['hooks'], title: { en: 'Words for signing', de: 'Wörter zum Unterschreiben' } } }
}
function withLook(a: Record<string, any>): void {
  Object.assign(a.actions['finish-task'], { repeat: 'look', look: { request: { method: 'GET', path: '/tasks', query: { mark: '${run.attempt}' } }, answer: { list: 'results' } } })
  a.actions['finish-task'].request.body = { mark: '${run.attempt}' }
}
function withOwnFields(a: Record<string, any>): void {
  a.fields_of = { docs: 'https://docs.example.com/fields', right: 'data:read', kinds: { task: { en: 'Task', de: 'Aufgabe' } } }
  a.actions['read-task'].output.properties.own = { type: 'object', title: 'Own fields', properties: {} }
  a.actions['read-task'].own_fields = { of: { kind: 'task' }, output: 'own' }
}
/** What a company has set up there: its projects, and the sections of one. */
function withChoices(a: Record<string, any>): void {
  const about = (en: string) => ({ title: { en, de: en }, docs: 'https://docs.example.com/projects', right: 'data:read' })
  a.choices = { project: about('Project'), section: { ...about('Section'), within: { project: 'needed' } } }
  Object.assign(a.actions['read-task'].input.properties, { project: { type: 'string', title: 'Project' }, sections: { type: 'array', title: 'Sections', items: { type: 'string' } }, most: { type: 'integer', title: 'Most' } })
  a.actions['read-task'].choices = { project: 'project', sections: 'section' }
}
/** An action with a file in its input. */
const fileIn = (app: Record<string, any>): Record<string, any> => {
  const action = app.actions['finish-task']
  action.input.properties.paper = { type: 'string', format: 'file', title: 'File' }
  return action
}
/** Somebody can sign in with a service account, and every action and start says in whose name. */
function withServiceAccount(app: Record<string, any>): Record<string, any> {
  app.sign_in.service_account = { token_url: 'https://oauth2.todoist.com/token', person: 'person', title: { en: 'Key file', de: 'Schlüsseldatei' }, from: 'https://todoist.com/keys', page: 'https://todoist.com/rights' }
  for (const { input } of [...Object.values<any>(app.actions), ...Object.values<any>(app.starts)]) input.properties.person = { type: 'string', format: 'email', title: 'In whose name' }
  app.starts['task-finished'].event.account_by = 'name'
  return app
}
/** An account that works in shared mailboxes too, and a program that works in nothing else. */
function withMailboxes(app: Record<string, any>): Record<string, any> {
  const title = { en: 'x', de: 'x' }
  app.sign_in.program = { token_url: 'https://todoist.com/token', client_in: 'body' }
  Object.assign(app.rights, { 'shared:read': { title, of_program: 'data:read' }, 'own:only': { title, of_program: null } })
  Object.assign(app.actions['read-task'], { right_with: { mailbox: 'shared:read' }, input: structuredClone(app.actions['read-task'].input) })
  app.actions['read-task'].input.properties.mailbox = { type: 'string', format: 'email', title: 'Mailbox' }
  app.acts_for = { field: 'mailbox', title, looks: [{ right: 'shared:read', request: { method: 'GET', path: '/users/{mailbox}' } }] }
  app.account.of_program = 'itself'
  return app
}
/** The events of the start come in the messages of another service, and only as long as somebody asks for them. */
function withToken(app: Record<string, any>): Record<string, any> {
  const { event } = app.starts['task-finished']
  delete event.signature
  const title = { en: 'x', de: 'x' }
  app.settings = { sender: { title, example: 'push@todoist.com', pattern: '^[^@]+@[^@]+$', optional: true }, topic: { title, example: 'tasks', optional: true } }
  return Object.assign(event, { token: { issuer: 'https://todoist.com', keys: 'https://todoist.com/keys', email: 'sender' }, inside: 'message.data', account_by: 'name', renew: { every: '1d', request: { method: 'POST', path: '/watch', body: { topic: '${settings.topic}' } } } })
}

/** Events that bring the secret themselves, from a system that is told our address by a function. */
function withSecretInside(app: Record<string, any>): Record<string, any> {
  const { event } = app.starts['task-finished']
  for (const name of ['signature', 'page', 'value', 'is']) delete event[name]
  return Object.assign(event, { secret_in: 'clientState', question: 'validationToken', list: 'value', tells_only: true, renew: { every: '1h', code: 'tell-of-tasks', when: 'lifecycleEvent' } })
}

/** A person is asked first: for a project that everybody can see, for many notes at once, and when nobody says for whom it is. */
function withAsks(a: Record<string, any>): Record<string, any>[] {
  Object.assign(a.actions['make-task'].input.properties, { shown_to: { type: 'string', title: 'Shown to', enum: ['me', 'everybody'] }, watchers: { type: 'array', title: 'Watchers', items: { type: 'string' } }, count: { type: 'integer', title: 'How many' }, loud: { type: 'boolean', title: 'Loud' } })
  return (a.actions['make-task'].asks_first = [
    { because: 'public', when: { field: 'shown_to', is: ['everybody'] } }, { because: 'many', when: { field: 'watchers', more_than: 1 } }, { because: 'costs', when: { field: 'count', more_than: 10 } },
    { because: 'rights', when: { field: 'shown_to', given: false } }, { because: 'public', when: { field: 'loud', is: [true] } },
  ])
}

/** Everybody who gets it reads the addresses of the others. */
function withReaders(a: Record<string, any>): Record<string, any> {
  const address = { type: 'string', title: 'Address', format: 'email' }
  Object.assign(a.actions['make-task'].input.properties, { to: { type: 'array', title: 'To', items: address }, cc: address, bcc: address, names: { type: 'array', title: 'Names', items: { type: 'string' } } })
  a.actions['make-task'].asks_first = [{ because: 'strangers', when: { see_each_other: ['to', 'cc'] } }]
  return a.actions['make-task'].asks_first[0]
}

/** The terms of the vendor say how long an answer may stay with us. */
const withTerms = (a: Record<string, any>): Record<string, any> => (a.leaves_record = { after: 'run', stays: ['task'], docs: 'https://todoist.com/terms', about: { en: 'It may not be kept.', de: 'Es darf nicht bleiben.' } })

const REFUSED: Array<[string, Change, string]> = [
  ['a system that gets a text by itself', (a) => { Object.assign(fileIn(a), { fetches: ['task'], code: 'x' }) }, 'actions.finish-task.fetches: "task" is no file of an action with "code".'],
  ['a file that the system gets by itself, and a request that has no place for its address', (a) => { fileIn(a).fetches = ['paper'] }, 'actions.finish-task.fetches: "paper" is no file of an action with "code".'],
  ['words for a picture that is a text', (a) => { fileIn(a).told_of = { task: 'paper' } }, 'actions.finish-task.told_of.task: Name a field with "format: file", and the field with its words.'],
  ['words for a picture in a field that is not there', (a) => { fileIn(a).told_of = { paper: 'words' } }, 'actions.finish-task.told_of.paper: Name a field with "format: file", and the field with its words.'],
  ['a read that asks a person first', (a) => { a.actions['read-task'].asks_first = [{ because: 'public' }] }, 'actions.read-task.asks_first: It changes nothing, so nobody has to say yes.'],
  ['a read that shows what would come of it', (a) => { a.actions['read-task'].shows = 'what-comes' }, 'actions.read-task.shows: It changes nothing, so nobody has to see before what it would do.'],
  ['a function that shows it with a name that is none', (a) => { a.actions['make-task'].shows = 'What comes' }, 'actions.make-task.shows'],
  ['a person who is asked for a reason that nobody knows', (a) => { a.actions['make-task'].asks_first = [{ because: 'odd' }] }, 'actions.make-task.asks_first.0.because'],
  ['a read that says who has answered already', (a) => { a.actions['read-task'].answered = { code: 'answered-since', shown_by: ['read-task'] } }, 'actions.read-task.answered: It writes to nobody, so nobody can have been faster.'],
  ['an answer that nobody can read afterwards', (a) => { a.actions['make-task'].answered = { code: 'answered-since', shown_by: ['read-talk'] } }, 'actions.make-task.answered.shown_by: There is no read "read-talk".'],
  ['an answer that is shown by an action that changes something', (a) => { a.actions['make-task'].answered = { code: 'answered-since', shown_by: ['make-task'] } }, 'actions.make-task.answered.shown_by: There is no read "make-task".'],
  ['a person who is asked for no reason', (a) => { a.actions['make-task'].asks_first = [] }, 'actions.make-task.asks_first'],
  ['a condition on a field that is not there', (a) => { withAsks(a)[0]!.when.field = 'seen_by' }, 'asks_first.0.when: The input has no field "seen_by".'],
  ['a condition that counts a text', (a) => { withAsks(a)[1]!.when.field = 'title' }, 'asks_first.1.when: "title" is no number and no list'],
  ['a condition with a value that never comes', (a) => { withAsks(a)[0]!.when.is = ['public'] }, 'asks_first.0.when.is: "shown_to" never says "public".'],
  ['a condition that takes a text for yes or no', (a) => { withAsks(a)[4]!.when.is = ['true'] }, 'asks_first.4.when.is: "loud" never says "true".'],
  ['readers who know each other, without the fields with their addresses', (a) => { delete withReaders(a).when }, 'actions.make-task.asks_first.0.when: Only "strangers" says which addresses see each other, and it has to'],
  ['readers of each other for another reason', (a) => { withReaders(a).because = 'many' }, 'actions.make-task.asks_first.0.when: Only "strangers" says which addresses see each other'],
  ['strangers by what a field says', (a) => { withReaders(a).when = { field: 'to', more_than: 1 } }, 'actions.make-task.asks_first.0.when: Only "strangers" says which addresses see each other'],
  ['readers in a field without addresses', (a) => { withReaders(a).when.see_each_other = ['to', 'names'] }, 'asks_first.0.when.see_each_other: "names" is no field of the input with addresses ("format: email").'],
  ['readers in a field that is not there', (a) => { withReaders(a).when.see_each_other = ['copy'] }, 'asks_first.0.when.see_each_other: "copy" is no field of the input with addresses ("format: email").'],
  ['a condition that says two things', (a) => { withAsks(a)[1]!.when.given = true }, 'Say when: { field: to, more_than: 1 }'],
  ['terms without the page where they stand', (a) => { delete withTerms(a).docs }, 'leaves_record.docs'],
  ['terms at an address without encryption', (a) => { withTerms(a).docs = 'http://todoist.com/terms' }, 'Write a full address that begins with "https:".'],
  ['a time to stay that nobody can count', (a) => { withTerms(a).after = '2 weeks' }, 'leaves_record.after'],
  ['a time to stay above a year', (a) => { withTerms(a).after = '400d' }, 'leaves_record.after'],
  ['a field that stays and that no answer has', (a) => { withTerms(a).stays = ['place'] }, 'leaves_record.stays.0: No answer has a field "place".'],
  ['an answer that leaves, of a system that says nothing of it', (a) => { a.actions['read-task'].leaves_record = { after: '48h' } }, 'actions.read-task.leaves_record: Say it for the system first'],
  ['a change whose proof would leave', (a) => { withTerms(a); a.actions['make-task'].leaves_record = { after: '48h' } }, 'actions.make-task.leaves_record: It changes something'],
  ['an action that says yes to it', (a) => { withTerms(a); a.actions['read-task'].leaves_record = true }, 'Write { after: 48h }, or false for an answer that may be kept.'],
  ['a word in one language only', (a) => { delete a.actions['make-task'].title.de }, 'actions.make-task.title.de'],
  ['an address without encryption', (a) => { a.addresses.api = 'http://api.todoist.com' }, 'Write a full address that begins with "https:".'],
  ['a header that has the key nowhere', (a) => { a.sign_in.key.as = { header: 'Authorization', with: 'OAuth' } }, 'Write ${key} once'],
  ['a header that has the key twice', (a) => { a.sign_in.key.as = { header: 'Authorization', with: '${key} ${key}' } }, 'Write ${key} once'],
  ['a setting beside the key that is not there', (a) => { a.sign_in.key.as = { header: 'Authorization', with: 'app=${settings.app_key} ${key}' } }, '"settings" has no field "app_key".'],
  ['a setting beside the only way to sign in that can be missing', (a) => { a.settings = { app_key: { title: { en: 'x', de: 'x' }, example: 'app', optional: true } }; a.sign_in = { key: { ...a.sign_in.key, as: { header: 'Authorization', with: 'app=${settings.app_key} ${key}' } } } }, 'The setting "app_key" can be missing'],
  ['more for the token of a program from a setting that is not there', (a) => { withProgram(a, { of: '${settings.company}' }) }, 'sign_in.program.extra: "settings" has no field "company".'],
  ['more for the token of the only way to sign in from a setting that can be missing', (a) => { withProgram(a, { of: '${settings.company}' }); withCompany(a); a.sign_in = { program: a.sign_in.program } }, 'The setting "company" can be missing'],
  ['more for the token of a program from what a call has', (a) => { withProgram(a, { of: '${input.id}' }) }, 'sign_in.program.extra: Only ${settings.…} can stand here.'],
  ['a key behind "?" at an address that is not there', (a) => { a.sign_in.key.as = { header: 'X-Key', in_address: { name: 'key', at: ['maps'] } } }, '"addresses" has no "maps".'],
  ['a key behind "?" at nobody\'s address', (a) => { a.sign_in.key.as = { header: 'X-Key', in_address: { name: 'key', at: [] } } }, 'sign_in.key.as'],
  ['a key that asks about itself at no path', (a) => { a.sign_in.key.as = { header: 'X-Key', asks_itself: 'keys' } }, 'sign_in.key.as'],
  ['a smaller key with a right that is not there', (a) => { a.sign_in.key.first = { title: { en: 'x', de: 'x' }, rights: ['fly'] } }, 'sign_in.key.first.rights: "rights" does not say what "fly" is.'],
  ['a smaller key that opens nothing', (a) => { a.rights.other = { title: { en: 'x', de: 'x' } }; a.sign_in.key.first = { title: { en: 'x', de: 'x' }, rights: ['other'] } }, 'sign_in.key.first.rights: A smaller key opens some of the actions, and not all of them.'],
  ['a smaller key that opens everything', (a) => { a.sign_in.key.first = { title: { en: 'x', de: 'x' }, rights: Object.keys(a.rights) } }, 'A smaller key opens some of the actions, and not all of them.'],
  ['an address that is signed for and is not there', (a) => { signsAtHooks(a); a.sign_in.key.as.signs.at = ['maps'] }, '"addresses" has no "maps".'],
  ['a signature in the place of the key where all the actions are', (a) => { signsAtHooks(a); a.sign_in.key.as.signs.at = ['api'] }, 'The address "api" takes the key itself.'],
  ['a signature for a place of files', (a) => { signsAtHooks(a); a.stores = ['hooks'] }, 'The place for files "hooks" takes no sign-in.'],
  ['a setting that can be missing, in an address with the key', (a) => { signsAtHooks(a); delete a.sign_in.key.as.signs }, 'The setting "hooks" can be missing'],
  ['an empty list that is left out, of nobody knows which list', (a) => { a.actions['read-task'].answer.no_list = 'empty' }, 'actions.read-task.answer.no_list: Say in "list" where the list stands when there is one.'],
  ['words of a refusal behind it and beside it', (a) => { a.actions['read-task'].answer.says_no = { at: 'status', yes: 'OK', words: 'text', beside: 'message' } }, 'Say once where the words stand'],
  ['no address "api"', (a) => { a.addresses = { other: 'https://a.example.com' } }, 'One address has the name "api".'],
  ['no way to sign in', (a) => { a.sign_in = {} }, 'Say how somebody signs in'],
  ['nobody who signs in, beside a key', (a) => { asNobody(a); a.sign_in.key = structuredClone((good as any).sign_in.key) }, 'sign_in.none: Nobody signs in, so there is no other way beside it.'],
  ['nobody who signs in, who has a name', (a) => { asNobody(a); a.account.name = 'content' }, 'account.name: Nobody signs in, so there is no account that has a name.'],
  ['nobody who signs in, who has rights', (a) => { asNobody(a); a.rights = structuredClone((good as any).rights) }, 'rights: Nobody signs in, so nobody has a right.'],
  ['nobody who signs in, who changes something', (a) => { asNobody(a); a.actions['make-task'] = structuredClone((good as any).actions['make-task']) }, 'actions.make-task.changes: Nobody signs in, so nobody could say who has changed something.'],
  ['an account without a name where somebody signs in', (a) => { delete a.account.name }, 'account.name: Say where the answer has it.'],
  ['calls that count together at an address that is not there', (a) => { a.pace = { together: [{ at: ['files'], every: '3s' }] } }, 'pace.together.0.at: "addresses" has no "files".'],
  ['calls that count together twice', (a) => { a.pace = { together: [{ at: ['api'], every: '3s' }, { at: ['api'], per_hour: 10 }] } }, 'pace.together.1.at: "api" is counted once more above.'],
  ['calls that count together without a limit, and with two', (a) => { a.pace = { together: [{ at: ['api'] }] } }, 'Say either "every" or "per_hour".'],
  ['calls that count together with two limits', (a) => { a.pace = { together: [{ at: ['api'], every: '3s', per_hour: 10 }] } }, 'Say either "every" or "per_hour".'],
  ['a right that nobody explains', (a) => { a.actions['make-task'].right = 'task:add' }, '"rights" does not say what "task:add" is.'],
  ['a right within itself', (a) => { a.rights['data:read'].includes = ['data:read'] }, 'There is no other right "data:read".'],
  ['a change that does not say how it is undone', (a) => { delete a.actions['make-task'].undo }, 'Name the action that takes it back, or write null.'],
  ['a change that does not say what a second time does', (a) => { delete a.actions['make-task'].repeat }, 'Say what happens when it is sent twice'],
  ['a read that can be undone', (a) => { a.actions['read-task'].undo = null }, 'It changes nothing'],
  ['a reason why nothing takes it back beside an action that does', (a) => { a.actions['make-task'].no_way_back = 'sent' }, 'actions.make-task.no_way_back: This is only for an action that changes something and that nothing takes back.'],
  ['a read that says why nothing takes it back', (a) => { a.actions['read-task'].no_way_back = 'sent' }, 'actions.read-task.no_way_back'],
  ['a reason that nobody knows', (a) => { a.actions['delete-task'].no_way_back = 'because' }, 'actions.delete-task.no_way_back'],
  ['an undo that is not there', (a) => { a.actions['make-task'].undo = 'destroy-task' }, 'There is no other action "destroy-task" that changes something.'],
  ['an undo that changes nothing', (a) => { a.actions['make-task'].undo = 'read-task' }, 'There is no other action "read-task"'],
  ['an undo that would not know what to undo', (a) => { a.actions['make-task'].output = { type: 'object', properties: { id: { type: 'string' } } }; a.actions['make-task'].answer.fields = {} }, '"delete-task" needs "task"'],
  ['a request and a function', (a) => { a.actions['make-task'].code = 'make' }, 'It has either a request or a function in "code".'],
  ['neither of them', (a) => { delete a.actions['read-task'].request }, 'It has either a request or a function in "code".'],
  ['an action without a heading beside others with one', (a) => { inParts(a); delete a.actions['read-task'].part }, 'actions.read-task.part: Say under which heading of "parts" it stands.'],
  ['a heading that is not there', (a) => { a.actions['read-task'].part = 'tasks' }, 'actions.read-task.part: "parts" of the system has no "tasks".'],
  ['a start under a heading that is not there', (a) => { inParts(a); a.starts['task-finished'].part = 'nothing' }, 'starts.task-finished.part: "parts" of the system has no "nothing".'],
  ['a heading over nothing', (a) => { inParts(a); a.actions['find-projects'].part = 'tasks' }, 'parts.projects: No action stands under it.'],
  ['one heading over everything', (a) => { inParts(a); a.actions['find-projects'].part = 'tasks'; delete a.parts.projects }, 'One heading over everything says nothing.'],
  ['a day that is none', (a) => { a.actions['read-task'].added = 'yesterday' }, 'actions.read-task.added'],
  ['a SOAP message of a system that says nothing about them', (a) => { a.actions['make-task'].request = { method: 'POST', path: '/x', as: 'soap', body: { make: {} } } }, 'A request is a SOAP message. Say in "soap" of the system how its messages look.'],
  ['a SOAP message with two calls', (a) => { withSoap(a).body = { make: {}, take: {} } }, 'actions.make-task.request.body: A SOAP message is a "POST" and names one call'],
  ['a SOAP message with GET', (a) => { withSoap(a).method = 'GET' }, 'actions.make-task.request.body: A SOAP message is a "POST"'],
  ['a change with GET', (a) => { a.actions['make-task'].request = { method: 'GET', path: '/x' }; a.actions['make-task'].repeat = 'never' }, 'A "GET" changes nothing.'],
  ['a change that nobody can see, and that is found again', (a) => { Object.assign(a.actions['make-task'], { repeat: 'look', unseen: true }) }, 'What is found again leaves something to see.'],
  ['a change that nobody can see without a field that is not there', (a) => { a.actions['make-task'].unseen = { without: ['page'] } }, 'actions.make-task.unseen.without: The input has no field "page".'],
  ['a read that nobody can see', (a) => { a.actions['read-task'].unseen = true }, 'there is nothing to see'],
  ['a read with DELETE', (a) => { a.actions['read-task'].request.method = 'DELETE' }, 'A "DELETE" may change something.'],
  ['a key that is not sent', (a) => { a.actions['finish-task'].request.body.commands[0].uuid = 'fixed' }, 'The request sends no key.'],
  ['a key that is sent and not said', (a) => { a.actions['finish-task'].repeat = 'never' }, 'The request sends a key, so write "repeat: key".'],
  ['a look without a mark', (a) => { a.actions['finish-task'].repeat = 'look'; a.actions['finish-task'].request.body = { id: 'fixed' } }, 'Nothing marks what is made.'],
  ['a look for something with a key', (a) => { a.actions['finish-task'].repeat = 'look'; a.actions['finish-task'].request.body = { a: '${run.attempt}', b: '${run.key}' } }, 'The request sends a key, so write "repeat: key".'],
  ['two ways to look', (a) => { withLook(a); a.actions['finish-task'].look.code = 'said' }, 'It has either a request or a function in "code".'],
  ['a mark in one entry', (a) => { withLook(a); a.actions['finish-task'].look.mark = 'note'; a.actions['finish-task'].look.answer = { value: 'task' } }, 'Only the entries of a list have a mark.'],
  ['something made that nobody makes', (a) => { a.actions['read-task'].request.query = { q: '${made.question}' } }, 'Nothing here has the name "made.question".'],
  ['a function whose work nobody takes', (a) => { a.actions['read-task'].prepare = 'question' }, 'Nothing in the request takes what it makes.'],
  ['two functions', (a) => { delete a.actions['read-task'].request; Object.assign(a.actions['read-task'], { code: 'read', prepare: 'question' }) }, 'It makes values for a request.'],
  ['something made in a header', (a) => { a.actions['read-task'].prepare = 'question'; a.actions['read-task'].request.headers = { 'X-Task': '${made.question}' } }, 'cannot stand in a header'],
  ['a header of every request that signs in', (a) => { a.headers = { Authorization: 'Bearer x' } }, 'headers.Authorization'],
  ['a header of every request with two lines', (a) => { a.headers = { 'Example-Version': '2\nX: 1' } }, 'headers.Example-Version'],
  ['own fields that nobody can name', (a) => { withOwnFields(a); delete a.fields_of }, 'Nobody can say which fields there are.'],
  ['own fields of a kind that is not there', (a) => { withOwnFields(a); a.actions['read-task'].own_fields.of = { kind: 'boat' } }, '"fields_of" has no kind "boat".'],
  ['own fields of a kind that nobody has to name', (a) => { withOwnFields(a); a.actions['read-task'].own_fields.of = { field: 'kind' } }, 'The input needs a text "kind" that has to be there'],
  ['own fields in a field that has fields of ours', (a) => { withOwnFields(a); a.actions['read-task'].output.properties.own.properties = { a: { type: 'string', title: 'A' } } }, '"own" has to be a field of the output'],
  ['own fields that neither go in nor come out', (a) => { withOwnFields(a); delete a.actions['read-task'].own_fields.output }, 'Say which field takes them ("input") or gives them ("output").'],
  ['refusals without a code', (a) => { a.refusals = { code: 'code', codes: {} } }, 'refusals.codes'],
  ['a refusal that means something of its own', (a) => { a.refusals = { code: 'code', codes: { X: 'tea_time' } } }, 'refusals.codes.X'],
  ['a status that is no refusal', (a) => { a.refusals = { code: 'code', codes: { X: 'not_found' }, statuses: { '200': 'not_found' } } }, 'refusals.statuses'],
  ['fields that need a right nobody explains', (a) => { withOwnFields(a); a.fields_of.right = 'fields' }, '"rights" does not say what "fields" is.'],
  ['a choice for a field that is not there', (a) => { withChoices(a); a.actions['read-task'].choices.other = 'project' }, '"other" has to be a field of the input, with a text or a list of texts.'],
  ['a choice for a number', (a) => { withChoices(a); a.actions['read-task'].choices.most = 'project' }, '"most" has to be a field of the input, with a text or a list of texts.'],
  ['a choice that the system does not have', (a) => { withChoices(a); a.actions['read-task'].choices.project = 'board' }, '"choices" of the system has no "board".'],
  ['a choice of a start that the system does not have', (a) => { withChoices(a); a.starts['task-finished'].choices = { project: 'board' } }, '"choices" of the system has no "board".'],
  ['a choice that no field takes', (a) => { withChoices(a); delete a.actions['read-task'].choices.sections }, 'No action and no start has a field for it.'],
  ['a choice within something that is not there', (a) => { withChoices(a); a.choices.section.within = { board: 'needed' } }, 'There is no other choice "board".'],
  ['a choice within itself', (a) => { withChoices(a); a.choices.section.within = { section: 'optional' } }, 'There is no other choice "section".'],
  ['two choices within each other', (a) => { withChoices(a); a.choices.project.within = { section: 'optional' } }, 'is within'],
  ['a choice that needs a right nobody explains', (a) => { withChoices(a); a.choices.project.right = 'projects' }, '"rights" does not say what "projects" is.'],
  ['a meaning that nobody knows', (a) => { a.refusals = { code: 'error', codes: { X: 'too_late' } } }, 'refusals.codes.X'],
  ['a mark without a look', (a) => { a.actions['finish-task'].repeat = 'look'; a.actions['finish-task'].request.body = { mark: '${run.attempt}' } }, 'Beside "repeat: look" stands "look"'],
  ['a field that the input does not have', (a) => { a.actions['finish-task'].request.body.commands[0].args.id = '${input.taks}' }, 'Nothing here has the name "input.taks".'],
  ['a name in a path that is not there', (a) => { a.actions['read-task'].request.path = '/tasks/{id}' }, 'Nothing here has the name "input.id".'],
  ['a run value that does not exist', (a) => { a.actions['read-task'].request.query = { a: '${run.now}' } }, 'Nothing here has the name "run.now".'],
  ['something of an input in a header', (a) => { a.actions['read-task'].request.headers = { 'X-Task': '${input.task}' } }, 'cannot stand in a header'],
  ['the header of the sign-in', (a) => { a.actions['read-task'].request.headers = { Authorization: 'Bearer x' } }, 'is set by the connection'],
  ['a body for GET', (a) => { a.actions['read-task'].request.body = {} }, 'A "GET" sends no body.'],
  ['a file as a number of ours', (a) => { fileIn(a).request.body = { paper: '${input.paper}' } }, '"paper" is a file, and the system would get our number of it.'],
  ['a file in a path', (a) => { Object.assign(fileIn(a).request, { path: '/x/{paper}', as: 'file', body: '${input.paper}' }) }, '"paper" is a file, and the system would get our number of it.'],
  ['a file behind "?"', (a) => { fileIn(a).request.query = { paper: '${input.paper}' } }, '"paper" is a file, and the system would get our number of it.'],
  ['a text as a file', (a) => { Object.assign(fileIn(a).request, { as: 'file', body: '${input.task}' }) }, '"task" is no file. Its field needs "format: file".'],
  ['a body that is a file and more', (a) => { Object.assign(fileIn(a).request, { as: 'file', body: 'It is ${input.paper}' }) }, 'Name the field that is sent: "${input.file}".'],
  ['a form with files that is a text', (a) => { Object.assign(fileIn(a).request, { as: 'multipart', body: '${input.paper}' }) }, 'A form has fields: write an object.'],
  ['refusals without a code', (a) => { a.refusals = { code: 'code', codes: {} } }, 'Name at least one code.'],
  ['a question of a start that sends a file', (a) => { Object.assign(a.starts['task-finished'].ask.request, { method: 'POST', as: 'file', body: '${input.paper}' }) }, 'A question sends no file.'],
  ['a form that is a list', (a) => { a.actions['finish-task'].request.body = ['${run.uuid}'] }, 'A form has fields: write an object.'],
  ['a way to a field that the output does not have', (a) => { a.actions['read-task'].answer.fields = { name: 'content' } }, 'The output has no field "name".'],
  ['pages for one entry', (a) => { a.actions['read-task'].answer = { next: { cursor: 'next', as: 'cursor' } } }, 'belong to an output that is a list'],
  ['a change that gives a list', (a) => { a.actions['finish-task'].output = { type: 'array', items: { type: 'string' } } }, 'gives one entry, not a list'],
  ['a field without a title for people', (a) => { delete a.actions['find-tasks'].output.items.properties.link.title }, 'Say in "title" what "link" is called.'],
  ['a field of a start without a title', (a) => { delete a.starts['task-finished'].output.properties.finishedAt.title }, 'Say in "title" what "finishedAt" is called.'],
  ['two words for one sign', (a) => { a.actions['find-tasks'].codes.priority.high = 4 }, 'Two words mean the same sign'],
  ['a code for a field that is not there', (a) => { a.actions['finish-task'].codes = { size: { big: 1 } } }, 'Neither the input nor the output has a field "size".'],
  ['a bound for a field that is not there', (a) => { a.actions['make-task'].bounds = { channel: { of: 'values' } } }, 'The input has no field "channel".'],
  ['a folder that lies in another one, which it does by itself', (a) => { a.actions['make-task'].bounds = { project: { of: 'paths', within: 'above' } } }, 'Only values of a list can lie in one another.'],
  ['a setting that nobody fills in', (a) => { a.addresses.api = 'https://${settings.site}.example.com' }, '"settings" has no field "site".'],
  ['another address that is not there', (a) => { a.actions['read-task'].request.at = 'files' }, '"addresses" has no "files".'],
  ['a start that asks for everything', (a) => { a.starts['task-finished'].ask.request.query = {} }, 'Ask only for what is new'],
  ['a start whose time is no time', (a) => { a.starts['task-finished'].ask.time = 'title' }, '"title" has to be a text with "format: date-time".'],
  ['a start whose time can be missing', (a) => { a.starts['task-finished'].output.required = ['task', 'title'] }, '"finishedAt" says what is new, so it has to be there each time.'],
  ['a start with one name for everything', (a) => { a.starts['task-finished'].ask.id = 'task' }, 'Without a field, all entries would be the same one.'],
  ['a start with the id of an action', (a) => { a.starts['read-task'] = a.starts['task-finished'] }, 'An action has this id already.'],
  ['a start that asks again after an event that holds the entry itself', (a) => { a.starts['task-finished'].ask.behind = '1m' }, 'asks again after it'],
  ['an event that only tells and holds something', (a) => { a.starts['task-finished'].event.tells_only = true }, 'holds no entry'],
  ['an event that shows nothing of its sender', (a) => { delete a.starts['task-finished'].event.signature }, 'Say how an event shows who sent it'],
  ['an event whose time in the body nobody signed', (a) => { Object.assign(a.starts['task-finished'].event.signature, { of: '{time}', time: { at: 'sent' } }) }, 'counts only when the body is signed'],
  ['an event whose time beside the signature nobody signed', (a) => { Object.assign(a.starts['task-finished'].event.signature, { part: 'v1', of: '{body}', time: { part: 't' } }) }, 'A time counts only when it is signed'],
  ['an event with something beside the signature, and nobody knows which is the signature', (a) => { Object.assign(a.starts['task-finished'].event.signature, { of: '{part:t}.{body}', time: { part: 't' } }) }, 'Say under which name the signature is.'],
  ['an event that shows it in two ways', (a) => { withToken(a).signature = structuredClone(good.starts!['task-finished']!.event!.signature) }, 'Say how an event shows who sent it'],
  ['an event that brings the secret and a signature', (a) => { withSecretInside(a).signature = structuredClone(good.starts!['task-finished']!.event!.signature) }, 'One of the three.'],
  ['an entry that nobody has signed', (a) => { delete withSecretInside(a).tells_only }, 'Write "tells_only: true".'],
  ['an address that nobody writes down', (a) => { delete a.starts['task-finished'].event.page }, 'starts.task-finished.event.page: Somebody writes our address down on a page of the system'],
  ['an address that the function tells and somebody writes down', (a) => { withSecretInside(a).page = 'https://todoist.com/x' }, 'one of the two'],
  ['a function that tells the system no secret', (a) => { const event = withToken(a); delete event.page; event.renew = { every: '1d', code: 'tell-of-tasks' } }, 'starts.task-finished.event.renew.code: The function tells the system a secret'],
  ['events that are asked for in two ways', (a) => { withSecretInside(a).renew.request = { method: 'POST', path: '/watch' } }, 'It is asked with a "request" or with a function in "code": one of the two.'],
  ['events that are asked for in no way', (a) => { withToken(a).renew = { every: '1d' } }, 'one of the two'],
  ['a question that is no name', (a) => { withSecretInside(a).question = 'a b' }, 'starts.task-finished.event.question'],
  ['an event about the telling that could hold an entry', (a) => { a.starts['task-finished'].event.renew = { every: '1d', request: { method: 'POST', path: '/watch' }, when: 'lifecycle' } }, 'Such an event holds no entry'],
  ['a sender that nobody writes down', (a) => { withToken(a); delete a.settings.sender }, 'starts.task-finished.event.token.email: "settings" has no field "sender".'],
  ['an event by the name of nothing', (a) => { delete withToken(a).account }, 'Say in "account" where the event names it.'],
  ['a service account that nobody knows by its id', (a) => { withServiceAccount(a); delete a.starts['task-finished'].event.account_by }, 'write "account_by: name"'],
  ['a setting that can be missing in a request', (a) => { withToken(a); a.actions['read-task'].request.query = { x: '${settings.topic}' } }, 'The setting "topic" can be missing, so it can stand nowhere but in "event" of a start, in "own_tokens" and the address of such an interface, in an address that "signs" names, or beside a key or a program when there is another way to sign in.'],
  ['a setting that can be missing in an address', (a) => { withToken(a); a.addresses.api = 'https://${settings.topic}.todoist.com' }, 'The setting "topic" can be missing'],
  ['a setting that can be missing in a page for people', (a) => { withToken(a).page = 'https://${settings.topic}.todoist.com' }, 'The setting "topic" can be missing'],
  ['events that are asked for at an address that is not there', (a) => { withToken(a).renew.request.at = 'files' }, 'starts.task-finished.event.renew.request.at: "addresses" has no "files".'],
  ['events that are asked for with something that is not there', (a) => { withToken(a).renew.request.body = { of: '${input.nothing}', at: '${run.since}' } }, 'Nothing here has the name "input.nothing".'],
  ['a start without a function that keeps something', (a) => { a.starts['task-finished'].ask.remembers = true }, 'Only a function in "code" can keep something from look to look.'],
  ['a start with a request and a function', (a) => { a.starts['task-finished'].ask.code = 'since' }, 'one of the two'],
  ['a start that asks for nothing', (a) => { delete a.starts['task-finished'].ask.request }, 'one of the two'],
  ['a start with two functions', (a) => { const { ask } = a.starts['task-finished']; delete ask.request; Object.assign(ask, { code: 'since', prepare: 'since' }) }, 'The function in "code" makes its requests itself.'],
  ['a start that does not say where its entries are', (a) => { delete a.starts['task-finished'].ask.answer }, 'Say where the entries stand in the answer.'],
  ['the secret of a program where nobody has one', (a) => { delete a.sign_in.consent }, 'so there is no such secret. Write "own".'],
  ['any host for calls', (a) => { a.addresses.api = 'https://*.todoist.com' }, 'Only an address among "stores" can begin with "*."'],
  ['any host for files that are no store', (a) => { a.addresses.files = 'https://*.files.example.com' }, 'Only an address among "stores" can begin with "*."'],
  ['a store at any host at all', (a) => { a.addresses.files = 'https://*.com'; a.stores = ['files'] }, 'Only an address among "stores" can begin with "*."'],
  ['a store at a host with a star inside', (a) => { a.addresses.files = 'https://files.*.example.com'; a.stores = ['files'] }, 'Only an address among "stores" can begin with "*."'],
  ['a start at an address that is not there', (a) => { a.starts['task-finished'].ask.request.at = 'files' }, '"addresses" has no "files".'],
  ['an older start with the same number', (a) => { a.older_starts = { 'task-finished': [a.starts['task-finished']] } }, 'Two of its versions have the same number.'],
  ['a place that the function of a start makes, where there is no function', (a) => { a.starts['task-finished'].output.properties.name = { type: 'string', title: 'Name' }; a.starts['task-finished'].ask.answer.fields = { name: '${made.name}' } }, 'Only a start that asks can name ${made.…}'],
  ['another value for a header that is not there', (a) => { a.actions['read-task'].request.headers_else = { 'If-Match': '*' } }, '"headers" has no "If-Match".'],
  ['another value for a header that is not fixed', (a) => { Object.assign(a.actions['finish-task'].request, { headers: { 'If-Match': '${run.version}' }, headers_else: { 'If-Match': '${input.task}' } }) }, 'Write a fixed value.'],
  ['a start without a time', (a) => { a.starts['task-finished'].ask.time = 'when' }, 'The output has no field "when".'],
  ['an action that does not say in whose name', (a) => { delete withServiceAccount(a).actions['read-task'].input.properties.person }, 'actions.read-task.input.person: Somebody can sign in with a service account'],
  ['a start that does not say in whose name', (a) => { delete withServiceAccount(a).starts['task-finished'].input.properties.person }, 'starts.task-finished.input.person: Somebody can sign in with a service account'],
  ['an older action that does not say in whose name', (a) => { withServiceAccount(a); a.older = { 'read-task': [structuredClone(good.actions['read-task'])] }; a.actions['read-task'].version = '2' }, 'older.read-task.0.input.person: Somebody can sign in with a service account'],
  ['a name that is any text', (a) => { delete withServiceAccount(a).actions['read-task'].input.properties.person.format }, 'a text with "format: email"'],
  ['a name that has to be there', (a) => { withServiceAccount(a).actions['read-task'].input.required.push('person') }, 'that can be left out'],
  ['a service account whose key goes out without encryption', (a) => { withServiceAccount(a).sign_in.service_account.token_url = 'http://oauth2.todoist.com/token' }, 'Write a full address that begins with "https:".'],
  ['a mailbox without a right for it', (a) => { delete withMailboxes(a).actions['read-task'].right_with }, 'Say which right it needs when "mailbox" names a mailbox'],
  ['a mailbox that has to be named', (a) => { withMailboxes(a).actions['read-task'].input.required.push('mailbox') }, 'that can be left out'],
  ['a mailbox that is any text', (a) => { delete withMailboxes(a).actions['read-task'].input.properties.mailbox.format }, 'a text with "format: email"'],
  ['mailboxes that no action works in', (a) => { withMailboxes(a).acts_for.field = 'box' }, 'No action has a field "box".'],
  ['a look into a mailbox that changes something', (a) => { withMailboxes(a).acts_for.looks[0].request.method = 'POST' }, 'A look changes nothing, and a "POST" may.'],
  ['a look with a right that is not there', (a) => { withMailboxes(a).acts_for.looks[0].right = 'nothing' }, 'acts_for.looks.0'],
  ['a look that names another field', (a) => { withMailboxes(a).acts_for.looks[0].request.path = '/users/{person}' }, 'acts_for.looks.0.request'],
  ['mailboxes beside a service account', (a) => { withServiceAccount(withMailboxes(a)) }, 'A service account has a list of its own.'],
  ['a right for a field that is not there', (a) => { a.actions['read-task'].right_with = { place: 'data:read' } }, 'The input has no field "place".'],
  ['a right for a field that nobody describes', (a) => { withMailboxes(a).actions['read-task'].right_with.mailbox = 'nothing' }, 'actions.read-task.right_with.mailbox'],
  ['a right that is good to have and that nobody describes', (a) => { Object.assign(a.actions['read-task'], { right_too: 'nothing' }) }, '"rights" does not say what "nothing" is.'],
  ['a right that is good to have for a request, which cannot do without', (a) => { Object.assign(a.actions['read-task'], { right_too: 'data:delete' }) }, 'Only a function can do without it.'],
  ['a name for a program where none signs in', (a) => { a.rights['data:read'].of_program = 'x' }, 'No program signs in here'],
  ['a program that is itself where none signs in', (a) => { a.account.of_program = 'itself' }, 'No program signs in here.'],
  ['a certificate for an account that nobody describes', (a) => { withCertificate(a, 'grant') }, 'so say with "account" what it is called'],
  ['a certificate of a program that works as itself, with an account', (a) => { withCertificate(a, 'client').account = { title: { en: 'Account', de: 'Konto' }, example: 'mia' } }, 'A "client" has none.'],
  ['a scope in a token that nobody names', (a) => { withCertificate(a, 'client').scope_in = 'token' }, 'Say with "scope" what the token has to say.'],
  ['a setting that is not there in what is asked beside the account', (a) => { a.account.also = { method: 'GET', path: '/tasks', query: { site: '${settings.site}' } } }, 'account.also: "settings" has no field "site".'],
  ['a certificate with an address without encryption', (a) => { withCertificate(a, 'client').token_url = 'http://todoist.com/token' }, 'Write a full address that begins with "https:".'],
  ['a certificate for the site of nobody', (a) => { withCertificate(a, 'client').audience = 'https://${settings.site}.todoist.com' }, '"settings" has no field "site".'],
  ['a secret of a program that has a certificate in place of one', (a) => { delete a.sign_in.consent; withCertificate(a, 'client') }, 'so there is no such secret. Write "own".'],
  ['an installed app without the place of its access', (a) => { delete withInstalled(a).answer }, 'where a "bearer" finds its token'],
  ['an installed app whose address has no account', (a) => { withInstalled(a).token_url = 'https://todoist.com/tokens' }, 'has the account in it'],
  ['an installed app without an account', (a) => { delete withInstalled(a).account }, 'so say with "account" what it is called'],
  ['an installed app that says where its key is made', (a) => { withInstalled(a).makes_key = 'Generate' }, 'The system of a "bearer" makes the key anyway'],
  ['a key that the system makes, with a certificate in the token', (a) => { Object.assign(withCertificate(a, 'client'), { makes_key: 'Generate RSA', certificate_as: 'x5c' }) }, 'has no certificate that a token could name'],
  ['a program that works as itself, and a user who agrees', (a) => { withCertificate(a, 'client').agree = 'https://todoist.com/agree?client={client}' }, 'Only the account of a "grant" agrees'],
  ['a page to agree on that does not say to which program', (a) => { forAccount(a).agree = 'https://todoist.com/agree' }, 'write {client} where its id stands'],
  ['a page to agree on for the site of nobody', (a) => { forAccount(a).agree = 'https://${settings.site}.todoist.com/agree?client={client}' }, '"settings" has no field "site".'],
  ['a page to agree on without encryption', (a) => { forAccount(a).agree = 'http://todoist.com/agree?client={client}' }, 'Write a full address that begins with "https:".'],
  ['an installed app that asks for a scope', (a) => { withInstalled(a).scope = 'all' }, 'A "bearer" says only who the app is'],
  ['a pattern of an account that is none', (a) => { withInstalled(a).account.pattern = '([' }, 'This is no pattern.'],
  ['an account in the address of another way', (a) => { withCertificate(a, 'client').token_url = 'https://todoist.com/${account}/tokens' }, 'No other one has.'],
  ['a limit whose end stands in two places', (a) => { a.refusals = { code: ['code'], codes: { X: 'day_used_up' }, resets: [{ header: 'x-reset', at: ['retry_after'], in: 'seconds' }] } }, 'in a "header", or in the answer with "at"'],
  ['a limit whose end stands nowhere', (a) => { a.refusals = { code: ['code'], codes: { X: 'day_used_up' }, resets: [{ in: 'seconds' }] } }, 'in a "header", or in the answer with "at"'],
  ['a limit whose end stands in no unit', (a) => { a.refusals = { code: ['code'], codes: { X: 'day_used_up' }, resets: [{ header: 'x-reset' }] } }, 'refusals.resets.0.in'],
  ['a version that is a number', (a) => { a.actions['read-task'].version = 1 }, 'actions.read-task.version'],
  ['the same version twice', (a) => { a.older = { 'read-task': [a.actions['read-task']] } }, 'Two of its versions have the same number.'],
  ['a field that nobody knows', (a) => { a.actions['read-task'].retries = 3 }, 'Unrecognized key'],
  ['a server of a company that everybody would have to have', (a) => { withOwnServer(a); delete a.settings.host.optional }, 'without it, the system of the vendor is meant'],
  ['a server of a company whose name nobody can enter', (a) => { withOwnServer(a).setting = 'server' }, '"settings" needs a field "server"'],
  ['a server of a company without its main address', (a) => { delete withOwnServer(a).addresses.api }, 'One address has the name "api".'],
  ['a server of a company from which some calls would go to the vendor', (a) => { a.addresses.sync = 'https://sync.todoist.com'; delete withOwnServer(a).addresses.sync }, 'Say where "sync" is there. Otherwise a call would go to the vendor.'],
  ['a server of a company at an address of the vendor', (a) => { withOwnServer(a).addresses.api = 'https://api.todoist.com/api/v1' }, 'No setting stands in it'],
  ['a server of a company at the address of nobody', (a) => { withOwnServer(a).addresses.api = 'https://${settings.site}/api' }, '"settings" has no field "site".'],
  ['a server of a company without encryption', (a) => { withOwnServer(a).addresses.api = 'http://${settings.host}/api' }, 'Write a full address that begins with "https:".'],
  ['our sign-in at any host of a company', (a) => { withOwnServer(a).addresses.api = 'https://*.${settings.host}' }, 'Only an address among "stores" can begin with "*."'],
  ['any host of a company that is no store', (a) => { withOwnServer(a).stores = [] }, 'own_server.stores'],
  ['a store of a company at any host in the world', (a) => { withOwnServer(a).addresses.files = 'https://*.com/${settings.host}' }, 'Only an address among "stores" can begin with "*."'],
  ['the main address of a company as a store', (a) => { withOwnServer(a).stores = ['files', 'api'] }, 'The address "api" takes our sign-in, so no store is there.'],
  ['a store of a company that is nowhere', (a) => { withOwnServer(a).stores = ['files', 'media'] }, '"addresses" has no "media".'],
  ['a server of a company where nobody can sign in with a key', (a) => { delete withOwnServer(a).key }, 'Say where somebody signs in there with "key".'],
  ['a server of a company with a way to sign in that the system has not', (a) => { withOwnServer(a).certificate = { token_url: 'https://${settings.host}/token', page: 'https://${settings.host}/apps' } }, '"sign_in" has no "certificate".'],
  ['a server of a company that installs an app without saying for whom', (a) => { withInstalled(a); withOwnServer(a).certificate = { token_url: 'https://${settings.host}/token', page: 'https://${settings.host}/apps' } }, 'The address of a "bearer" has the account in it'],
  ['a server of a company that tells whose account it is at the address of nobody', (a) => { withOwnServer(a).account = { at: 'graph', method: 'GET', path: '/user' } }, '"addresses" has no "graph".'],
  ['a server of a company with a header that would take our sign-in away', (a) => { withOwnServer(a).headers = { Authorization: 'x' } }, 'own_server.headers.Authorization'],
  ['an unknown group', (a) => { a.group = 'games' }, 'group'],
]
test.each(REFUSED)('refuses %s', (_, change, words) => {
  expect(said(change)).toContain(words)
})

const withSoap = (a: Record<string, any>): Record<string, any> => {
  a.soap = { docs: 'https://developer.example.com/soap', space: 'urn:partner.example.com', session: ['SessionHeader', 'sessionId'] }
  a.actions['make-task'].repeat = 'never'
  delete a.actions['make-task'].prepare
  return (a.actions['make-task'].request = { method: 'POST', path: '/x', as: 'soap', body: { make: { title: '${input.title}' } } })
}
const inParts = (a: Record<string, any>): void => {
  a.parts = { tasks: { en: 'Tasks', de: 'Aufgaben' }, projects: { en: 'Projects', de: 'Projekte' } }
  for (const [id, action] of Object.entries<Record<string, any>>(a.actions)) action.part = id === 'find-projects' ? 'projects' : 'tasks'
}

const TAKEN: Array<[string, Change]> = [
  ['a start under a heading, and one without', (a) => { inParts(a); a.starts['task-finished'].part = 'tasks' }],
  ['a SOAP message for the one call that a system has only there', (a) => { withSoap(a) }],
  ['a service account', (a) => { withServiceAccount(a) }],
  ['mailboxes beside the own one, and rights with other names for a program', (a) => { withMailboxes(a) }],
  ['a right that depends on a field', (a) => { a.actions['read-task'].right_with = { task: ['data:read', 'data:delete'] } }],
  ['a certificate of a program that works as itself', (a) => { withCertificate(a, 'client') }],
  ['a key that the system makes, for a user who agrees', (a) => { Object.assign(forAccount(a), { makes_key: 'Generate RSA', agree: 'https://todoist.com/agree?client={client}&back={callback}' }) }],
  ['a certificate for one account', (a) => { withCertificate(a, 'grant').account = { title: { en: 'Account', de: 'Konto' }, example: 'mia' } }],
  ['a scope that stands in what is signed', (a) => { Object.assign(withCertificate(a, 'client'), { scope: 'data:read', scope_in: 'token' }) }],
  ['a question beside the one for the account', (a) => { a.account.also = { method: 'GET', path: '/tasks' } }],
  ['an app that is installed', (a) => { withInstalled(a) }],
  ['a limit whose end stands in a header, and a refusal in an answer with 200, for all actions', (a) => { a.refusals = { code: ['code'], codes: { X: 'day_used_up' }, resets: [{ header: 'x-reset', in: 'seconds', while: { header: 'x-left', is: '0' } }], says_no: { at: ['errors', 0], code: 'type', codes: { GONE: 'not_found' }, words: 'message' } } }],
  ['a read that searches with POST', (a) => { a.actions['read-task'].request = { method: 'POST', path: '/search', body: { task: '${input.task}' } } }],
  ['a store with many hosts', (a) => { a.addresses.files = 'https://*.files.example.com'; a.stores = ['files'] }],
  ['an address with a setting', (a) => { a.settings = { site: { title: { en: 'Site', de: 'Seite' }, example: 'acme' } }; a.addresses.api = 'https://${settings.site}.example.com/api' }],
  ['a function in place of a request', (a) => { delete a.actions['find-tasks'].request; delete a.actions['find-tasks'].answer.next; delete a.actions['find-tasks'].answer.size; a.actions['find-tasks'].code = 'find' }],
  ['a mark with a look', withLook],
  ['a change that asks a person first', (a) => { withAsks(a) }],
  ['a function that looks', (a) => { withLook(a); a.actions['finish-task'].look = { code: 'said', answer: { list: 'items' } }; a.actions['finish-task'].request.body = {} }],
  ['a mark among others', (a) => { withLook(a); a.actions['finish-task'].look.mark = 'labels' }],
  ['a record that gets its number from us', (a) => { withLook(a); a.actions['finish-task'].request.body = { id: '${run.uuid}' }; a.actions['finish-task'].look.request = { method: 'GET', path: '/tasks', query: { id: '${run.uuid}' } } }],
  ['fields that a company has added', withOwnFields],
  ['what a company has set up, one within another', withChoices],
  ['a function that makes a question', (a) => { a.actions['read-task'].prepare = 'question'; a.actions['read-task'].request = { method: 'POST', path: '/search', body: '${made.question}', as: 'text' } }],
  ['codes that say more than the status', (a) => { a.refusals = { code: ['*', 'code'], codes: { X: 'day_used_up' } } }],
  ['refusals told apart by their words and by their status, with the words that say more', (a) => { a.refusals = { code: [0, 'code'], codes: { X: 'day_used_up' }, unless: [{ code: 'X', says: 'at once', means: 'too_many_calls' }], statuses: { '409': 'still_running' }, details: [{ at: [0, 'errors', '*'], says: '{field}: {message}' }] } }],
  ['a version that is the time of the last change', (a) => { a.actions['read-task'].answer.version = { http_date: 'updated_at' } }],
  ['a number that is a name', (a) => { a.actions['read-task'].answer.fields.title = { as_text: 'content' } }],
  ['a header with another value when there is no version', (a) => { Object.assign(a.actions['finish-task'].request, { headers: { 'If-Match': '${run.version}' }, headers_else: { 'If-Match': '*' } }) }],
  ['what a person agrees to, in the words of the site', (a) => { a.settings = { site: { title: { en: 'Site', de: 'Seite' }, example: 'acme' } }; a.sign_in.consent.scope = 'https://${settings.site}.example.com/use offline_access' }],
  ['a value of a linked record', (a) => { a.actions['read-task'].answer.fields.title = { linked: 'content.text' } }],
  ['an older start beside the new one', (a) => { a.older_starts = { 'task-finished': [structuredClone(a.starts['task-finished'])] }; a.starts['task-finished'].version = '2' }],
  ['a start that asks again when the answers may be behind the event', (a) => { delete a.starts['task-finished'].event.value; a.starts['task-finished'].event.tells_only = true; a.starts['task-finished'].ask.behind = '1m' }],
  ['a start that only hears that something is new', (a) => { delete a.starts['task-finished'].event.value; a.starts['task-finished'].event.tells_only = true }],
  ['a start whose sender shows a token, and that is asked for again and again', (a) => { withToken(a) }],
  ['an event that brings the secret, from a system that is told the address by a function', (a) => { withSecretInside(a) }],
  ['a signature with a secret of its own, from a system that is told the address by a function', (a) => { const { event } = a.starts['task-finished']; delete event.page; event.signature.secret = 'own'; event.renew = { every: '1d', code: 'tell-of-tasks' } }],
  ['a function in place of the question of a start', (a) => { const { ask } = a.starts['task-finished']; delete ask.request; delete ask.answer; ask.code = 'since' }],
  ['an event whose time stands in the body', (a) => { a.starts['task-finished'].event.signature.time = { at: ['sent', 'at'] } }],
  ['an event whose time stands beside the signature', (a) => { Object.assign(a.starts['task-finished'].event.signature, { part: 'v1', of: '{part:t}.{body}', time: { part: 't' } }) }],
  ['a key with a setting beside it', (a) => { a.settings = { app_key: { title: { en: 'x', de: 'x' }, example: 'x' } }; a.sign_in.key.as = { header: 'Authorization', with: 'OAuth app="${settings.app_key}", token="${key}"' } }],
  ['a program that says for which company it asks, beside a key that does without', (a) => { withProgram(a, { kind: 'company', of: '${settings.company}' }); withCompany(a) }],
  ['a key that one address of the system takes behind "?" only', (a) => { a.addresses.old = 'https://old.example.com'; a.sign_in.key.as = { header: 'X-Key', in_address: { name: 'key', at: ['old'] } } }],
  ['an address that takes a signature with other words, and that not everybody fills in', signsAtHooks],
  ['nobody who signs in', asNobody],
  ['calls that count together, whoever makes them', (a) => { a.pace = { at_once: 1, together: [{ at: ['api'], every: '3s' }] } }],
  ['a key without a word in front of it', (a) => { a.sign_in.key = { ...a.sign_in.key, as: { header: 'Authorization' } } }],
  ['a key that is a part of the address, and the bot of a channel, which never gets what only a person can have', (a) => { a.sign_in.key.as = { path: '/bot' }; a.sign_in.channel = true; a.rights['data:read'].of_program = null }],
  ['headings over the actions, and the day on which one came', (a) => { inParts(a); a.actions['delete-task'].added = '2026-12-30' }],
  ['a server that a company runs itself, with a storage that not everybody has', (a) => { withOwnServer(a) }],
  ['a server of a company that says elsewhere whose account it is, and that installs an app', (a) => {
    withInstalled(a)
    Object.assign(withOwnServer(a), { certificate: { token_url: 'https://${settings.host}/installed/${account}/tokens', page: 'https://${settings.host}/apps' }, account: { at: 'files', method: 'GET', path: '/user' }, headers: { 'X-Version': '1' } })
  }],
  ['terms that let nothing stay, with an action that may be kept and one with a time of its own', (a) => { delete withTerms(a).stays; a.actions['read-task'].leaves_record = false; a.actions['find-tasks'].leaves_record = { after: '30d', stays: ['title'] } }],
  ['an older version beside the new one', (a) => { a.older = { 'read-task': [structuredClone(a.actions['read-task'])] }; a.actions['read-task'].version = '2' }],
]
test.each(TAKEN)('takes %s', (_, change) => {
  expect(said(change)).toBe('taken')
})

test('an answer leaves the record by what its action says, else by what the system says, and a change never does', () => {
  const app = structuredClone(good) as unknown as Record<string, any>
  const of = (action: string) => leavesRecord(app as AppDescription, app.actions[action])
  expect(of('read-task')).toBeNull()
  withTerms(app)
  const all = { hours: 0, stays: ['task'], docs: 'https://todoist.com/terms' }
  expect([of('read-task'), of('make-task'), of('delete-task')]).toEqual([all, null, null])
  const rules: Array<[unknown, typeof all | null]> = [[{ after: '48h' }, { ...all, hours: 48 }], [{ after: '56d', stays: [] }, { ...all, hours: 56 * 24, stays: [] }], [false, null]]
  for (const [says, comes] of rules) {
    app.actions['read-task'].leaves_record = says
    expect(of('read-task')).toEqual(comes)
  }
})

test('a person is asked for each reason once, by what the input says', () => {
  const app = structuredClone(good) as unknown as Record<string, any>
  withAsks(app)
  const action = AppDescriptionSchema.parse(app).actions['make-task']!
  const ask = (input: Record<string, unknown>) => asksFirstOf(action, { shown_to: 'me', ...input })
  expect(ask({})).toEqual([])
  expect(ask({ watchers: ['mia'], count: 10, loud: false })).toEqual([])
  expect(ask({ watchers: ['mia', 'ben'], count: 11, loud: true })).toEqual(['many', 'costs', 'public'])
  expect(ask({ shown_to: 'everybody', loud: true })).toEqual(['public'])
  for (const nothing of [undefined, null, '']) expect(ask({ shown_to: nothing })).toEqual(['rights'])
  // what nobody can count is never few
  expect(ask({ count: 'eleven' })).toEqual(['costs'])
  expect(asksFirstOf({ asks_first: [{ because: 'deletes' }] }, {})).toEqual(['deletes'])
  expect(asksFirstOf({}, {})).toEqual([])
})

test('who reads whose address stands in the fields that the description names, each once and in small letters', () => {
  const app = structuredClone(good) as unknown as Record<string, any>
  withReaders(app)
  const action = AppDescriptionSchema.parse(app).actions['make-task']!
  const all = { to: ['Mara@hill.test', 'Bo Berg <bo@harbour.test>'], cc: 'mara@hill.test', bcc: 'cleo@gmail.com' }
  expect(seeEachOther(action, all)).toEqual(['mara@hill.test', 'bo@harbour.test'])
  expect(asksFirstOf(action, all)).toEqual(['strangers'])
  for (const alone of [{ to: ['mara@hill.test'], bcc: 'cleo@gmail.com' }, { to: [] }, {}, { to: 'nobody' }]) expect(asksFirstOf(action, alone)).toEqual([])
  expect(seeEachOther({}, all)).toEqual([])
})

test('each action that sends something to several addresses says who reads whom, or asks a person anyway, in each of its versions', () => {
  // whoever is in a draft reads it only after a person has sent it, a meeting tells nobody, a contract is for all who sign it, and a task is for colleagues
  const quiet = ['google-workspace draft-mail', 'microsoft-365 draft-mail', 'microsoft-365 make-online-meeting', 'microsoft-365 make-plan-task', 'microsoft-365 change-plan-task', 'docusign send-for-signing', 'docusign send-template']
  const holds = (schema: any): boolean => schema !== undefined && (schema.format === 'email' || holds(schema.items) || Object.values(schema.properties ?? {}).some(holds))
  const open = new Set<string>()
  for (const [id, app] of Object.entries(APPS)) {
    for (const [name, action] of [...Object.entries(app.actions), ...Object.entries(app.older ?? {}).flatMap(([name, all]) => all.map((one) => [name, one] as const))]) {
      const lists = Object.entries(action.input.properties).filter(([field, schema]: [string, any]) => schema.type === 'array' && holds(schema) && !/^(bcc|remove|rooms)/.test(field)).map(([field]) => field)
      const named = (action.asks_first ?? []).flatMap(({ because, when }) => (when && 'see_each_other' in when ? when.see_each_other : because === 'strangers' ? [] : lists))
      if (action.changes && lists.some((field) => !named.includes(field))) open.add(`${id} ${name}`)
    }
  }
  expect([...open].filter((one) => !quiet.includes(one))).toEqual([])
})

test('the type of a description is the one that the programs use', () => {
  const app: AppDescription = AppDescriptionSchema.parse(good)
  expect(app).toEqual(good)
})

test('what a system lets no program do is no action of it, and has words in both languages', () => {
  const words = { en: 'Tasks are copied in the browser.', de: 'Aufgaben werden im Browser kopiert.' }
  expect(said((app) => { app.not_here = { 'copy-task': words } })).toBe('taken')
  expect(said((app) => { app.not_here = { 'make-task': words } })).toBe('not_here.make-task: There is an action "make-task".')
  expect(said((app) => { app.not_here = { 'copy-task': { en: words.en } } })).toStartWith('not_here.copy-task.de: ')
})

test('Confluence in the cloud and on own servers have the same actions and starts, or say why not', () => {
  const [cloud, own] = [readApp('confluence'), readApp('confluence-data-center')]
  expect(Object.keys({ ...own.actions, ...own.not_here }).sort()).toEqual(Object.keys(cloud.actions).sort())
  expect(Object.keys(own.starts!).sort()).toEqual(Object.keys(cloud.starts!).sort())
  expect(cloud.not_here).toBeUndefined()
  // the same form on both, so a package changes from one to the other without a word
  for (const [id, { version, changes, asks_first, undo, input }] of Object.entries(own.actions) as Array<[string, any]>) {
    const there = cloud.actions[id] as any
    expect({ id, version, changes, undo, asks: asks_first, fields: Object.keys(input.properties).sort() }).toEqual({ id, version: there.version, changes: there.changes, undo: there.undo, asks: there.asks_first, fields: Object.keys(there.input.properties).sort() })
  }
})

test('Notion, Telegram and Discord ask a person before something is gone for good or somebody gets a right, and name where they may write', () => {
  const asking = (app: string, input: Record<string, never | boolean> = {}) => Object.entries(readApp(app).actions).flatMap(([id, one]) => asksFirstOf(one, input).map((because) => `${id}: ${because}`))
  expect(asking('notion')).toEqual(['delete-column: deletes'])
  // a column that loses what it cannot hold
  expect(asking('notion', { mayLose: true })).toEqual(['change-column: deletes', 'delete-column: deletes'])
  expect(asking('telegram')).toEqual(['delete-message: deletes', 'make-invitation: rights'])
  expect(asking('discord')).toEqual(['delete-message: deletes', 'delete-channel: deletes', 'give-role: rights', 'take-role: rights'])
  // a bot that people talk with writes nowhere before an administrator has said where
  for (const [app, field] of [['telegram', 'chat'], ['discord', 'channel']] as const) {
    for (const [id, { changes, input, bounds }] of Object.entries(readApp(app).actions)) {
      if (changes && field in (input.properties ?? {})) expect({ app, id, needed: bounds?.[field]?.needed }).toEqual({ app, id, needed: true })
    }
  }
})
