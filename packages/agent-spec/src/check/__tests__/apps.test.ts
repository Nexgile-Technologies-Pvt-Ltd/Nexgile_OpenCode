/** What a package says about ready connections, held against a catalogue: `EXAMPLE_APPS`, with a few actions of Todoist. */
import { describe, expect, test } from 'bun:test'
import { type AppCatalogue, appOf, inputFrom, startOf, valuesFor } from '../../apps/index.ts'
import { type ObjectData, PACKAGE_LIMITS } from '../../schema/index.ts'
import { EXAMPLE_APPS, filesWith, swap, write, type Change } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { changed, codes, found, good, short } from './helpers.ts'

const CONNECTIONS = 'connections.yaml'
const OPEN = 'ontology/reads/open-tasks.yaml'
const ONE = 'ontology/reads/one-task.yaml'
const ADD = 'ontology/actions/add-task.yaml'
const REMOVE = 'ontology/actions/remove-task.yaml'
const TICK = 'ontology/actions/tick-off.yaml'
const said = (...changes: [Change, ...Change[]]) => found('tasks', ...changes).map((finding) => `${finding.severity} ${short(finding)}: ${finding.message} ${finding.fix}`)

test('a package with a ready connection is right, and refused where nobody hands in a catalogue', () => {
  expect(checkPackage(good('tasks'), { apps: EXAMPLE_APPS })).toEqual({ ok: true, findings: [], rest: 0, errors: 0, warnings: 0 })
  const { ok, findings } = checkPackage(good('tasks'))
  expect(ok).toBeFalse()
  expect(findings.map(short)).toEqual([`UNKNOWN_NAME ${CONNECTIONS} connections.to-do.app`])
  // what the Runtime asks for before it takes a release
  expect(checkPackage(good('tasks'), { only: 'error' }).ok).toBeFalse()
})

test('the packages without one do not need it', () => {
  for (const name of ['smallest', 'refund', 'complaints', 'credit', 'helpdesk'] as const) expect(checkPackage(good(name))).toEqual(checkPackage(good(name), { apps: EXAMPLE_APPS }))
})

describe('the connection', () => {
  const line = 'app: todoist'
  test('names a system of the catalogue', () => {
    expect(said(swap(CONNECTIONS, line, 'app: todist'))).toEqual([`error UNKNOWN_NAME ${CONNECTIONS} connections.to-do.app: The catalogue here has no system "todist". Did you mean "todoist"? Write "todoist" in line 4 of ${CONNECTIONS}.`])
    expect(codes('tasks', swap(CONNECTIONS, line, 'app: constructor'))).toEqual([`wrong_value ${CONNECTIONS} connections.to-do.app`])
  })
  test('says which one it is, and only a ready one does', () => {
    expect(codes('tasks', swap(CONNECTIONS, `    ${line}\n`, ''))).toEqual([`wrong_value ${CONNECTIONS} connections.to-do.app`])
    expect(said(swap(CONNECTIONS, 'kind: app', 'kind: http'))[0]).toContain('Only a connection of the kind "app" names a system of the catalogue.')
  })
  test('works with the rights of a person only where a person can connect it', () => {
    const change: Change = swap(CONNECTIONS, 'access: itself', 'access: person')
    const only = { todoist: { ...EXAMPLE_APPS.todoist!, access: ['itself' as const] } }
    const { findings } = checkPackage(filesWith(good('tasks'), { code: 'a', name: 'test' }, [change]), { apps: only })
    expect(findings.filter(({ code, file }) => code === 'wrong_value' && file === CONNECTIONS).map(short)).toEqual([`wrong_value ${CONNECTIONS} connections.to-do.access`])
    expect(codes('tasks', change)).not.toContain(`wrong_value ${CONNECTIONS} connections.to-do.access`)
  })
})

