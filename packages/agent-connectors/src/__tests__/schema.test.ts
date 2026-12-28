/** What a description may not say, each with the words that its author reads. */
import { expect, test } from 'bun:test'
import { readApp } from '../../scripts/read.ts'
import { type AppDescription, AppDescriptionSchema } from '../schema/index.ts'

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

const REFUSED: Array<[string, Change, string]> = [
  ['a word in one language only', (a) => { delete a.actions['make-task'].title.de }, 'actions.make-task.title.de'],
  ['an address without encryption', (a) => { a.addresses.api = 'http://api.todoist.com' }, 'Write a full address that begins with "https:".'],
  ['no address "api"', (a) => { a.addresses = { other: 'https://a.example.com' } }, 'One address has the name "api".'],
  ['no way to sign in', (a) => { a.sign_in = {} }, 'Say how somebody signs in'],
  ['a right that nobody explains', (a) => { a.actions['make-task'].right = 'task:add' }, '"rights" does not say what "task:add" is.'],
  ['a right within itself', (a) => { a.rights['data:read'].includes = ['data:read'] }, 'There is no other right "data:read".'],
  ['a change that does not say how it is undone', (a) => { delete a.actions['make-task'].undo }, 'Name the action that takes it back, or write null.'],
  ['a change that does not say what a second time does', (a) => { delete a.actions['make-task'].repeat }, 'Say what happens when it is sent twice'],
  ['a read that can be undone', (a) => { a.actions['read-task'].undo = null }, 'It changes nothing'],
  ['an undo that is not there', (a) => { a.actions['make-task'].undo = 'destroy-task' }, 'There is no other action "destroy-task" that changes something.'],
  ['an undo that changes nothing', (a) => { a.actions['make-task'].undo = 'read-task' }, 'There is no other action "read-task"'],
  ['an undo that would not know what to undo', (a) => { a.actions['make-task'].output = { type: 'object', properties: { id: { type: 'string' } } }; a.actions['make-task'].answer.fields = {} }, '"delete-task" needs "task"'],
  ['a request and a function', (a) => { a.actions['make-task'].code = 'make' }, 'It has either a request or a function in "code".'],
  ['neither of them', (a) => { delete a.actions['read-task'].request }, 'It has either a request or a function in "code".'],
  ['a change with GET', (a) => { a.actions['make-task'].request = { method: 'GET', path: '/x' }; a.actions['make-task'].repeat = 'never' }, 'A "GET" changes nothing.'],
  ['a read with DELETE', (a) => { a.actions['read-task'].request.method = 'DELETE' }, 'A "DELETE" may change something.'],
  ['a key that is not sent', (a) => { a.actions['finish-task'].request.body.commands[0].uuid = 'fixed' }, 'The request sends no key.'],
  ['a key that is sent and not said', (a) => { a.actions['finish-task'].repeat = 'never' }, 'The request sends a key, so write "repeat: key".'],
  ['a look without a mark', (a) => { a.actions['finish-task'].repeat = 'look' }, 'Nothing marks what is made.'],
  ['a mark without a look', (a) => { a.actions['finish-task'].repeat = 'look'; a.actions['finish-task'].request.body = { mark: '${run.attempt}' } }, 'Beside "repeat: look" stands "look"'],
  ['a field that the input does not have', (a) => { a.actions['finish-task'].request.body.commands[0].args.id = '${input.taks}' }, 'Nothing here has the name "input.taks".'],
  ['a name in a path that is not there', (a) => { a.actions['read-task'].request.path = '/tasks/{id}' }, 'Nothing here has the name "input.id".'],
  ['a run value that does not exist', (a) => { a.actions['read-task'].request.query = { a: '${run.now}' } }, 'Nothing here has the name "run.now".'],
  ['something of an input in a header', (a) => { a.actions['read-task'].request.headers = { 'X-Task': '${input.task}' } }, 'cannot stand in a header'],
  ['the header of the sign-in', (a) => { a.actions['read-task'].request.headers = { Authorization: 'Bearer x' } }, 'is set by the connection'],
  ['a body for GET', (a) => { a.actions['read-task'].request.body = {} }, 'A "GET" sends no body.'],
  ['a form that is a list', (a) => { a.actions['finish-task'].request.body = ['${run.uuid}'] }, 'A form has fields: write an object.'],
  ['a way to a field that the output does not have', (a) => { a.actions['read-task'].answer.fields = { name: 'content' } }, 'The output has no field "name".'],
  ['pages for one entry', (a) => { a.actions['read-task'].answer = { next: { cursor: 'next', as: 'cursor' } } }, 'belong to an output that is a list'],
  ['a change that gives a list', (a) => { a.actions['finish-task'].output = { type: 'array', items: { type: 'string' } } }, 'gives one entry, not a list'],
  ['a field without a title for people', (a) => { delete a.actions['find-tasks'].output.items.properties.link.title }, 'Say in "title" what "link" is called.'],
  ['a field of a start without a title', (a) => { delete a.starts['task-finished'].output.properties.finishedAt.title }, 'Say in "title" what "finishedAt" is called.'],
  ['two words for one sign', (a) => { a.actions['find-tasks'].codes.priority.high = 4 }, 'Two words mean the same sign'],
  ['a code for a field that is not there', (a) => { a.actions['finish-task'].codes = { size: { big: 1 } } }, 'Neither the input nor the output has a field "size".'],
  ['a bound for a field that is not there', (a) => { a.actions['make-task'].bounds = { channel: { of: 'values' } } }, 'The input has no field "channel".'],
  ['a setting that nobody fills in', (a) => { a.addresses.api = 'https://${settings.site}.example.com' }, '"settings" has no field "site".'],
  ['another address that is not there', (a) => { a.actions['read-task'].request.at = 'files' }, '"addresses" has no "files".'],
  ['a start that asks for everything', (a) => { a.starts['task-finished'].ask.request.query = {} }, 'Ask only for what is new'],
  ['a start whose time is no time', (a) => { a.starts['task-finished'].ask.time = 'title' }, '"title" has to be a text with "format: date-time".'],
  ['a start whose time can be missing', (a) => { a.starts['task-finished'].output.required = ['task', 'title'] }, '"finishedAt" says what is new, so it has to be there each time.'],
  ['a start with one name for everything', (a) => { a.starts['task-finished'].ask.id = 'task' }, 'Without a field, all entries would be the same one.'],
  ['a start with the id of an action', (a) => { a.starts['read-task'] = a.starts['task-finished'] }, 'An action has this id already.'],
  ['an event that only tells and holds something', (a) => { a.starts['task-finished'].event.tells_only = true }, 'holds no entry'],
  ['the secret of a program where nobody has one', (a) => { delete a.sign_in.consent }, 'so there is no such secret. Write "own".'],
  ['a start at an address that is not there', (a) => { a.starts['task-finished'].ask.request.at = 'files' }, '"addresses" has no "files".'],
  ['an older start with the same number', (a) => { a.older_starts = { 'task-finished': [a.starts['task-finished']] } }, 'Two of its versions have the same number.'],
  ['a start without a time', (a) => { a.starts['task-finished'].ask.time = 'when' }, 'The output has no field "when".'],
  ['a version that is a number', (a) => { a.actions['read-task'].version = 1 }, 'actions.read-task.version'],
  ['the same version twice', (a) => { a.older = { 'read-task': [a.actions['read-task']] } }, 'Two of its versions have the same number.'],
  ['a field that nobody knows', (a) => { a.actions['read-task'].retries = 3 }, 'Unrecognized key'],
  ['an unknown group', (a) => { a.group = 'games' }, 'group'],
]
test.each(REFUSED)('refuses %s', (_, change, words) => {
  expect(said(change)).toContain(words)
})

