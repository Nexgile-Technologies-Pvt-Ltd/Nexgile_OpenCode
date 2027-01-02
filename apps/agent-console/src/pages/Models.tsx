/** `areas/<area>/models`: the roles with their models and the providers behind them, and below it every model that somebody can choose, the page that adds a provider, and the models of one (docs/agents/models.md). Each has its own files, so that a start with one of them stays small. */
import { withLateTexts } from '../i18n/index.ts'
import { CATALOGUE } from '../models/catalogue.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import type { ConsolePageProps } from './index.ts'

const ROLES = { path: 'models/roles', load: async () => (await withLateTexts(import('../models/pages/RolesAndProviders.tsx'), 'agents.stop', 'agents.stop.covers', 'changes', 'connect', 'models', 'models.goesTo', 'models.kind', 'models.levels', 'models.used', 'proofs.last', 'unsure')).RolesAndProviders }
const CHOOSE = { path: 'models/choose', load: async () => (await import('../models/pages/Catalogue.tsx')).CataloguePages }
const ADD = { path: 'models/add', load: async () => (await withLateTexts(import('../models/makers/AddMaker.tsx'), 'changes', 'connect', 'connect.field', 'models', 'models.goesTo', 'models.makers')).AddMaker }
const OF = { path: 'models/of', load: async () => (await withLateTexts(import('../models/makers/ModelsOf.tsx'), 'inbox.field', 'models', 'models.choose', 'models.goesTo', 'models.kind', 'models.makers')).ModelsOf }
const BELOW: Readonly<Record<string, typeof ROLES>> = { [CATALOGUE]: CHOOSE, add: ADD, of: OF }

export function Models(props: ConsolePageProps) {
  const [first] = props.rest
  const page = first !== undefined && Object.hasOwn(BELOW, first) ? BELOW[first]! : ROLES
  return <OpenPage key={page.path} page={page} {...props} />
}