describe('the call', () => {
  test('names an action and a version that there are', () => {
    expect(said(swap(ADD, 'action: make-task', 'action: make-taks'))).toEqual([`error UNKNOWN_NAME ${ADD} call.action: Todoist has no action "make-taks" in the catalogue here. Did you mean "make-task"? Write "make-task" in line 5 of ${ADD}.`])
    // a guess that is far away is no help: the names that fit are
    expect(said(swap(ONE, 'action: read-task', 'action: send-mail'))[0]).toContain('There are "find-tasks" and "read-task".')
    expect(said(swap(ADD, 'version: "1"', 'version: "2"'))[0]).toStartWith(`error UNKNOWN_NAME ${ADD} call.version: The catalogue here has no version "2" of "make-task" in Todoist. There is "1".`)
    expect(codes('tasks', swap(ADD, 'version: "1"', 'version: 1'))).toEqual([`wrong_type ${ADD} call.version`])
    expect(codes('tasks', swap(ADD, 'action: make-task', 'action: constructor'))).toEqual([`wrong_value ${ADD} call.action`])
  })
  test('says why, when a sister system can do it and this one lets no program do it', () => {
    const apps = { todoist: { ...EXAMPLE_APPS.todoist!, notHere: { 'copy-task': 'Tasks are copied in the browser.' } } }
    const { findings } = checkPackage(filesWith(good('tasks'), { code: 'a', name: 'test' }, [swap(ADD, 'action: make-task', 'action: copy-task')]), { apps })
    expect(findings.map((finding) => `${short(finding)}: ${finding.message} ${finding.fix}`)).toEqual([
      `UNKNOWN_NAME ${ADD} call.action: Todoist does not offer "copy-task" to a program. Tasks are copied in the browser. Take it out, or name something else that Todoist can do in line 5 of ${ADD}.`,
    ])
  })
  test('has the form of its connection', () => {
    expect(said(swap(ONE, 'call: { action: read-task, version: "1" }', 'call: { method: GET, path: "/tasks/{task}" }'))[0]).toContain('The connection "to-do" is of the kind "app", and this call is written for "http". Write "action" and "version" into "call"')
    expect(codes('tasks', swap(ONE, 'version: "1" }', 'version: "1", method: GET }'))).toEqual([`unknown_field ${ONE} call.method`])
  })
  test('a read never calls something that changes data, whatever else is wrong with it', () => {
    expect(codes('tasks', swap(OPEN, 'action: find-tasks', 'action: make-task'))).toEqual([`READ_CHANGES_SOMETHING ${OPEN} call.action`])
    expect(codes('tasks', swap(OPEN, 'action: find-tasks', 'action: delete-task'), swap(OPEN, 'limit: 50', 'limit: 1'))).toEqual([`READ_CHANGES_SOMETHING ${OPEN} call.action`, `FIRST_OF_FOUND ${OPEN} call.limit`])
  })
  test('says how many entries a list may have, and only a list', () => {
    expect(said(swap(OPEN, '  limit: 50\n', ''))).toEqual([`error missing ${OPEN} call: "find-tasks" of Todoist gives a list, and nobody says how long it may be. Write "limit: 100" into "call", or as many entries as the run needs. At "call" in ${OPEN}: write "limit: 100" into "call", or as many entries as the run needs.`])
    expect(codes('tasks', swap(ONE, 'version: "1" }', 'version: "1", limit: 5 }'))).toEqual([`wrong_value ${ONE} call.limit`])
    expect(codes('tasks', swap(ADD, 'version: "1"', 'version: "1", limit: 5'))).toEqual([`unknown_field ${ADD} call.limit`])
    expect(codes('tasks', swap(OPEN, 'limit: 50', 'limit: 90'))).toEqual([`may_be_too_long ${OPEN} call.limit`])
  })
})