const TAKEN: Array<[string, Change]> = [
  ['a read that searches with POST', (a) => { a.actions['read-task'].request = { method: 'POST', path: '/search', body: { task: '${input.task}' } } }],
  ['an address with a setting', (a) => { a.settings = { site: { title: { en: 'Site', de: 'Seite' }, example: 'acme' } }; a.addresses.api = 'https://${settings.site}.example.com/api' }],
  ['a function in place of a request', (a) => { delete a.actions['find-tasks'].request; a.actions['find-tasks'].code = 'find' }],
  ['a mark with a look', (a) => { Object.assign(a.actions['finish-task'], { repeat: 'look', look: { request: { method: 'GET', path: '/tasks', query: { mark: '${run.attempt}' } }, answer: { list: 'results' } } }); a.actions['finish-task'].request.body = { mark: '${run.attempt}' } }],
  ['an older start beside the new one', (a) => { a.older_starts = { 'task-finished': [structuredClone(a.starts['task-finished'])] }; a.starts['task-finished'].version = '2' }],
  ['a start that only hears that something is new', (a) => { delete a.starts['task-finished'].event.value; a.starts['task-finished'].event.tells_only = true }],
  ['an older version beside the new one', (a) => { a.older = { 'read-task': [structuredClone(a.actions['read-task'])] }; a.actions['read-task'].version = '2' }],
]
test.each(TAKEN)('takes %s', (_, change) => {
  expect(said(change)).toBe('taken')
})

test('the type of a description is the one that the programs use', () => {
  const app: AppDescription = AppDescriptionSchema.parse(good)
  expect(app).toEqual(good)
})
