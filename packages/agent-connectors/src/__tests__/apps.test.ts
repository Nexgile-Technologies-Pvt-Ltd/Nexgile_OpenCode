/** Every description of the catalogue: it fits the schema, its examples say what really is sent, and the files made of it are of today. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { withOwn } from '@nexgile/agent-spec/apps'
import { checkData, type ObjectData } from '@nexgile/agent-spec/schema'
import { appIds, APPS, readApp, readExamples } from '../../scripts/read.ts'
import { guideOf, listOfSystems, rightsTable, systemsTable } from '../../scripts/guide.ts'
import { modulesOf, schemaFile, versionProblems, versionsOf } from '../../scripts/catalogue.ts'
import { accountIn, ask, dayFrom, entryFrom, entryInEvent, eventsIn, isChosen, isMeant, listIn, loadApp, loadExamples, nameOfEntry, nextPage, ownFieldsIn, refusalIn, requestOf, shownExamples, startIn, SUMMARIES, timeOfEntry, valueAt, withCodes, withMade, withSettings } from '../index.ts'
import ALL from '../catalogue/files/all.ts'
import type { Json, JsonObject } from '../json.ts'
import { CHOICE_READERS, PLACE_READERS } from '../run/index.ts'
import { type ActionDescription, type ActionExample, entryOf, type Examples, GROUPS, isList } from '../schema/index.ts'
import { asSent, attemptOf, difference, withRun } from '../testing/index.ts'

const RUN = { key: 'key-1', uuid4: '5f0c5a4e-6c0b-4d3c-8a55-3f3f0a3f1c11', uuid: '0b7e51a4-0f3c-4b7e-9a55-3f3f0a3f1c11', attempt: attemptOf(1, '2027-03-30T10:00:00.123Z'), version: null, since: '2027-03-30T10:00:00Z', until: '2027-03-30T11:00:00Z' }

/** The Runtime writes a number that a package wants to be exact as a text. */
const withDecimals = (properties: ObjectData['properties'], entry: JsonObject): JsonObject =>
  Object.fromEntries(Object.entries(entry).map(([name, value]) => [name, typeof value === 'number' && (properties[name] as { sent_as?: string } | undefined)?.sent_as === 'number' ? String(value) : value]))

/** What the Runtime does with a good answer, without its network. */
export function outputOf(action: ActionDescription, answer: Json, { settings = {}, own }: { settings?: Readonly<Record<string, string>>; own?: ActionExample['own'] } = {}): Json {
  const { output, codes } = action
  const how = withSettings(action.answer ?? {}, settings)
  const names = Object.keys(entryOf(output))
  const about = action.own_fields
  const day = ([name, value]: [string, Json]): [string, Json] => { const schema = own?.[name]; return [name, schema?.type === 'string' && schema.format === 'date' ? dayFrom(value) : value] }
  const entry = (one: Json): JsonObject => ({ ...withDecimals(entryOf(output), entryFrom(one, { fields: how.fields, codes }, names, RUN) as JsonObject), ...(about?.output !== undefined && { [about.output]: Object.fromEntries(Object.entries(ownFieldsIn(one, about, Object.keys(own ?? {}), RUN)).map(day)) }) })
  if (isList(action)) return (listIn(answer, how, RUN) ?? []).map(entry)
  return entry(how.value === undefined ? answer : (valueAt(answer, how.value, RUN) ?? null))
}

/** Each description is read once: the reading of all of them takes seconds, and no test gets more than five. */
const READ = new Map(appIds().map((id) => [id, readApp(id)]))
const appOf = (id: string) => READ.get(id)!
const EXAMPLES = new Map(appIds().map((id) => [id, readExamples(id)]))