describe('what goes in', () => {
  test('is asked for, has a name that is known, and fits', () => {
    expect(said(swap(OPEN, '  values: { filter: "search: ${input.order}" }\n', ''))).toEqual([
      `error missing ${OPEN} call: "find-tasks" of Todoist needs "filter", and nothing gives it. Add a field "filter" to "input", or write it into "values" of "call". At "call" in ${OPEN}: add a field "filter" to "input", or write it into "values" of "call".`,
      `warning INPUT_NOT_SENT ${OPEN} input.properties.order: The call never sends "order", so the answer is the same for each value of it. Write "\${input.order}" into "values" of "call" in ${OPEN}, or take "order" out of "input".`,
    ])
    expect(codes('tasks', swap(ADD, 'priority: high', 'priority: highest'))).toEqual([`wrong_value ${ADD} call.values.priority`])
    expect(codes('tasks', swap(ADD, 'priority: high', 'colour: red'))).toEqual([`unknown_field ${ADD} call.values.colour`])
    expect(codes('tasks', swap(ADD, 'priority: high', 'labels: "${input.title}"'))).toEqual([`wrong_type ${ADD} call.values.labels`])
    // a field that goes in by its name has its mistake at the input
    expect(codes('tasks', swap(ADD, '    due: { type: string, title: Until when, maxLength: 40 }', '    due: { type: integer }'))).toContain(`wrong_type ${ADD} input.properties.due`)
    expect(codes('tasks', swap(ADD, 'title: { type: string, maxLength: 200 }', 'title: { type: string, maxLength: 900 }'))).toContain(`may_be_too_long ${ADD} input.properties.title`)
  })
  test('a reference that leads nowhere is said once', () => {
    expect(codes('tasks', swap(ADD, 'priority: high', 'text: "${input.nothing}"'))).toEqual([`unknown_field ${ADD} call.values.text`])
    expect(codes('tasks', swap(ADD, 'priority: high', 'text: "${run.caseId}"'))).toEqual([`unknown_reference ${ADD} call.values.text`])
  })
  test('a field that may be missing, and is needed there', () => {
    expect(codes('tasks', swap(ADD, 'required: [order, title]', 'required: [order]'))).toContain(`may_be_missing ${ADD} input.properties.title`)
  })
  test('what "values" says goes before a field of the same name', () => {
    const make = EXAMPLE_APPS.todoist!.actions['make-task']![0]!
    expect(valuesFor({ values: { title: 'Always this', due: '${input.until}' } }, ['title', 'until', 'text'], make)).toEqual({ text: '${input.text}', title: 'Always this', due: '${input.until}' })
    expect(valuesFor({}, ['constructor', 'toString'], make)).toEqual({})
    expect(appOf(EXAMPLE_APPS, 'constructor')).toBeUndefined()
  })
})

test('a picture without words for people who cannot see it is told, and can still go', () => {
  // "labels" stands for the pictures here, and "text" for their words
  const [make] = EXAMPLE_APPS.todoist!.actions['make-task']!
  const apps: AppCatalogue = { todoist: { ...EXAMPLE_APPS.todoist!, actions: { ...EXAMPLE_APPS.todoist!.actions, 'make-task': [{ ...make!, toldOf: { labels: 'text' } }] } } }
  const about = (values: string) => checkPackage(changed('tasks', swap(ADD, '{ priority: high }', `{ priority: high, ${values} }`)), { apps })
  const told = ({ ok, findings }: ReturnType<typeof checkPackage>) => [ok, ...findings.filter(({ message }) => message.includes('cannot see')).map((finding) => `${finding.severity} ${short(finding)} ${finding.message}`)]
  expect(told(about('labels: [a]'))).toEqual([true, `warning missing ${ADD} call.values.labels Nobody says what "labels" shows, so people who cannot see it hear nothing of it. Give "text" too, with a sentence for each picture.`])
  expect([told(about('labels: [a], text: A lamp')), told(about('due: tomorrow'))]).toEqual([[true], [true]])
})

