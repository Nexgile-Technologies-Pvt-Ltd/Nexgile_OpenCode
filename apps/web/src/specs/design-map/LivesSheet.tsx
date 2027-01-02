/**
 * What stands behind one feature on the map (DGN-4, `?sheet=lives:<tab>:<feature>`): its flags, work, tests, designs and lines of code, and of everything below it.
 * And the same of a box for somebody with a role on a part of the project, who cannot open its text (`?sheet=box:<tab>:<box>`).
 */
import { useTranslation } from 'react-i18next'
import type { DesignMapBox, FeatureOfDesigns, SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SideSheet } from '../components/SideSheet'
import { openSheet, type SheetRef } from '../components/sheet-address'
import { featurePath } from '../paths'
import { AboutCode, AboutDesigns, AboutFeatures, AboutFlags, AboutTests, AboutWork, WithAbout } from './AboutLists'
import { boxSheet, LIVES_TABS, livesSheet, PART_TABS, type BoxTab, type LivesTab } from './map-address'
import { openWords } from './map-feature-words'
import { featuresOn, type MapFeatureIndex } from './map-features'
import { KIND_KEYS } from './map-words'
import type { ReadAbout } from './useMapFeatures'

type Tab = LivesTab | 'features'
const TAB_KEYS: Readonly<Record<Tab, string>> = { features: 'specs.designMap.box.features', flags: 'specs.designMap.box.flags', work: 'specs.designMap.box.work', tests: 'specs.designMap.box.tests', design: 'specs.designMap.box.design', code: 'specs.designMap.box.code' }

interface Shared {
  org: CurrentOrg
  project: SpecProjectDetail
  sheet: SheetRef
  /** Null while they are read. */
  index: MapFeatureIndex | null
  read: ReadAbout
  isReading: boolean
}

function Tabs<T extends Tab>({ tabs, tab, onTab }: { tabs: readonly T[]; tab: T; onTab(tab: T): void }) {
  const { t } = useTranslation()
  return (
    <div className="map-switch box-tabs" role="group" aria-label={t('specs.designMap.box.tabs')}>
      {tabs.map((one) => <button key={one} type="button" aria-pressed={tab === one} onClick={() => onTab(one)} data-lives-show={one}>{t(TAB_KEYS[one])}</button>)}
    </div>
  )
}

export function LivesSheet({ org, project, sheet, feature: id, tab: asked, index, read, isReading, tabs = LIVES_TABS, designs = [] }: Shared & { feature: string; tab: LivesTab; tabs?: readonly LivesTab[]; /** The features in the tree of the designs, with the place of each. */ designs?: readonly FeatureOfDesigns[] }) {
  const { t } = useTranslation()
  const feature = index?.byId.get(id)
  if (!index || !feature) return <SideSheet sheet={sheet} makesRoom title="" is={!index && isReading ? 'loading' : 'missing'} />
  const at = { orgSlug: org.slug, projectKey: project.key }
  const tab = tabs.includes(asked) ? asked : tabs[0]!
  const place = designs.find((d) => d.featureId === id && d.isPlace)
  return (
    <SideSheet sheet={sheet} makesRoom title={<span title={feature.title} dir="auto">{feature.title}</span>} openFull={featurePath(org.slug, project.key, feature.name)} is="ready">
      <div className="box-sheet" data-lives-sheet={feature.name} data-lives-tab={tab}>
        <header><p className="box-sheet-kind">{openWords(t, feature)}</p></header>
        <Tabs tabs={tabs} tab={tab} onTab={(one) => openSheet(livesSheet(id, one))} />
        <WithAbout read={read}>
          {(about) => (
            <>
              {tab === 'flags' && <AboutFlags about={about} index={index} at={at} />}
              {tab === 'work' && <AboutWork about={about} at={at} />}
              {tab === 'tests' && <AboutTests about={about} at={at} />}
              {tab === 'design' && <AboutDesigns about={about} at={at} place={place?.name ? { name: place.name, title: place.title } : null} />}
              {tab === 'code' && <AboutCode about={about} index={index} isOfOne={(index.below.get(id) ?? []).length === 0} />}
            </>
          )}
        </WithAbout>
      </div>
    </SideSheet>
  )
}

/** `box` null: there is none, or it is not theirs. */
export function PartSheet({ org, project, sheet, box, tab: asked, index, read, isReading, onLook }: Shared & { box: DesignMapBox | null; tab: BoxTab; onLook(feature: string): void }) {
  const { t } = useTranslation()
  if (!index || !box) return <SideSheet sheet={sheet} makesRoom title="" is={!index && isReading ? 'loading' : 'missing'} />
  const at = { orgSlug: org.slug, projectKey: project.key }
  const tab = PART_TABS.find((one) => one === asked) ?? 'features'
  return (
    <SideSheet sheet={sheet} makesRoom title={<span title={box.name} dir="auto">{box.name}</span>} is="ready">
      <div className="box-sheet" data-part-sheet={box.name} data-lives-tab={tab}>
        <header><p className="box-sheet-kind">{t(KIND_KEYS[box.kind])}</p></header>
        <Tabs tabs={PART_TABS} tab={tab} onTab={(one) => openSheet(boxSheet(box.id, one))} />
        {tab === 'features' ? <AboutFeatures features={featuresOn(index, [box.id])} onLook={onLook} /> : (
          <WithAbout read={read}>{(about) => (tab === 'flags' ? <AboutFlags about={about} index={index} at={at} /> : tab === 'work' ? <AboutWork about={about} at={at} /> : <AboutTests about={about} at={at} />)}</WithAbout>
        )}
      </div>
    </SideSheet>
  )
}
