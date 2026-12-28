/**
 * What a package says about ready connections (`kind: app`), held against the catalogue: whether there is such a system, such an action and
 * such a version, whether what goes in and what comes out fits, and whether a read really changes nothing. This package knows no system by
 * itself. Whoever checks hands in the catalogue, and without it no ready connection is known, so nothing slips through unchecked.
 */
import { actionOf, appOf, valuesFor, type AppActionFacts, type AppFacts } from '../apps/index.ts'
import { checkValue, typeOfData } from '../expr/index.ts'
import type { ExprProblem } from '../expr/index.ts'
import { closest } from '../expr/problem.ts'
import type { PackageExprProblem, PlacePath } from '../places/index.ts'
import { filePath, isAppCall, type Action, type AppCall, type DataSchema, type Read } from '../schema/index.ts'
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
    const types = { input: typeOfData(one.input), hasNoRun: true }
    // a reference that leads nowhere is found with all other places
    if (checkValue(call.values ?? {}, types).errors.length > 0) return
    const { errors, warnings } = checkValue(valuesFor(call, Object.keys(one.input.properties), facts), types, facts.input)
    const at = (path: ExprPath): PlacePath => {
      const [name] = path
      if (name === undefined) return ['call']
      return Object.hasOwn(call.values ?? {}, String(name)) ? ['call', 'values', ...path] : ['input', 'properties', ...path]
    }
    for (const { path, code, message } of errors) {
      const needed = code === 'missing' && path.length === 0 ? /^The field "([^"]+)" is needed here/.exec(message)?.[1] : undefined
      say(file, at(path), code, needed === undefined ? message : `"${call.action}" of ${app.name} needs "${needed}", and nothing gives it. Add a field "${needed}" to "input", or write it into "values" of "call".`)
    }
    for (const { path, code, message } of warnings) say(file, at(path), code, message, 'warning')
  }

  /** What comes back. What the package does not name is left out. */
  function given(file: string, output: DataSchema, facts: AppActionFacts, app: AppFacts, action: string): void {
    const isMany = output.type === 'array'
    if (isMany !== facts.isList) return void say(file, ['output', 'type'], 'wrong_type', facts.isList ? `"${action}" of ${app.name} gives a list. Write "type: array", with the fields of one entry under "items".` : `"${action}" of ${app.name} gives one entry, not a list. Write "type: object" with its fields.`)
    const [wanted, there] = [isMany ? output.items : output, facts.output.type === 'array' ? facts.output.items : facts.output]
    const path = isMany ? ['output', 'items'] : ['output']
    if (wanted.type === 'object' && there.type === 'object') {
      for (const name of Object.keys(wanted.properties)) {
        if (Object.hasOwn(there.properties, name)) continue
        const near = closest(name, Object.keys(there.properties))
        const guess = near === null ? '' : ` Did you mean "${near}"?`
        if (wanted.required?.includes(name)) say(file, [...path, 'properties', name], 'missing', `"${action}" of ${app.name} never gives "${name}", and it is required here. So every answer is refused.${guess || ' Take the field out.'}`)
        else say(file, [...path, 'properties', name], 'never_filled', `"${action}" of ${app.name} never gives "${name}", so it is never there, and nobody hears why.${guess || ' Take the field out.'}`, 'warning')
      }
    }
    const [asked, known] = [onlyOf(output, facts.output), onlyOf(facts.output, output)]
    const { errors, warnings } = checkValue('${output}', { output: typeOfData(known), hasNoRun: true }, asked)
    for (const { code, message } of errors) say(file, ['output'], code, `What "${action}" of ${app.name} gives does not fit. ${message}`)
    for (const { code, message } of warnings) say(file, ['output'], code, message, 'warning')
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

  for (const [id, read] of Object.entries(pkg.reads)) entry(filePath('reads', id), read, false)
  for (const [id, action] of Object.entries(pkg.actions)) entry(filePath('actions', id), action, true)
  return problems
}

type ExprPath = ReadonlyArray<string | number>

/** The schema with only those fields that the other one has too, however deep. */
function onlyOf(schema: DataSchema, other: DataSchema): DataSchema {
  if (schema.type === 'array' && other.type === 'array') return { ...schema, items: onlyOf(schema.items, other.items) }
  if (schema.type !== 'object' || other.type !== 'object') return schema
  const both = Object.entries(schema.properties).filter(([name]) => Object.hasOwn(other.properties, name))
  return { ...schema, properties: Object.fromEntries(both.map(([name, one]) => [name, onlyOf(one, other.properties[name]!)])), ...(schema.required && { required: schema.required.filter((name) => Object.hasOwn(other.properties, name)) }) }
}
