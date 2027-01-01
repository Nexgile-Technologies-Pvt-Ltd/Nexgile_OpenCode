/** What the check of a package has to know about a system: `AppFacts` of `@nexgile/agent-spec/apps`. */
import type { AppActionFacts, AppFacts, AppStartFacts, OwnFieldsFacts } from '@nexgile/agent-spec/apps'
import { type ActionDescription, type AppDescription, isList, type OwnFields, rightsOf, type StartDescription } from '../schema/index.ts'

const ownFacts = ({ of, input, output, is_new: isNew, filled }: OwnFields, byName: boolean): OwnFieldsFacts => ({
  of, ...(byName && 'field' in of && { byName }), ...(input !== undefined && { input }), ...(output !== undefined && { output }), ...(isNew && { isNew }), ...(filled && { filled }),
})
const actionFacts = (action: ActionDescription, { rights, fields_of: reader }: AppDescription): AppActionFacts => ({
  version: action.version,
  title: action.title.en,
  changes: action.changes,
  isList: isList(action),
  takesKey: action.repeat === 'key',
  ...(action.look?.late !== undefined && { late: action.look.late }),
  undo: action.undo ?? null,
  input: action.input,
  output: action.output,
  ...(action.own_fields && { own: ownFacts(action.own_fields, reader?.by_name === true) }),
  ...(action.choices && { choices: action.choices }),
  ...(action.fetches && { fetches: action.fetches }),
  ...(action.told_of && { toldOf: action.told_of }),
  rights: rightsOf(action).map((right) => ({ name: right, title: rights[right]?.title.en ?? right })),
})
const startFacts = (start: StartDescription, rights: AppDescription['rights']): AppStartFacts => ({
  version: start.version,
  title: start.title.en,
  input: start.input,
  output: start.output,
  ...(start.choices && { choices: start.choices }),
  rights: rightsOf(start).map((right) => ({ name: right, title: rights[right]?.title.en ?? right })),
})

export const factsOf = (app: AppDescription): AppFacts => ({
  name: app.name,
  access: app.sign_in.consent ? ['itself', 'person'] : ['itself'],
  ...(app.choices && { choices: Object.fromEntries(Object.entries(app.choices).map(([id, { title, within }]) => [id, { title: title.en, ...(within && { within }) }])) }),
  actions: Object.fromEntries(Object.entries(app.actions).map(([id, action]) => [id, [action, ...(app.older?.[id] ?? [])].map((one) => actionFacts(one, app))])),
  ...(app.not_here && { notHere: Object.fromEntries(Object.entries(app.not_here).map(([id, { en }]) => [id, en])) }),
  starts: Object.fromEntries(Object.entries(app.starts ?? {}).map(([id, start]) => [id, [start, ...(app.older_starts?.[id] ?? [])].map((one) => startFacts(one, app.rights))])),
})