describe('what comes back', () => {
  test('a field that the system never gives', () => {
    expect(said(swap(OPEN, 'required: [task, title]', 'required: [task, title, customer]'), swap(OPEN, '      title: { type: string }', '      title: { type: string }\n      customer: { type: string }'))[0]).toStartWith(`error missing ${OPEN} output.items.properties.customer: "find-tasks" of Todoist never gives "customer", and it is required here. So every answer is refused.`)
    expect(codes('tasks', swap(OPEN, '      title: { type: string }', '      title: { type: string }\n      duedate: { type: string }'))).toEqual([`never_filled ${OPEN} output.items.properties.duedate`])
  })
  test('another type, a list for one entry, and one entry for a list', () => {
    expect(codes('tasks', swap(ONE, '    title: { type: string }', '    title: { type: integer }'))).toEqual([`wrong_type ${ONE} output`])
    expect(codes('tasks', swap(ONE, 'output:\n  type: object', 'output:\n  type: array\n  items: { type: object, properties: {} }\nbefore:\n  type: object'))).toEqual([`unknown_field ${ONE} before`])
    const list = found('tasks', write(ONE, new TextDecoder().decode(good('tasks').get(ONE)).replace(/output:\n[\s\S]*?required: \[task, title\]\n/, 'output: { type: array, items: { type: object, properties: { task: { type: string } } } }\n')))
    expect(list.map(short)).toEqual([`wrong_type ${ONE} output.type`])
  })
  test('something that may be missing there and is required here', () => {
    expect(codes('tasks', swap(OPEN, 'due: { type: string, nullable: true }', 'due: { type: string }'), swap(OPEN, 'required: [task, title]', 'required: [task, title, due]'))).toEqual([`may_be_missing ${OPEN} output`])
  })
  test('words that are not all named here', () => {
    expect(codes('tasks', swap(OPEN, '      title: { type: string }', '      title: { type: string }\n      priority: { type: string, enum: [high, normal] }'))).toEqual([`wrong_type ${OPEN} output`])
  })
})

describe('an action', () => {
  test('leaves the key to the connection, and only a ready one takes it', () => {
    for (const other of ['none', '{ header: Idempotency-Key }', '{ field: uuid }']) expect(codes('tasks', swap(ADD, 'key_sent_as: connection', `key_sent_as: ${other}`))).toEqual([`wrong_value ${ADD} key_sent_as`])
    expect(codes('refund', swap('ontology/actions/book-refund.yaml', 'key_sent_as: { header: Idempotency-Key }', 'key_sent_as: connection'))).toEqual(['wrong_value ontology/actions/book-refund.yaml key_sent_as'])
  })
  test('is taken back by what takes it back there', () => {
    expect(said(swap(ADD, 'undo: remove-task', 'undo: tick-off'))).toEqual([`error wrong_value ${ADD} undo: In Todoist, "delete-task" takes this back, and the action "tick-off" does something else. Name an action that calls "delete-task" through the same connection, or write "effect: compensated". At "undo" in ${ADD}: name an action that calls "delete-task" through the same connection, or write "effect: compensated".`])
    expect(codes('tasks', swap(ADD, 'undo: remove-task', 'undo: tick-off'), swap(ADD, 'effect: reversible', 'effect: compensated'))).toEqual([])
    expect(codes('tasks', swap(REMOVE, 'effect: final', 'effect: reversible'), swap(REMOVE, 'undo: null', 'undo: add-task'))).toEqual([`wrong_value ${REMOVE} effect`])
    expect(codes('tasks', swap(TICK, 'effect: reversible', 'effect: final'), swap(TICK, 'undo: open-again', 'undo: null'))).toEqual([])
  })
  test('a second account of the same system does not take back what the first one did', () => {
    const second = swap(CONNECTIONS, '  to-do:', '  sales:\n    kind: app\n    app: todoist\n    title: The task list of sales\n    access: itself\n  to-do:')
    expect(codes('tasks', second)).toEqual([])
    expect(codes('tasks', second, swap(REMOVE, 'connection: to-do', 'connection: sales'))).toEqual([`wrong_value ${ADD} undo`])
  })
})

test('one mistake in the connection is not said again at each call', () => {
  const files = changed('tasks', swap(CONNECTIONS, 'app: todoist', 'app: other'))
  expect(checkPackage(files, { apps: EXAMPLE_APPS }).findings).toHaveLength(1)
})

