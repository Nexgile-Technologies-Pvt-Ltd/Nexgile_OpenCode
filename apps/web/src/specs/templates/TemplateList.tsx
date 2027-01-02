/**
 * The templates of one kind, or of all: a list in groups with an "Edited" mark on the ones the project (or its
 * organisation) changed, and the open one in a Markdown box with Save, Discard changes and Reset to built-in, which asks
 * again first (DOC-5). One template alone has no list beside it (DPH-2's tabs).
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { TemplateGroupName, TemplateSummary, TemplateTypeName } from '@nexgile/platform-client'
import { Blocks, FileText, Layers3, ListTodo, Palette } from 'lucide-react'
import { relativeTime } from '../../cloud/agents/relative-time'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { pasteMarkdown } from '../markdown-paste'
import type { OpenTemplate } from './use-template'

export const TEMPLATE_GROUP_KEYS: Record<TemplateGroupName, string> = {
  spec: 'specs.project.templates.group.spec',
  feature: 'specs.project.templates.group.feature',
  product: 'specs.project.templates.group.product',
  design: 'specs.project.templates.group.design',
  work_item: 'specs.project.templates.group.workItem',
}

const TEMPLATE_GROUP_ICONS = { spec: FileText, feature: Blocks, product: Layers3, design: Palette, work_item: ListTodo } satisfies Record<TemplateGroupName, typeof FileText>
// The template list uses a white surface in light mode.
// eslint-disable-next-line craft-styles/no-raw-palette-colors
const TEMPLATE_LIST_SURFACE = 'bg-white dark:bg-raised'

export const TEMPLATE_TYPE_KEYS: Record<TemplateTypeName, string> = {
  'spec-requirements': 'specs.project.templates.type.specRequirements',
  'spec-design': 'specs.project.templates.type.specDesign',
  'spec-design-high-level': 'specs.project.templates.type.specDesignHighLevel',
  'spec-design-low-level': 'specs.project.templates.type.specDesignLowLevel',
  'spec-tasks': 'specs.project.templates.type.specTasks',
  'spec-bugfix': 'specs.project.templates.type.specBugfix',
  'spec-bugfix-design': 'specs.project.templates.type.specBugfixDesign',
  'spec-bugfix-tasks': 'specs.project.templates.type.specBugfixTasks',
  'spec-migration-requirements': 'specs.project.templates.type.specMigrationRequirements',
  'spec-ai-requirements': 'specs.project.templates.type.specAiRequirements',
  'spec-migration-design': 'specs.project.templates.type.specMigrationDesign',
  'spec-migration-tasks': 'specs.project.templates.type.specMigrationTasks',
  'steering-product': 'specs.project.templates.type.steeringProduct',
  'steering-tech': 'specs.project.templates.type.steeringTech',
  'steering-structure': 'specs.project.templates.type.steeringStructure',
  'product-problem': 'specs.project.templates.type.productProblem',
  'product-users': 'specs.project.templates.type.productUsers',
  'product-measures': 'specs.project.templates.type.productMeasures',
  'product-constraints': 'specs.project.templates.type.productConstraints',
  'system-design-overview': 'specs.project.templates.type.systemDesignOverview',
  'system-design-service': 'specs.project.templates.type.systemDesignService',
  'system-design-module': 'specs.project.templates.type.systemDesignModule',
  'system-design-decision': 'specs.project.templates.type.systemDesignDecision',
  'system-design-feature': 'specs.project.templates.type.systemDesignFeature',
  'work-item': 'specs.project.templates.type.workItem',
  feature: 'specs.project.templates.type.feature',
}

export function TemplateList({ template, selected, onSelect, shows }: { template: OpenTemplate; selected: TemplateTypeName; onSelect(type: TemplateTypeName): void; /** The groups it holds; every group without it. */ shows?: readonly TemplateGroupName[] }) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const { scope, draftKey, editable, list, detail, loadDetail, current, text, tooLong, dirty, bytes, limit, drafts, edit, discard, save, reset, busy, problem, saved, confirmReset, setConfirmReset } = template
  const groups: Array<{ group: TemplateGroupName; items: TemplateSummary[] }> = []
  if (list.status === 'ready') {
    for (const item of list.value) {
      if (shows && !shows.includes(item.group)) continue
      const last = groups[groups.length - 1]
      if (last && last.group === item.group) last.items.push(item)
      else groups.push({ group: item.group, items: [item] })
    }
  }

  // a kind with one template has nothing to choose from
  const alone = shows !== undefined && shows.every(group => group === 'work_item')
  const label = t(TEMPLATE_TYPE_KEYS[selected])
  const updated = current?.updatedAt ? relativeTime(current.updatedAt, serverNow(), i18n.language || 'en') : null

  return (
    <div className={`grid min-w-0 rounded-xl border border-border bg-raised @3xl:h-[clamp(25rem,calc(100dvh-12rem),40rem)] @3xl:grid-rows-[minmax(0,1fr)] ${alone ? '' : '@3xl:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] @5xl:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]'}`}>
      {!alone && <nav aria-label={t('specs.project.templates.listLabel')} className={`${TEMPLATE_LIST_SURFACE} flex max-h-52 min-h-0 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-t-xl border-b border-border scroll-pt-16 [scrollbar-width:thin] @3xl:max-h-none @3xl:rounded-e-none @3xl:rounded-ss-xl @3xl:rounded-es-xl @3xl:border-e @3xl:border-b-0`} data-template-list="">
        {list.status === 'loading' && <div className="p-3"><SkeletonRows rows={6} /></div>}
        {groups.map(({ group, items }) => {
          const Icon = TEMPLATE_GROUP_ICONS[group]
          return (
            <div key={group} className="min-w-0 bg-inherit">
              <h3 className="sticky top-0 z-10 flex items-center gap-2.5 bg-inherit px-3 py-2.5 text-label-sm font-semibold text-foreground">
                <span className="grid size-6 shrink-0 place-items-center rounded-md bg-sunken text-secondary">
                  <Icon aria-hidden="true" className="size-3.5" />
                </span>
                <span className="min-w-0 wrap-anywhere">{t(TEMPLATE_GROUP_KEYS[group])}</span>
              </h3>
              <ul className="space-y-0.5 px-2 pb-2.5">
                {items.map(item => {
                  const unsaved = Object.hasOwn(drafts, `${scope}:${item.type}`)
                  return (
                    <li key={item.type}>
                      <button
                        type="button"
                        onClick={() => onSelect(item.type)}
                        aria-current={item.type === selected ? 'true' : undefined}
                        data-template-type={item.type}
                        data-template-customised={item.customised ? '' : undefined}
                        className={`flex min-h-8 w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md py-1.5 ps-[2.375rem] pe-2 text-start text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${item.type === selected ? 'bg-accent-tint font-semibold text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
                      >
                        <span className="min-w-0 wrap-anywhere">{t(TEMPLATE_TYPE_KEYS[item.type])}</span>
                        {(unsaved || item.customised) && (
                          <span className="flex flex-wrap gap-1">
                            {unsaved && <span className="rounded bg-info/10 px-1.5 text-label-sm text-foreground">{t('specs.project.templates.unsaved')}</span>}
                            {item.customised && <span className="rounded bg-accent/15 px-1.5 text-label-sm text-foreground">{t('specs.project.templates.edited')}</span>}
                          </span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </nav>}

      <div className="flex min-h-0 min-w-0 flex-col" data-template-editor={selected}>
        {(detail.status === 'loading' || (detail.status === 'ready' && !current)) && <div className="p-4"><SkeletonRows rows={6} /></div>}
        {detail.status === 'error' && <div className="p-4"><SpecsProblemNotice problem={detail.problem} onRetry={() => void loadDetail()} /></div>}
        {current && (
          <>
            <header className="flex shrink-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 @3xl:px-5">
              <label htmlFor={`${id}-text`} className="text-label-lg font-semibold tracking-tight">{t('specs.project.templates.editorLabel', { name: label })}</label>
              <p id={`${id}-state`} className="text-label-sm text-muted-foreground" data-template-state={current.customised ? 'customised' : 'built-in'}>
                {current.customised ? (updated ? t('specs.project.templates.editedWhen', { when: updated }) : t('specs.project.templates.editedState')) : t('specs.project.templates.builtInState')}
              </p>
            </header>
            {!editable && <div className="px-4 pt-3 @3xl:px-5"><Notice tone="info">{who(scope === 'org' ? 'specs.project.templates.readOnlyOrg' : 'specs.project.templates.readOnly')}</Notice></div>}
            <textarea
              key={draftKey}
              id={`${id}-text`}
              rows={14}
              spellCheck={false}
              readOnly={!editable || busy === 'reset'}
              value={text}
              onChange={event => edit(event.target.value)}
              aria-describedby={`${id}-state ${id}-size`}
              aria-invalid={tooLong ? true : undefined}
              className={`min-w-0 resize-y border-y bg-background px-4 py-3 font-mono text-label-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent [scrollbar-width:thin] @3xl:min-h-0 @3xl:flex-1 @3xl:resize-none @3xl:px-5 ${tooLong ? 'ring-1 ring-inset ring-destructive' : ''}`}
              onPaste={pasteMarkdown}
              data-template-text=""
            />
            <div aria-live="polite" className="shrink-0 space-y-2 px-4 py-2 empty:py-0 @3xl:px-5">
              {saved === 'saved' && <Notice tone="info">{t(scope === 'org' ? 'specs.project.templates.savedOrg' : 'specs.project.templates.saved')}</Notice>}
              {saved === 'reset' && <Notice tone="info">{t('specs.project.templates.resetDone')}</Notice>}
              <SpecsProblemNotice problem={problem} />
            </div>
            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-b-xl bg-raised px-4 py-3 @3xl:rounded-s-none @3xl:rounded-ee-xl @3xl:px-5">
              {editable && (
                <div className="flex flex-wrap gap-2">
                  <PrimaryButton onClick={() => void save()} disabled={busy !== null || !dirty || tooLong} data-template-save="">
                    {busy === 'save' ? t('specs.project.templates.saving') : t('specs.project.templates.save')}
                  </PrimaryButton>
                  <SecondaryButton onClick={discard} disabled={busy !== null || !dirty} data-template-discard="">
                    {t('specs.project.templates.discard')}
                  </SecondaryButton>
                  {confirmReset ? (
                    <div className="flex flex-wrap gap-2" role="group" aria-label={t('specs.project.templates.resetConfirm')}>
                      <DangerButton onClick={() => void reset()} disabled={busy !== null} data-template-reset-confirm="">
                        {busy === 'reset' ? t('specs.project.templates.resetting') : t('specs.project.templates.resetConfirm')}
                      </DangerButton>
                      <SecondaryButton onClick={() => setConfirmReset(false)} disabled={busy !== null}>{t('specs.project.templates.cancel')}</SecondaryButton>
                    </div>
                  ) : (
                    <SecondaryButton onClick={() => setConfirmReset(true)} disabled={busy !== null || (!current.customised && !dirty)} data-template-reset="">
                      {t('specs.project.templates.reset')}
                    </SecondaryButton>
                  )}
                </div>
              )}
              <p id={`${id}-size`} className={`text-label-sm tabular-nums ${tooLong ? 'font-medium text-destructive' : 'text-muted-foreground'}`}>
                {tooLong
                  ? t('specs.project.templates.tooLong', { kb: Math.round(limit / 1024) })
                  : t('specs.project.templates.size', { kb: (Math.ceil(bytes / 102.4) / 10).toFixed(1), max: Math.round(limit / 1024) })}
              </p>
              {confirmReset && <p className="w-full text-label-sm text-muted-foreground">{t('specs.project.templates.resetHint')}</p>}
            </footer>
          </>
        )}
      </div>
    </div>
  )
}
