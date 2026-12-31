/** `areas/<area>/models`: the roles with their models and the providers behind them, and below it every model that somebody can choose (docs/agents/models.md). Each has its own files, so that a start with one of them stays small. */
import { withLateTexts } from '../i18n/index.ts'
import { CATALOGUE } from '../models/catalogue.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import type { ConsolePageProps } from './index.ts'

const ROLES = { path: 'models/roles', load: async () => (await withLateTexts(import('../models/pages/RolesAndProviders.tsx'), 'agents.stop', 'changes', 'connect', 'connect.field', 'inbox.problem', 'models', 'models.goesTo', 'proofs.last')).RolesAndProviders }
const CHOOSE = { path: 'models/choose', load: async () => (await import('../models/pages/Catalogue.tsx')).CataloguePages }

export const Models = (props: ConsolePageProps) => (props.rest[0] === CATALOGUE ? <OpenPage key={CHOOSE.path} page={CHOOSE} {...props} /> : <OpenPage key={ROLES.path} page={ROLES} {...props} />)