describe('a start', () => {
  const AFTER = 'workflows/after-a-task.yaml'
  test('has a limit for each sender only where somebody says who that is', () => {
    const [limit, limited] = ['limit: { at_once: 5, per_hour: 200, in_a_row: 10 }', 'limit: { at_once: 5, per_hour: 200, in_a_row: 10, per_sender: 30 }']
    expect(said(swap(AFTER, limit, limited)).map((one) => one.slice(0, one.indexOf(' At "triggers')))).toEqual([`error wrong_value ${AFTER} triggers[0].limit.per_sender: Nothing says who the sender is, so this limit would count nothing. Write "from" beside "limit", with the field of the input that says it, such as from: "\${input.email}".`])
    expect(codes('tasks', swap(AFTER, limit, `${limited}\n    from: "\${input.name}"`))).toEqual([])
    const api = 'triggers[1].limit.per_sender'
    expect(codes('tasks', swap(AFTER, '{ id: by-hand, kind: manual }', '{ id: by-program, kind: api, limit: { per_sender: 30 } }'))).toEqual([`wrong_value ${AFTER} ${api}`])
    expect(codes('tasks', swap(AFTER, '{ id: by-hand, kind: manual }', '{ id: by-program, kind: api, limit: { per_sender: 30 }, from: "${input.task}" }'))).toEqual([])
    // an email says it by itself
    const todoist = EXAMPLE_APPS.todoist!
    const starts = Object.fromEntries(Object.entries(todoist.starts).map(([id, versions]) => [id, versions.map((one) => ({ ...one, output: { ...one.output, properties: { ...one.output.properties, mail: { type: 'string' }, from: { type: 'string' } } } }))])) as typeof todoist.starts
    expect(checkPackage(changed('tasks', swap(AFTER, limit, limited)), { apps: { ...EXAMPLE_APPS, todoist: { ...todoist, starts } } }).findings).toEqual([])
  })

  const input = 'input: { name: "${output.title}" }'

  test('names a ready connection of the package', () => {
    expect(codes('tasks', swap(AFTER, 'connection: to-do', 'connection: todo'))).toEqual([`UNKNOWN_NAME ${AFTER} triggers[0].connection`])
    const other: Change = write(CONNECTIONS, 'connections:\n  to-do: { kind: app, app: todoist, title: Tasks, access: itself }\n  shop: { kind: http, access: itself }\n')
    expect(said(other, swap(AFTER, 'connection: to-do', 'connection: shop')).filter((line) => line.includes(AFTER))).toEqual([
      `error WRONG_CONNECTION ${AFTER} triggers[0].connection: A start of the kind "app" needs a ready connection, and "shop" is of the kind "http". Name a connection of the kind "app" in line 9 of ${AFTER}, or let the other system start the workflow with "kind: event".`,
    ])
  })
  test('is one that the system has, in a version that is known', () => {
    expect(said(swap(AFTER, 'start: task-finished', 'start: task-finishd'))).toEqual([`error UNKNOWN_NAME ${AFTER} triggers[0].start: Todoist has no start "task-finishd" in the catalogue here. Did you mean "task-finished"? Write "task-finished" in line 10 of ${AFTER}.`])
    expect(said(swap(AFTER, 'start: task-finished', 'start: mail'))[0]).toContain('Todoist has no start "mail" in the catalogue here. There is "task-finished".')
    expect(codes('tasks', swap(AFTER, 'start: task-finished', 'start: constructor'))).toEqual([`wrong_value ${AFTER} triggers[0].start`])
    expect(said(swap(AFTER, 'version: "1"', 'version: "2"'))[0]).toContain('The catalogue here has no version "2" of the start "task-finished" in Todoist. There is "1".')
  })
  test('chooses only what can be chosen there', () => {
    expect(said(swap(AFTER, 'with: { project: 6X', 'with: { projekt: 6X'))).toMatchObject([expect.stringContaining(`${AFTER} triggers[0].with.projekt`)])
    expect(codes('tasks', swap(AFTER, 'with: { project: 6X2AZS7YUDKENV63 }', 'with: { project: 7 }'))).toEqual([`wrong_type ${AFTER} triggers[0].with.project`])
    expect(codes('tasks', swap(AFTER, 'with: { project: 6X2AZS7YUDKENV63 }', 'with: { project: "${output.project}" }'))).toEqual([`unknown_reference ${AFTER} triggers[0].with.project`])
  })
  test('gives the workflow what it needs, by its name or by "input"', () => {
    // "task" and "finishedAt" go in by their names, and "name" has none there
    expect(said(swap(AFTER, `    ${input}\n`, ''))).toMatchObject([expect.stringContaining('The workflow needs "name", and "task-finished" of Todoist has nothing of this name. Write into "input" of the start what it gets, such as name: "${output.task}".')])
    expect(codes('tasks', swap(AFTER, input, 'input: { name: "${output.titel}" }'))).toEqual([`unknown_field ${AFTER} triggers[0].input.name`])
    expect(codes('tasks', swap(AFTER, input, 'input: { name: "${output.title}", what: "${output.title}" }'))).toEqual([`unknown_field ${AFTER} triggers[0].input.what`])
    expect(codes('tasks', swap(AFTER, input, 'input: { name: "${output.labels}" }'))).toEqual([`may_be_missing ${AFTER} triggers[0].input.name`, `wrong_type ${AFTER} triggers[0].input.name`])
    // there is nobody and no earlier step whose words could go in
    expect(codes('tasks', swap(AFTER, input, 'input: { name: "${input.name}" }'))).toEqual([`unknown_reference ${AFTER} triggers[0].input.name`])
  })
  test('that may give nothing for a field that is needed says so', () => {
    expect(found('tasks', swap(AFTER, input, 'input: { name: "${output.project}" }')).map(({ severity }) => severity)).toEqual(['warning'])
  })
  test('needs an account of the area: nobody has started it', () => {
    expect(said(swap(CONNECTIONS, 'access: itself', 'access: person')).filter((line) => line.includes(AFTER))).toMatchObject([
      expect.stringContaining(`${AFTER} triggers[0].connection: The connection "to-do" works with the account of the person who starts a run, and here nobody does. Name one with "access: itself".`),
    ])
  })
})