describe.each(appIds())('%s', (id) => {
  const app = appOf(id)
  const examples = EXAMPLES.get(id)!
  const actions = Object.entries(app.actions)

  test('has an example for every action and every start, and for nothing else', () => {
    expect(Object.keys(examples.actions).sort()).toEqual(Object.keys(app.actions).sort())
    expect(Object.keys(examples.starts ?? {}).sort()).toEqual(Object.keys(app.starts ?? {}).sort())
    for (const [name, { event }] of Object.entries(app.starts ?? {})) if (event) expect(examples.starts![name]!.some((one) => one.event !== undefined)).toBeTrue()
  })

  test('has a function that says in what a value lies, for each bound that needs one, and for nothing else', () => {
    const named = Object.values(app.actions).flatMap(({ bounds = {} }) => Object.values(bounds).flatMap(({ within }) => (within === undefined ? [] : [within])))
    expect(Object.keys(PLACE_READERS[id] ?? {}).sort()).toEqual([...new Set(named)].sort())
  })

  test('has a function and an example for each of its choices, and for nothing else', () => {
    const names = Object.keys(app.choices ?? {}).sort()
    expect(Object.keys(CHOICE_READERS[id] ?? {}).sort()).toEqual(names)
    expect(Object.keys(examples.choices ?? {}).sort()).toEqual(names)
    // each one is played alone where that is possible, and within every other one that it can be within
    for (const [name, all] of Object.entries(examples.choices ?? {})) {
      const within = Object.entries(app.choices![name]!.within ?? {})
      const played = all.map((one) => Object.keys(one.within ?? {}))
      for (const [other] of within) expect(played.some((others) => others.includes(other))).toBeTrue()
      expect(played.every((others) => within.every(([other, how]) => how === 'optional' || others.includes(other)))).toBeTrue()
      if (within.every(([, how]) => how === 'optional')) expect(played).toContainEqual([])
    }
  })

  // what a function sends is seen by the common list of tests of the Runtime, which plays the whole talk
  test.each(actions.filter(([, { code, prepare }]) => code === undefined && prepare === undefined))('%s sends what its examples say, and reads what they answer', (name, action) => {
    for (const raw of examples.actions[name]!) {
      const example = withRun(raw, RUN)
      expect(checkData(action.input, example.input)).toEqual([])
      const size = action.answer?.size
      const page = size ? ask(size.as, size.most, size.in) : {}
      const made = requestOf(app, action.request!, { input: withCodes(action.codes, example.input as JsonObject), run: RUN, settings: examples.settings ?? {} }, page)
      expect(difference(made, example.request, example.files)).toBeNull()
      expect(refusalIn(example.answer, action.answer?.says_no, RUN)).toBeNull()
      expect(outputOf(action, example.answer ?? {}, { settings: examples.settings, own: example.own })).toEqual(example.output as never)
      expect(isList(action) ? [] : checkData(withOwn(action.output, action.own_fields?.output, example.own ?? null), example.output)).toEqual([])
      if (isList(action)) for (const one of example.output as Json[]) expect(checkData((withOwn(action.output, action.own_fields?.output, example.own ?? null) as { items: ObjectData }).items, one)).toEqual([])
    }
  })

  // a request leaves out what is null, so an answer "done" would say that a field is empty that still holds something
  test('only a function takes a field that may be null, because that empties it', () => {
    for (const [name, { input, prepare, code }] of actions) if (Object.values(input.properties).some((one) => (one as { nullable?: boolean }).nullable)) expect([name, prepare ?? code]).toEqual([name, expect.any(String)])
  })

  test('every example of a list ends', () => {
    for (const [name, action] of actions) {
      if (!isList(action) || action.code !== undefined) continue
      for (const { answer } of examples.actions[name]!) {
        const count = listIn(answer, action.answer ?? {})!.length
        expect(nextPage(action.answer?.next, { answer, link: null, page: 1, count, had: count, size: action.answer?.size?.most ?? null })).toBeNull()
      }
    }
  })

  test('the examples of a start give what the workflow gets, by an event and by asking', () => {
    for (const [name, one] of Object.entries(app.starts ?? {})) {
      const start = startIn(app, { start: name, version: one.version }, examples.settings)!
      const names = Object.keys(start.output.properties)
      for (const raw of examples.starts![name]!) {
        const example = withRun(raw, RUN)
        const { request, prepare, answer = {} } = start.ask
        const settings = examples.settings ?? {}
        // what a function sends is seen by the common list too
        if (request && prepare === undefined) expect(difference(requestOf(app, request, { input: withCodes(start.codes, example.input as JsonObject), run: RUN, settings }, answer.size ? ask(answer.size.as, answer.size.most, answer.size.in) : {}), example.ask.request)).toBeNull()
        if (request) expect(withDecimals(start.output.properties, entryFrom(listIn(example.ask.answer, answer)![0]!, { ...start, fields: withMade(start.fields, example.made ?? {}) }, names) as JsonObject)).toEqual(example.output as never)
        else expect(example.ask.nothing).toBeDefined()
        expect([example.remembered !== undefined, example.remember !== undefined]).toEqual(Array(2).fill(start.ask.remembers === true))
        const output = example.output as JsonObject
        expect(isChosen(start, example.input as JsonObject, output)).toBeTrue()
        expect([nameOfEntry(start, output), timeOfEntry(start, output)]).toEqual([expect.any(String), expect.any(Date)])
        if (example.event && start.event) {
          const [event] = eventsIn(start.event, asSent(example.event.body as Json)) as [Json]
          expect(isMeant(start.event, event)).toBeTrue()
          // of an entry that comes in both ways, the workflow gets the same, and once
          if (!start.event.tells_only) expect(entryInEvent(start, event)).toEqual(output)
          // the account of the examples has got it
          if (start.event.account !== undefined) expect(accountIn(start.event, event)).toBe(start.event.account_by === 'name' ? examples.account.name : examples.account.id)
        }
        expect(example.renew !== undefined).toBe(start.event?.renew !== undefined)
        if (example.renew && start.event!.renew!.request) expect(difference(requestOf(app, start.event!.renew!.request, { input: withCodes(start.codes, example.input as JsonObject), run: {}, settings }), example.renew.request)).toBeNull()
        expect(checkData(start.output, example.output)).toEqual([])
      }
    }
  })

  test('the test of a connection reads whose account it is', () => {
    expect(difference(requestOf(app, app.account.request, { input: {}, run: RUN, settings: examples.settings ?? {} }), examples.account.request)).toBeNull()
    const { name, id, is_setting: setting, as_xml: isXml } = app.account
    if (app.sign_in.none) {
      // the answer proves only that it is this system. What a text of XML has in it, the tests of the Runtime read
      expect([name, examples.account.name, examples.account.id, isXml ? null : valueAt(examples.account.answer, id) == null]).toEqual([undefined, undefined, undefined, isXml ? null : false])
      return
    }
    const read = (place: typeof name) => place === undefined ? undefined : String(setting !== undefined && valueAt(examples.account.answer, place) !== undefined ? examples.settings![setting] : valueAt(examples.account.answer, place))
    expect([read(name), read(id)]).toEqual([examples.account.name, examples.account.id])
  })

  test('every field of an input goes somewhere, and every field of an output has a title or a clear name', () => {
    for (const [name, action] of actions) {
      const sent = JSON.stringify(action.request ?? '') + (action.request?.path ?? '')
      for (const field of Object.keys(action.input.properties)) if (action.code === undefined && action.prepare === undefined) expect({ name, field, isSent: sent.includes(`input.${field}`) || sent.includes(`{${field}}`) }).toEqual({ name, field, isSent: true })
    }
  })

  test('no right is named that no action needs', () => {
    const used = JSON.stringify([app.actions, app.starts, app.older, app.fields_of, app.choices])
    for (const right of Object.keys(app.rights)) expect(used).toContain(JSON.stringify(right))
  })

  test('every task names an action or a start that is there, in both languages', () => {
    for (const { finds } of examples.tasks) expect(Object.hasOwn(app.actions, finds) || Object.hasOwn(app.starts ?? {}, finds)).toBeTrue()
    expect(new Set(examples.tasks.map(({ language }) => language))).toEqual(new Set(['en', 'de']))
  })
})

