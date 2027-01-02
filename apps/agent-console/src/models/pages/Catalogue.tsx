/** `areas/<area>/models/choose` and the pages below it: the list of all models, up to four beside each other, and one with everything that is known of it (docs/agents/models.md). */
import { withLateTexts } from '../../i18n/index.ts'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown, useAnswer, usePlace } from '../../state/console.tsx'
import { type Catalogue as Known, EVERY_CATALOGUE_MS } from '../catalogue.ts'
import type { ModelsOfArea } from '../draft.ts'
import type { FactsSettings } from './FactsDialogs.tsx'

const LIST = { path: 'models/choose/list', load: async () => (await withLateTexts(import('./AllModels.tsx'), 'changes', 'inbox.field', 'models', 'models.choose', 'models.facts', 'models.goesTo', 'models.kind', 'setting', 'unsure')).AllModels }
const COMPARE = { path: 'models/choose/compare', load: async () => (await withLateTexts(import('./ComparedModels.tsx'), 'agents.stop', 'agents.stop.covers', 'changes', 'inbox.field', 'models', 'models.choose', 'models.goesTo', 'models.kind', 'models.try')).ComparedModels }
const ONE = { path: 'models/choose/one', load: async () => (await withLateTexts(import('./OneOfCatalogue.tsx'), 'agents.stop', 'agents.stop.covers', 'changes', 'inbox.field', 'models', 'models.choose', 'models.facts', 'models.goesTo', 'models.kind', 'models.try', 'setting', 'unsure')).OneOfCatalogue }

export interface PartOfCatalogue extends Pick<ConsolePageProps, 'area' | 'me'> {
  known: Shown<Known>
  /** Null: this person changes no role, or it is not known yet. */
  list: ModelsOfArea | null
  /** Null: this person writes nothing down here. */
  settings: FactsSettings | null
}

const mayChange = (area: AreaOfMe): boolean => isHere({ feature: 'settings' }, area) && maySee({ needs: 'settings.set' }, area.roles)

export function CataloguePages({ area, me, rest: [, part] }: ConsolePageProps) {
  usePlace()
  const known = useAnswer('models.catalogue', { params: { area: area.id } }, { every: EVERY_CATALOGUE_MS })
  const props = { area, me, known, list: null, settings: null, part }
  return mayChange(area) ? <WithSettings {...props} /> : <Part {...props} />
}

/** Whoever chooses a model or writes something down has to name the newest change of what they change. */
function WithSettings(props: PartOfCatalogue & { part: string | undefined }) {
  const { area, me, known } = props
  const roles = useAnswer('models.list', { params: { area: area.id } })
  const { known: ofSettings, settings, shared } = useSettings(area, me, () => {
    void known.refresh()
    void roles.refresh()
  })
  return <Part {...props} list={roles.data ?? null} settings={ofSettings.data && known.data?.canChange ? { ...shared, area, settings } : null} />
}

const Part = ({ part, ...props }: PartOfCatalogue & { part: string | undefined }) => <OpenPage key={part ?? ''} page={part === 'compare' ? COMPARE : part === 'one' ? ONE : LIST} {...props} />