describe('fields that a company has added', () => {
  const { actions, ...rest } = EXAMPLE_APPS.todoist!
  const own = { type: 'object', title: 'Fields of your company', properties: {} } as const
  const withGroup = (one: ObjectData): ObjectData => ({ ...one, properties: { ...one.properties, own } })
  const [read] = actions['read-task']!, [find] = actions['find-tasks']!, [make] = actions['make-task']!
  const apps: AppCatalogue = {
    todoist: {
      ...rest,
      actions: {
        ...actions,
        'read-task': [{ ...read!, output: withGroup(read!.output as ObjectData), own: { of: { kind: 'task' }, output: 'own' } }],
        'find-tasks': [{ ...find!, output: { type: 'array', items: withGroup((find!.output as { items: ObjectData }).items) }, own: { of: { kind: 'task' }, output: 'own' } }],
        'make-task': [{ ...make!, input: { ...withGroup(make!.input), required: ['title', 'own'] }, own: { of: { kind: 'task' }, input: 'own' } }],
      },
    },
  }
  const findings = (...changes: [Change, ...Change[]]) => checkPackage(filesWith(good('tasks'), { code: 'a', name: 'test' }, changes), { apps }).findings
  const asks = (group: string): Change => swap(ONE, '    title: { type: string }', `    title: { type: string }\n    own: ${group}`)
  const gives = (group: string): Change => swap(ADD, 'priority: high', `priority: high, own: ${group}`)
  const fine = gives('{ Level__c: "${input.order}", Size__c: 3, Empty__c: null }')

  test('the package names them, with the kind of value that it needs, and nobody here says that there are none', () => {
    expect(findings(fine, asks('{ type: object, properties: { Level__c: { type: string, nullable: true }, Size__c: { type: string, format: decimal, sent_as: number }, Colours__c: { type: array, items: { type: string } } } }'))).toEqual([])
    expect(findings(fine, swap(OPEN, '      title: { type: string }', '      title: { type: string }\n      own: { type: object, properties: { Level__c: { type: string } } }'))).toEqual([])
  })
  test('one that has to be there would refuse every answer on the day when somebody takes it away', () => {
    const [one, ...others] = findings(fine, asks('{ type: object, properties: { Level__c: { type: string } }, required: [Level__c] }'))
    expect([others, one && `${one.severity} ${short(one)}`]).toEqual([[], `warning may_be_missing ${ONE} output.properties.own.properties.Level__c`])
    expect(one!.message).toContain("only the company's own system knows")
  })
  test('a group that names none gives none', () => {
    expect(findings(fine, asks('{ type: object, properties: {} }')).map(short)).toEqual([`never_filled ${ONE} output.properties.own`])
    expect(findings(fine, asks('{ type: string }')).map(short)).toEqual([`wrong_type ${ONE} output`])
  })
  test('what goes in is a group of fields with their values, and one that is needed is asked for', () => {
    expect(findings(gives('gold')).map(short)).toEqual([`wrong_type ${ADD} call.values.own`])
    expect(findings(gives('"${input.title}"')).map(short)).toEqual([`wrong_type ${ADD} call.values.own`])
    expect(findings(gives('{ Level__c: "${input.nothing}" }')).map(short)).toEqual([`unknown_field ${ADD} call.values.own.Level__c`])
    expect(findings(swap(ADD, 'priority: high', 'priority: normal')).map(short)).toEqual([`missing ${ADD} call`])
  })
  test('they go in as one group of the input too', () => {
    const group = swap(ADD, '  required: [order, title]', '    own: { type: object, properties: { Level__c: { type: string, maxLength: 20 } } }\n  required: [order, title, own]')
    expect(findings(group).filter(({ file }) => file === ADD)).toEqual([])
  })
})

