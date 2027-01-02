/**
 * The Templates page with a tab for each kind of page (DPH-2, behind `specs.full_depth`), in the order in which people
 * write them: the product's pages, a feature, a change, a design, a work item, a test.
 *
 * - The tab stands in the address (`?tab=feature`), so a link, Back and a reload open the same one. Arrow keys, Home and
 *   End move between the tabs.
 * - **Feature** has one page (`FeatureTemplateCard`). Beside it stand the cases that every requirement goes through
 *   (DPH-3, `RequirementCasesSettings`).
 * - A kind with several templates keeps their list beside the editor (`TemplateList`); the project's writing standard
 *   is on the Change tab, whose documents follow it.
 * - Tests have no template: their tab says what decides how test cases are written, and opens it.
 */
import { Fragment, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TemplateGroupName, TemplateTypeName } from '@nexgile/platform-client'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { OnItsWay, partCode, useOnDemand } from '../components/on-demand'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { skillPath, TEMPLATE_TABS, templatesPath, templateTabOf, testsPath, type TemplateTab } from '../paths'
import { CompactScopePicker } from './ScopePicker'
import type { RequirementCasesSettingsProps } from './RequirementCasesSettings'
import { TemplateList } from './TemplateList'
import { TemplatePlaceholders } from './TemplatePlaceholders'
import type { TemplatesSettingsProps } from './TemplatesSettings'
import { useTemplate, type OpenTemplate, type TemplateScope } from './use-template'
import { WordTemplateSettings } from './WordTemplateSettings'
import { WritingStandardSettings } from './WritingStandardSettings'

/** The editor of a page comes with the Feature tab, not with every page of the settings. */
const featureCard = partCode(() => import('./FeatureTemplateCard'))

function FeatureCard({ template }: { template: OpenTemplate }) {
  const part = useOnDemand(featureCard)
  return part.code ? <part.code.FeatureTemplateCard template={template} /> : <OnItsWay part={part} rows={8} />
}

/** What moves its rows comes with this tab too. */
const casesCard = partCode(() => import('./RequirementCasesSettings'))

function CasesCard(props: RequirementCasesSettingsProps) {
  const part = useOnDemand(casesCard)
  return part.code ? <part.code.RequirementCasesSettings {...props} /> : <OnItsWay part={part} rows={8} />
}

/** The kind of page behind each tab, and the template that is open first. Tests have none. */
export const TAB_TEMPLATES: Record<Exclude<TemplateTab, 'test'>, { group: TemplateGroupName; first: TemplateTypeName }> = {
  product: { group: 'product', first: 'steering-product' },
  feature: { group: 'feature', first: 'feature' },
  change: { group: 'spec', first: 'spec-requirements' },
  design: { group: 'design', first: 'system-design-overview' },
  'work-item': { group: 'work_item', first: 'work-item' },
}

export const TEMPLATE_TAB_KEYS: Record<TemplateTab, string> = {
  product: 'specs.project.templates.tabs.product',
  feature: 'specs.project.templates.tabs.feature',
  change: 'specs.project.templates.tabs.change',
  design: 'specs.project.templates.tabs.design',
  'work-item': 'specs.project.templates.tabs.workItem',
  test: 'specs.project.templates.tabs.test',
}

/** The skill that says how test cases are written. */
const TEST_CASES_SKILL = 'draft-test-cases'