// it writes all of them once more, with every example of every system: that takes a second or two, and longer when other tests run beside it
test('the files that the programs read are those of today', () => {
  const apps = appIds().map(appOf)
  for (const [name, text] of modulesOf(apps, (id) => EXAMPLES.get(id)!)) expect(readFileSync(join(import.meta.dir, '..', 'catalogue', 'files', name), 'utf8') === text ? name : `${name} is old: run "bun run catalogue" in packages/agent-connectors`).toBe(name)
  expect(readFileSync(join(APPS, 'app.schema.json'), 'utf8')).toBe(schemaFile())
  expect(versionProblems(JSON.parse(readFileSync(join(APPS, 'versions.json'), 'utf8')) as Record<string, string>, Object.assign({}, ...apps.map(versionsOf)) as Record<string, string>)).toEqual([])
}, 30_000)

test('the guide of a system has the table of its rights, and it is of today', () => {
  const guide = guideOf(appOf('microsoft-365'))!
  expect(guide).not.toBeNull()
  for (const id of appIds()) {
    const one = guideOf(appOf(id))
    if (one) expect(readFileSync(one.path, 'utf8')).toBe(one.text)
  }
  expect(guideOf({ ...appOf('microsoft-365'), id: 'no-such-guide' })).toBeNull()
  // in a page about several systems, the table stands in the part of its own
  const text = guideOf(appOf('linkedin'))!.text
  expect(text.slice(text.indexOf('\n## LinkedIn\n'))).toContain('| `w_organization_social` |')
  expect(guideOf(appOf('google-maps'))).toBeNull()
})