test('what a start gives by its name', () => {
  expect(inputFrom({}, ['task', 'name'], ['task', 'title'])).toEqual({ task: '${output.task}' })
  expect(inputFrom({ input: { task: 'x', name: '${output.title}' } }, ['task', 'name'], ['task', 'title'])).toEqual({ task: 'x', name: '${output.title}' })
  expect(startOf(EXAMPLE_APPS.todoist, { start: 'constructor', version: '1' })).toBeUndefined()
  expect(startOf(undefined, { start: 'task-finished', version: '1' })).toBeUndefined()
})

test('each limit is taken to its end, and one more is refused with the file, the line and what is right', () => {
  const START = 'workflows/after-a-task.yaml'
  const id = (length: number) => `a${'b'.repeat(length - 1)}`
  const cases: Array<[change: (value: string) => Change, last: string, more: string, field: string]> = [
    [(value) => swap(OPEN, 'limit: 50', `limit: ${value}`), String(PACKAGE_LIMITS.readRows), String(PACKAGE_LIMITS.readRows + 1), 'call.limit'],
    [(value) => swap(ADD, 'version: "1"', `version: "${value}"`), '9999', '10000', 'call.version'],
    [(value) => swap(ADD, 'action: make-task', `action: ${value}`), id(PACKAGE_LIMITS.id), id(PACKAGE_LIMITS.id + 1), 'call.action'],
    [(value) => swap(CONNECTIONS, 'app: todoist', `app: ${value}`), id(PACKAGE_LIMITS.id), id(PACKAGE_LIMITS.id + 1), 'connections.to-do.app'],
    [(value) => swap(START, 'start: task-finished', `start: ${value}`), id(PACKAGE_LIMITS.id), id(PACKAGE_LIMITS.id + 1), 'triggers.0.start'],
  ]
  for (const [change, last, more, field] of cases) {
    const formOf = (value: string) => found('tasks', change(value)).filter(({ code, severity, path }) => severity === 'error' && code !== 'UNKNOWN_NAME' && path.join('.') === field)
    expect([field, formOf(last)]).toEqual([field, []])
    const refused = formOf(more)
    expect(refused).toMatchObject([{ file: expect.stringMatching(/yaml$/), line: expect.any(Number), fix: expect.stringMatching(/.{10}/) }])
  }
})