export function TemplateTabs({ org, project, client, onNotAllowed }: TemplatesSettingsProps) {
  const { t } = useTranslation()
  const id = useId()
  const tab = templateTabOf(useShellSearch())
  const [scope, setScope] = useState<TemplateScope>('project')
  /** What was open on each tab: coming back to one finds it as it was. */
  const [opened, setOpened] = useState<Partial<Record<TemplateTab, TemplateTypeName>>>({})
  const kind = tab === 'test' ? null : TAB_TEMPLATES[tab]
  const selected = kind ? opened[tab] ?? kind.first : null
  const userId = useKnownSession().session?.user.id
  const template = useTemplate({ org, project, client, scope, selected, userId, onNotAllowed })
  const buttons = useRef<Partial<Record<TemplateTab, HTMLButtonElement | null>>>({})
  const unsaved = new Set(template.list.status === 'ready' ? template.list.value.filter(({ type }) => Object.hasOwn(template.drafts, `project:${type}`) || Object.hasOwn(template.drafts, `org:${type}`)).map(({ group }) => group) : [])

  function open(next: TemplateTab) {
    if (next !== tab) navigateShell(templatesPath(org.slug, project.key, next))
  }

  function onKey(event: KeyboardEvent) {
    const index = TEMPLATE_TABS.indexOf(tab)
    const count = TEMPLATE_TABS.length
    const next = { ArrowRight: (index + 1) % count, ArrowLeft: (index + count - 1) % count, Home: 0, End: count - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    open(TEMPLATE_TABS[next]!)
    buttons.current[TEMPLATE_TABS[next]!]?.focus()
  }

  return (
    <div className="flex min-w-0 flex-col gap-5" data-templates-settings="" data-template-scope={scope} data-template-tab-open={tab}>
      <ProjectSettingsHeading title={t('specs.project.templates.title')} description={t('specs.project.templates.intro')} />

      <div className="-my-2 flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div role="tablist" aria-label={t('specs.project.templates.tabs.label')} className="flex min-w-0 flex-wrap gap-1" data-template-tabs="">
          {TEMPLATE_TABS.map(one => (
            <button
              key={one}
              ref={element => { buttons.current[one] = element }}
              type="button"
              role="tab"
              id={`${id}-tab-${one}`}
              aria-selected={one === tab}
              aria-controls={`${id}-panel`}
              tabIndex={one === tab ? 0 : -1}
              onClick={() => open(one)}
              onKeyDown={onKey}
              className={`flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${one === tab ? 'bg-sunken text-foreground' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
              data-template-tab={one}
            >
              {t(TEMPLATE_TAB_KEYS[one])}
              {one !== 'test' && unsaved.has(TAB_TEMPLATES[one].group) && <span className="rounded bg-info/10 px-1.5 font-normal text-foreground">{t('specs.project.templates.unsaved')}</span>}
            </button>
          ))}
        </div>
        {tab !== 'test' && <CompactScopePicker org={org} template={template} onScope={setScope} />}
      </div>

      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${tab}`} className="flex min-w-0 flex-col gap-5" data-template-panel={tab}>
        {tab === 'test' ? (
          <section className={`${PROJECT_SETTINGS_SECTION} flex flex-col items-start gap-3 text-label-sm`} data-template-tests="">
            <h3 className="text-label font-semibold">{t('specs.project.templates.tests.title')}</h3>
            <p className="max-w-prose">{t('specs.project.templates.tests.text')}</p>
            <ul className="flex flex-wrap gap-x-5 gap-y-2">
              <li><ShellLink href={skillPath(org.slug, project.key, TEST_CASES_SKILL)} className="rounded-sm underline underline-offset-2" data-template-tests-skill="">{t('specs.project.templates.tests.skill')}</ShellLink></li>
              <li><ShellLink href={testsPath(org.slug, project.key)} className="rounded-sm underline underline-offset-2">{t('specs.project.templates.tests.open')}</ShellLink></li>
            </ul>
          </section>
        ) : (
          <>
            {tab === 'change' && scope === 'project' && <WritingStandardSettings orgId={org.orgId} project={project} client={client} onNotAllowed={onNotAllowed} onSaved={template.followStandard} />}
            {scope === 'org' && <p className="text-label-sm text-foreground/70" data-template-scope-hint="">{t(tab === 'feature' ? 'specs.project.templates.feature.scopeHint' : 'specs.project.templates.scope.orgHint')}</p>}
            {tab === 'feature' ? (
              <div className="grid min-w-0 items-start gap-4 @5xl:grid-cols-2 @5xl:[&>:only-child]:col-span-2">
                <FeatureCard template={template} />
                <CasesCard org={org} project={project} client={client} scope={scope} onNotAllowed={onNotAllowed} />
              </div>
            ) : (
              // what one tab shows is new in the next one: below what waits there nobody has seen it
              <Fragment key={tab}>
                <TemplatePlaceholders withPrefix={tab === 'change'} />
                {template.list.status === 'error' && <SpecsProblemNotice problem={template.list.problem} onRetry={() => void template.loadList()} />}
                <TemplateList template={template} selected={selected!} onSelect={type => setOpened(all => ({ ...all, [tab]: type }))} shows={[kind!.group]} />
              </Fragment>
            )}
            {tab === 'product' && <WordTemplateSettings org={org} client={client} />}
          </>
        )}
      </div>
    </div>
  )
}
