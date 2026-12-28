/** What the check of a package has to know about a system: `AppFacts` of `@nexgile/agent-spec/apps`. */
import type { AppActionFacts, AppFacts } from '@nexgile/agent-spec/apps'
import { type ActionDescription, type AppDescription, isList, rightsOf, type StartDescription } from '../schema/index.ts'

const actionFacts = (action: ActionDescription, rights: AppDescription['rights']): AppActionFacts => ({
  version: action.version,
  title: action.title.en,
  changes: action.changes,
  isList: isList(action),
  takesKey: action.repeat === 'key',
  undo: action.undo ?? null,
  input: action.input,
  output: action.output,
  rights: rightsOf(action).map((right) => ({ name: right, title: rights[right]?.title.en ?? right })),
})
const startFacts = (start: StartDescription) => ({ version: start.version, title: start.title.en, input: start.input, output: start.output })

export const factsOf = (app: AppDescription): AppFacts => ({
  name: app.name,
  access: app.sign_in.consent ? ['itself', 'person'] : ['itself'],
  actions: Object.fromEntries(Object.entries(app.actions).map(([id, action]) => [id, [action, ...(app.older?.[id] ?? [])].map((one) => actionFacts(one, app.rights))])),
  starts: Object.fromEntries(Object.entries(app.starts ?? {}).map(([id, start]) => [id, [startFacts(start)]])),
})
