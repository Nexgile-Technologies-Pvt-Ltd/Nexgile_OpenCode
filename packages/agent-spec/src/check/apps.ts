/**
 * What a package says about ready connections (`kind: app`), held against the catalogue: whether there is such a system, such an action or
 * start and such a version, whether what goes in and what comes out fits, and whether a read really changes nothing. This package knows no system by
 * itself. Whoever checks hands in the catalogue, and without it no ready connection is known, so nothing slips through unchecked.
 */
import { appOf, inputFrom, OF_A_MAIL, ownIn, sharedFields, startOf, valuesFor, withOwn, type AppActionFacts, type AppFacts, type AppStartFacts } from '../apps/index.ts'
import { checkValue, INSIDE_CALL, typeOfData } from '../expr/index.ts'
import type { ExprProblem } from '../expr/index.ts'
import { closest } from '../expr/problem.ts'
import type { PackageExprProblem, PlacePath } from '../places/index.ts'
import { filePath, isAppCall, type Action, type AppCall, type AppTrigger, type DataSchema, type ObjectData, type Read, type Trigger, type Workflow } from '../schema/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

/** What stands in the way beside the findings of its own: the same kinds of mistakes as in every other call. */
export function checkApps(known: Known, add: Add): PackageExprProblem[] {
  const { pkg } = known
  const problems: PackageExprProblem[] = []
  const say = (file: string, path: PlacePath, code: ExprProblem['code'], message: string, severity: 'error' | 'warning' = 'error') => problems.push({ code, message, from: 0, to: 0, severity, file, path })

  for (const [name, { kind, app: id, access }] of Object.entries(pkg.connections?.connections ?? {})) {
    if (kind !== 'app' || id === undefined) continue
    const file = filePath('connections')
    const app = appOf(known.apps, id)
    if (!app) {
      const near = closest(id, Object.keys(known.apps))
      add({
        code: 'UNKNOWN_NAME', file, path: ['connections', name, 'app'],
        message: `The catalogue here has no system "${id}".${near === null ? '' : ` Did you mean "${near}"?`}`,
        fix: near === null ? `Write the id of a system of the catalogue ${HERE}. When the system is new, bring this program to the version that knows it.` : `Write "${near}" ${HERE}.`,
      })
    } else if (!app.access.includes(access)) {
      say(file, ['connections', name, 'access'], 'wrong_value', `Nobody can connect ${app.name} with the rights of a person here. Write "access: ${app.access[0]}".`)
    }
  }

  const entry = (file: string, one: Read | Action, isAction: boolean) => {
    const connection = known.connection(one.connection)
    if (isAction && connection) keySent(file, one as Action, connection.kind === 'app')
    if (connection?.kind !== 'app' || !isAppCall(one.call)) return
    const app = appOf(known.apps, connection.app)
    // said at the connection
    if (!app) return
    const facts = known.appAction(one)
    if (!facts) return unknown(file, one.call, app, isAction)
    if (facts.changes !== isAction) {
      add(
        isAction
          ? { code: 'ACTION_CHANGES_NOTHING', file, path: ['call', 'action'], message: `"${one.call.action}" of ${app.name} only reads, and this is an action.`, fix: `Write a read in ontology/reads/ that calls "${one.call.action}", or name an action that changes something ${HERE}.` }
          : { code: 'READ_CHANGES_SOMETHING', file, path: ['call', 'action'], message: `"${one.call.action}" of ${app.name} changes something, and this is a read.`, fix: `Write an action in ontology/actions/ that calls "${one.call.action}", with its limit and its approval, or name something that only reads ${HERE}.` },
      )
      return
    }
    limit(file, one.call, facts, app)
    sent(file, one, one.call, facts, app)
    if (one.output) given(file, one.output, facts, app, one.call.action)
    if (isAction) back(file, one as Action, facts, app)
  }

  function unknown(file: string, { action, version }: AppCall, app: AppFacts, isAction: boolean): void {
    const versions = Object.hasOwn(app.actions, action) ? app.actions[action]!.map((one) => one.version) : null
    if (versions) {
      return add({
        code: 'UNKNOWN_NAME', file, path: ['call', 'version'],
        message: `The catalogue here has no version "${version}" of "${action}" in ${app.name}. There ${versions.length === 1 ? 'is' : 'are'} ${listed(versions)}.`,
        fix: `Write "${versions[0]}" ${HERE} and test the package with it. When the version is newer, bring this program to the one that knows it.`,
      })
    }
    const fitting = Object.entries(app.actions).flatMap(([id, [newest]]) => (newest?.changes === isAction ? [id] : [])).sort()
    const near = closest(action, Object.keys(app.actions))
    const why = Object.hasOwn(app.notHere ?? {}, action) ? app.notHere![action]! : null
    if (why !== null) {
      return add({
        code: 'UNKNOWN_NAME', file, path: ['call', 'action'],
        message: `${app.name} does not offer "${action}" to a program. ${why}`,
        fix: `Take it out, or name something else that ${app.name} can do ${HERE}.`,
      })
    }
    add({
      code: 'UNKNOWN_NAME', file, path: ['call', 'action'],
      message: `${app.name} has no action "${action}" in the catalogue here.${near === null ? (fitting.length === 0 ? '' : ` There ${fitting.length === 1 ? 'is' : 'are'} ${listed(fitting)}.`) : ` Did you mean "${near}"?`}`,
      fix: near === null ? `Write the id of something that ${app.name} can do ${HERE}.` : `Write "${near}" ${HERE}.`,
    })
  }

  function limit(file: string, { action, limit: most }: AppCall, facts: AppActionFacts, { name }: AppFacts): void {
    if (facts.isList && most === undefined) say(file, ['call'], 'missing', `"${action}" of ${name} gives a list, and nobody says how long it may be. Write "limit: 100" into "call", or as many entries as the run needs.`)
    if (!facts.isList && most !== undefined) say(file, ['call', 'limit'], 'wrong_value', `"${action}" of ${name} gives one entry, not a list. Take "limit" out.`)
  }

  /** What goes in. */
  function sent(file: string, one: Read | Action, call: AppCall, facts: AppActionFacts, app: AppFacts): void {
    const types = { input: typeOfData(one.input), ...INSIDE_CALL }
    // a reference that leads nowhere is found with all other places
    if (checkValue(call.values ?? {}, types).errors.length > 0) return
    const at = (path: ExprPath): PlacePath => {
      const [name] = path
      if (name === undefined) return ['call']
      return Object.hasOwn(call.values ?? {}, String(name)) ? ['call', 'values', ...path] : ['input', 'properties', ...path]
    }
    const values = valuesFor(call, Object.keys(one.input.properties), facts)
    const group = facts.own?.input
    if (group !== undefined && Object.hasOwn(values, group)) {
      // which fields there are, only the company's own system knows: it says so before anything is changed
      if (checkValue(values[group]!, types).type.kind !== 'object') say(file, at([group]), 'wrong_type', `"${group}" takes fields of ${app.name} with their values: { Contract_Level__c: "\${input.level}" }.`)
      values[group] = {}
    }
    const { errors, warnings } = checkValue(values, types, facts.input)
    for (const { path, code, message } of errors) {
      const needed = code === 'missing' && path.length === 0 ? /^The field "([^"]+)" is needed here/.exec(message)?.[1] : undefined
      say(file, at(path), code, needed === undefined ? message : `"${call.action}" of ${app.name} needs "${needed}", and nothing gives it. Add a field "${needed}" to "input", or write it into "values" of "call".`)
    }
    for (const { path, code, message } of warnings) say(file, at(path), code, message, 'warning')
    for (const [picture, words] of Object.entries(facts.toldOf ?? {})) {
      if (Object.hasOwn(values, picture) && !Object.hasOwn(values, words)) say(file, at([picture]), 'missing', `Nobody says what "${picture}" shows, so people who cannot see it hear nothing of it. Give "${words}" too, with a sentence for each picture.`, 'warning')
    }
  }

  /** What comes back. What the package does not name is left out. */
  function given(file: string, output: DataSchema, facts: AppActionFacts, app: AppFacts, action: string): void {
    const isMany = output.type === 'array'
    if (isMany !== facts.isList) return void say(file, ['output', 'type'], 'wrong_type', facts.isList ? `"${action}" of ${app.name} gives a list. Write "type: array", with the fields of one entry under "items".` : `"${action}" of ${app.name} gives one entry, not a list. Write "type: object" with its fields.`)
    const [wanted, there] = [isMany ? output.items : output, facts.output.type === 'array' ? facts.output.items : facts.output]
    const path = isMany ? ['output', 'items'] : ['output']
    const group = facts.own?.output
    if (group !== undefined && wanted.type === 'object') ownGiven(file, [...path, 'properties', group], wanted.properties[group], app, action)
    if (wanted.type === 'object' && there.type === 'object') {
      for (const name of Object.keys(wanted.properties)) {
        if (Object.hasOwn(there.properties, name)) continue
        const near = closest(name, Object.keys(there.properties))
        const guess = near === null ? '' : ` Did you mean "${near}"?`
        if (wanted.required?.includes(name)) say(file, [...path, 'properties', name], 'missing', `"${action}" of ${app.name} never gives "${name}", and it is required here. So every answer is refused.${guess || ' Take the field out.'}`)
        else say(file, [...path, 'properties', name], 'never_filled', `"${action}" of ${app.name} never gives "${name}", so it is never there, and nobody hears why.${guess || ' Take the field out.'}`, 'warning')
      }
    }
    const whole = withOwn(facts.output, group, ownIn(output, group))
    const [asked, known] = [sharedFields(withOwnMaybe(output, group), whole), sharedFields(whole, output)]
    const { errors, warnings } = checkValue('${output}', { output: typeOfData(known), hasNoRun: true }, asked)
    for (const { code, message } of errors) say(file, ['output'], code, `What "${action}" of ${app.name} gives does not fit. ${message}`)
    for (const { code, message } of warnings) say(file, ['output'], code, message, 'warning')
  }

  /** The company's own fields. Whether there are such, only its system knows, and one that the account may not see is never there. */
  function ownGiven(file: string, path: PlacePath, group: DataSchema | undefined, app: AppFacts, action: string): void {
    if (group?.type !== 'object') return
    if (Object.keys(group.properties).length === 0) return void say(file, path, 'never_filled', `"${path.at(-1)}" names no field, so "${action}" of ${app.name} gives none. Name those that you need under "properties", as they are called there.`, 'warning')
    for (const name of group.required ?? []) say(file, [...path, 'properties', name], 'may_be_missing', `Whether ${app.name} gives "${name}", only the company's own system knows: when somebody takes the field or the right to see it away, every answer is refused. Take it out of "required", and look with "is_missing" whether it is there.`, 'warning')
  }

  /** Whether what the package says about taking it back is true. */
  function back(file: string, { effect, undo, connection }: Action, facts: AppActionFacts, app: AppFacts): void {
    if (effect !== 'reversible' || undo === null) return
    const other = known.action(undo)
    // an undo that names something else than an action of the catalogue has a finding of its own
    if (!other || (isAppCall(other.call) && known.appAction(other)?.changes !== true)) return
    if (facts.undo === null) return void say(file, ['effect'], 'wrong_value', `Nothing in ${app.name} takes this back completely. Write "effect: final" with "undo: null", or "effect: compensated" when another action makes up for it.`)
    const isIt = isAppCall(other.call) && other.call.action === facts.undo && other.connection === connection
    if (!isIt) say(file, ['undo'], 'wrong_value', `In ${app.name}, "${facts.undo}" takes this back, and the action "${undo}" does something else. Name an action that calls "${facts.undo}" through the same connection, or write "effect: compensated".`)
  }

  function keySent(file: string, { key_sent_as }: Action, isApp: boolean): void {
    if (isApp === (key_sent_as === 'connection')) return
    say(file, ['key_sent_as'], 'wrong_value', isApp ? 'A ready connection knows by itself how its system gets the key. Write "key_sent_as: connection".' : 'Only a ready connection (kind "app") knows by itself how its system gets the key. Write { header: Idempotency-Key }, { field: correlation_id }, or none.')
  }

  /** A start by something that happened there. */
  function begins(file: string, at: PlacePath, trigger: AppTrigger, { input: wanted }: Workflow): void {
    const connection = known.connection(trigger.connection)
    const app = connection?.kind === 'app' ? appOf(known.apps, connection.app) : undefined
    // said at the connection
    if (!connection || !app) return
    if (connection.access === 'person') say(file, [...at, 'connection'], 'wrong_value', `The connection "${trigger.connection}" works with the account of the person who starts a run, and here nobody does. Name one with "access: itself".`)
    const facts = startOf(app, trigger)
    if (!facts) return noStart(file, at, trigger, app)
    chosen(file, [...at, 'with'], trigger, facts, app)
    const types = { output: typeOfData(facts.output), hasNoRun: true }
    // a reference that leads nowhere is found with all other places
    if (checkValue(trigger.input ?? {}, types).errors.length > 0) return
    const all = inputFrom(trigger, Object.keys(wanted.properties), Object.keys(facts.output.properties))
    const { errors, warnings } = checkValue(all, types, wanted)
    const place = ([name, ...rest]: ExprPath): PlacePath => (name === undefined ? at : Object.hasOwn(trigger.input ?? {}, String(name)) ? [...at, 'input', name, ...rest] : ['input', 'properties', name, ...rest])
    for (const { path, code, message } of errors) {
      const needed = code === 'missing' && path.length === 0 ? /^The field "([^"]+)" is needed here/.exec(message)?.[1] : undefined
      say(file, place(path), code, needed === undefined ? message : `The workflow needs "${needed}", and "${trigger.start}" of ${app.name} has nothing of this name. Write into "input" of the start what it gets, such as ${needed}: "\${output.${Object.keys(facts.output.properties)[0]}}".`)
    }
    for (const { path, code, message } of warnings) say(file, place(path), code, message, 'warning')
  }

  function noStart(file: string, at: PlacePath, { start, version }: AppTrigger, app: AppFacts): void {
    const versions = Object.hasOwn(app.starts, start) ? app.starts[start]!.map((one) => one.version) : null
    if (versions) {
      return add({
        code: 'UNKNOWN_NAME', file, path: [...at, 'version'],
        message: `The catalogue here has no version "${version}" of the start "${start}" in ${app.name}. There ${versions.length === 1 ? 'is' : 'are'} ${listed(versions)}.`,
        fix: `Write "${versions[0]}" ${HERE} and test the package with it. When the version is newer, bring this program to the one that knows it.`,
      })
    }
    const names = Object.keys(app.starts).sort()
    const near = closest(start, names)
    add({
      code: 'UNKNOWN_NAME', file, path: [...at, 'start'],
      message: `${app.name} has no start "${start}" in the catalogue here.${near === null ? (names.length === 0 ? ' Nothing there can start work.' : ` There ${names.length === 1 ? 'is' : 'are'} ${listed(names)}.`) : ` Did you mean "${near}"?`}`,
      fix: names.length === 0 ? `Start the workflow in another way, such as with "kind: schedule", and read there what is new.` : `Write ${near === null ? 'the id of one of them' : `"${near}"`} ${HERE}.`,
    })
  }

  /** What the package chooses there, as fixed values. */
  function chosen(file: string, at: PlacePath, { start, with: values = {} }: AppTrigger, { input }: AppStartFacts, app: AppFacts): void {
    for (const { path, code, message } of checkValue(values, {}, input).errors) {
      const needed = code === 'missing' && path.length === 0 ? /^The field "([^"]+)" is needed here/.exec(message)?.[1] : undefined
      say(file, path.length === 0 ? at.slice(0, -1) : [...at, ...path], code, needed === undefined ? message : `"${start}" of ${app.name} needs "${needed}" in "with".`)
    }
  }

  /** A limit for each sender counts nothing when nobody knows who that is. */
  function countsSenders(file: string, at: PlacePath, trigger: Trigger): void {
    if (trigger.kind === 'manual' || trigger.kind === 'schedule' || trigger.from !== undefined || trigger.limit?.per_sender === undefined) return
    if (trigger.kind === 'app') {
      const connection = known.connection(trigger.connection)
      const facts = connection?.kind === 'app' ? startOf(appOf(known.apps, connection.app), trigger) : undefined
      // what is wrong with the connection or with the start is said there
      if (!facts || OF_A_MAIL.every((name) => Object.hasOwn(facts.output.properties, name))) return
    }
    say(file, [...at, 'limit', 'per_sender'], 'wrong_value', 'Nothing says who the sender is, so this limit would count nothing. Write "from" beside "limit", with the field of the input that says it, such as from: "${input.email}".')
  }

  for (const [id, workflow] of Object.entries(pkg.workflows)) {
    for (const [index, trigger] of workflow.triggers.entries()) {
      if (trigger.kind === 'app') begins(filePath('workflows', id), ['triggers', index], trigger, workflow)
      countsSenders(filePath('workflows', id), ['triggers', index], trigger)
    }
  }
  for (const [id, read] of Object.entries(pkg.reads)) entry(filePath('reads', id), read, false)
  for (const [id, action] of Object.entries(pkg.actions)) entry(filePath('actions', id), action, true)
  return problems
}

/** What the package wants, where none of the company's own fields has to be there: `ownGiven` has said it with better words. */
function withOwnMaybe<Schema extends DataSchema>(schema: Schema, group: string | undefined): Schema {
  if (group === undefined) return schema
  if (schema.type === 'array') return { ...schema, items: withOwnMaybe(schema.items, group) }
  const own = schema.type === 'object' ? schema.properties[group] : undefined
  return own?.type === 'object' ? { ...schema, properties: { ...(schema as ObjectData).properties, [group]: { ...own, required: [] } } } : schema
}

type ExprPath = ReadonlyArray<string | number>