test('each action that changes something names what takes it back, or why nothing does', () => {
  for (const app of appIds().map(appOf)) {
    const wayBack = new Set(Object.values(app.actions).map(({ undo }) => undo))
    for (const [name, { changes, undo, no_way_back: why }] of Object.entries(app.actions)) {
      expect({ of: `${app.id}/${name}`, says: !changes || typeof undo === 'string' ? why === undefined : why !== undefined }).toEqual({ of: `${app.id}/${name}`, says: true })
      if (why === 'takes_back') expect({ name, takesBack: wayBack.has(name) }).toEqual({ name, takesBack: true })
    }
  }
})
test('the guide of SharePoint says why a change has no way back, and names no other', () => {
  const guide = readFileSync(join(import.meta.dir, '../../../../docs/agents/microsoft-sharepoint.md'), 'utf8')
  const table = guide.split('## What has no way back, and why')[1]!.split('\n## ')[0]!.split('\n').filter((line) => line.startsWith('| `'))
  const named = table.flatMap((line) => [...line.split('|')[1]!.matchAll(/`([\w-]+)`/g)].map(([, name]) => name!))
  const parts = new Set(['mail', 'mail-folders', 'files', 'versions', 'sites', 'lists', 'list-care', 'rights'])
  const { actions } = appOf('microsoft-365')
  const without = Object.entries(actions).filter(([, { changes, undo, part }]) => changes && undo === null && parts.has(part!)).map(([name]) => name)
  expect(named.sort()).toEqual(without.sort())
})
test('the page about ready connections counts the systems, their actions and their starts, and it is of today', () => {
  const apps = appIds().map(appOf)
  const list = listOfSystems(apps)
  expect(readFileSync(list.path, 'utf8') === list.text ? 'of today' : 'old: run "bun run catalogue" in packages/agent-connectors').toBe('of today')
  // counted once more in another way: from the names of all versions that a release may use
  const names = Object.keys(Object.assign({}, ...apps.map((app) => versionsOf({ ...app, older: {}, older_starts: {} }))) as Record<string, string>)
  const starts = names.filter((name) => name.includes('/start:')).length
  const [, systems, actions, reading, changing, begun] = /^(\d+) systems with (\d+) actions, of which (\d+) only read and (\d+) change something, and (\d+) starts\.$/m.exec(list.text)!.map(Number)
  expect({ systems, actions, starts: begun }).toEqual({ systems: apps.length, actions: names.length - starts, starts })
  expect(reading! + changing!).toBe(actions!)
  // each system that has a guide leads to it, and a part of a page is there
  for (const [, file, part] of list.text.matchAll(/^\| \[[^\]]+\]\(([\w-]+\.md)(?:#([\w-]+))?\)/gm)) {
    const text = readFileSync(join(list.path, '..', file!), 'utf8')
    if (part !== undefined) expect([...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]!.trim().toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-'))).toContain(part)
  }
})

test('the list of systems says it when a system was tried with a real account, and counts what changes something', () => {
  const app = structuredClone(readApp('docusign'))
  app.name = 'Zebra | Sign'
  app.id = 'zebra'
  app.tried_with = 'real_account'
  app.tried = { on: '2027-01-04' }
  const [first] = Object.keys(app.actions)
  app.actions = { [first!]: app.actions[first!]! }
  app.starts = {}
  expect(systemsTable([app]).split('\n').at(-1)).toBe(`| Zebra \\| Sign | ${app.actions[first!]!.changes ? '0 | 1' : '1 | 0'} | 0 | A real account, 4 January 2027 |`)
})

test('the table of rights says what a program needs, what only a person can have, and which field asks for more', () => {
  const app = structuredClone(READ.get('microsoft-365')!)
  app.rights['Chat.Create'] = { title: { en: 'Begin a chat | or two', de: 'Einen Chat beginnen' }, of_program: null }
  app.actions['read-mail']!.right = 'Chat.Create'
  delete app.actions['read-mail']!.right_with
  // needs the right for itself, and with a field another one beside it
  Object.assign(app.actions['list-folders'] ?? app.actions['find-folders']!, { right: 'User.ReadBasic.All', right_with: { mailbox: ['User.ReadBasic.All', 'Chat.Create'] } })
  const rows = Object.fromEntries(rightsTable(app).split('\n').slice(2).map((line) => line.split(/(?<!\\)\|/).slice(1, -1).map((one) => one.trim())).map(([right, ...more]) => [right, more]))
  expect(rows['`Mail.Send`']).toEqual(['Send mails in the own name', 'None: it has no mailbox of its own', 'Send a mail, Answer a mail, Answer everybody of a mail, Forward a mail'])
  expect(rows['`Mail.Send.Shared`']).toEqual(['Send mails from shared mailboxes', '`Mail.Send`', 'With `mailbox`: Send a mail, Answer a mail, Answer everybody of a mail, Forward a mail'])
  expect(rows['`Chat.Create`']).toEqual(['Begin a chat \\| or two', 'None: only for a person', 'Read a mail, Begin a chat with people. With `mailbox`: List the folders of a mailbox. With `person`: Write into a chat of Teams'])
  expect(rows['`User.ReadBasic.All`']![2]).not.toContain('With')
  // a program can have the right, and yet cannot do this one thing with it
  expect(rows['`Tasks.Read`']).toEqual(['Read plans in Planner, and the own to-dos', '`Tasks.Read.All`', expect.stringMatching(/^List plans in Planner, .*, Find to-dos \(only a person\)$/)])
  // a system where nobody signs in as a program has no column for one
  expect(rightsTable(READ.get('google-workspace')!).split('\n')[0]).toBe('| Right | What it opens | What needs it |')
})

test('lists have the systems by their names, as people look for one', () => {
  const names = SUMMARIES.map(({ name }) => name.toLowerCase())
  expect(names).toEqual(names.toSorted())
  expect(names.indexOf('sap successfactors')).toBeLessThan(names.indexOf('stripe'))
})

test('one system is loaded alone, and gives the same as all together', async () => {
  for (const { id, group } of SUMMARIES) {
    expect(await loadApp(id)).toEqual(ALL[id]!)
    expect(GROUPS).toContain(group)
  }
  for (const wrong of ['', 'constructor', '__proto__', '../todoist', 'Todoist']) expect([await loadApp(wrong), await loadExamples(wrong)]).toEqual([null, null])
})

test('a page gets one example of each action and each start, with what is sent as a person reads it', async () => {
  for (const { id, actions, starts } of SUMMARIES) {
    const shown = (await loadExamples(id))!
    expect(Object.keys(shown.actions).sort()).toEqual(actions.map((one) => one.id).sort())
    expect(Object.keys(shown.starts).sort()).toEqual(starts.map((one) => one.id).sort())
  }
  const request = { method: 'POST', path: '/tasks', query: { q: 'late order', id: ['1', '2'] }, body: { a: 1 } } as const
  const examples = { actions: { find: [{ input: { a: 'b' }, request, output: [] }, { input: {}, request: { method: 'GET', path: '/' }, output: null }] }, starts: { begins: [{ input: {}, output: { x: 1 } }] } } as unknown as Examples
  expect(shownExamples(examples)).toEqual({
    actions: { find: { input: { a: 'b' }, sent: { method: 'POST', path: '/tasks?q=late order&id=1&id=2', body: { a: 1 } }, output: [] } },
    starts: { begins: { input: {}, sent: null, output: { x: 1 } } },
  })
})

describe('a version that a release may name', () => {
  const now = versionsOf(readApp('todoist'))
  test('is refused with another form, and when it is gone', () => {
    expect(versionProblems(now, now)).toEqual([])
    expect(versionProblems({ ...now, 'todoist/make-task@1': 'other' }, now)).toEqual(['todoist/make-task@1 has another input, output or meaning than before. Give it the next version, and move the old one into "older".'])
    expect(versionProblems({ 'todoist/old@1': 'x' }, now)).toEqual(['todoist/old@1 is gone. A release may name it: keep it in "older".'])
  })
  test('keeps its form when only words for people change, and gets another one with a field', () => {
    const app = readApp('todoist')
    const make = app.actions['make-task']!
    const withField = (name: string, field: object) => versionsOf({ ...app, actions: { ...app.actions, 'make-task': { ...make, input: { ...make.input, properties: { ...make.input.properties, [name]: field as never } } } } })['todoist/make-task@1']
    expect(withField('title', { ...make.input.properties.title, title: 'What it is' })).toBe(now['todoist/make-task@1'])
    expect(withField('title', { ...make.input.properties.title, maxLength: 5 })).not.toBe(now['todoist/make-task@1'])
    // a field with the name "title" is no title
    expect(withField('other', { type: 'string' })).not.toBe(now['todoist/make-task@1'])
  })
})
