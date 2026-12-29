/**
 * The "Templates" tab of a project's settings (DOC-5): the text each kind of new document starts from. Every project
 * member reads them; project admins and owners edit one and save it, or reset it to the built-in text. Existing
 * documents never change. Organisation owners and admins also switch to the organisation's templates, which projects
 * created afterwards copy.
 *
 * The types are listed in groups (spec documents, product and steering documents, system design documents, work
 * items) with an "Edited" mark on the ones the project (or organisation) changed; the selected one opens in a Markdown
 * box with Save, Discard changes and Reset to built-in (which asks again first). Unsaved text is kept per type while
 * the tab is open, so moving between types loses nothing.
 *
 * GRN-9: the project's writing standard for requirements (`WritingStandardSettings`) sits above the list. SGN-3: the
 * organisation's Word template (`WordTemplateSettings`) sits under it.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_TEMPLATE_BYTES, TEMPLATE_TYPES, WORK_ITEM_LIMITS, type SpecProjectDetail, type TemplateDetail, type TemplateGroupName, type TemplateSummary, type TemplateTypeName } from '@nexgile/platform-client'
import { DESCRIPTION_PLACEHOLDER, PREFIX_PLACEHOLDER, TITLE_PLACEHOLDER } from '@nexgile/spec-model/template-render'
import { FileText, Layers3, ListTodo, Palette } from 'lucide-react'
import { relativeTime } from '../../cloud/agents/relative-time'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useStable } from '../../shell/use-stable'
import { settingsNow } from '../../settings/merge-settings'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedInTab } from '../hooks/useUnsaved'
import { pasteMarkdown } from '../markdown-paste'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { WordTemplateSettings } from './WordTemplateSettings'
import { WritingStandardSettings } from './WritingStandardSettings'
import { serverNow } from '../../server-clock'

/** Whose templates the tab shows: this project's, or the organisation's (owners and admins only). */
export type TemplateScope = 'project' | 'org'

export const TEMPLATE_GROUP_KEYS: Record<TemplateGroupName, string> = {
  spec: 'specs.project.templates.group.spec',
  product: 'specs.project.templates.group.product',
  design: 'specs.project.templates.group.design',
  work_item: 'specs.project.templates.group.workItem',
}

const TEMPLATE_GROUP_ICONS = { spec: FileText, product: Layers3, design: Palette, work_item: ListTodo } satisfies Record<TemplateGroupName, typeof FileText>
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
}

/** The largest template of a type in UTF-8 bytes (the server's limit: a work item's description section, else 256 KB). */
export function templateLimit(type: TemplateTypeName): number {
  return type === 'work-item' ? WORK_ITEM_LIMITS.sectionBytes : MAX_TEMPLATE_BYTES
}

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length

/** Whether the person may change the templates of a scope: project admins and owners, organisation owners and admins. */
export function canEditTemplates(scope: TemplateScope, org: Pick<CurrentOrg, 'role'>, project: Pick<SpecProjectDetail, 'allowed'>): boolean {
  return scope === 'org' ? org.role === 'owner' || org.role === 'admin' : projectAllows(project, 'project.manage')
}

type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; problem: SpecsProblem }

function problemOf(error: unknown, type: TemplateTypeName | null): SpecsProblem {
  if (codeOf(error) === 'limit_reached' && type) return { key: 'specs.project.templates.tooLong', values: { kb: Math.round(templateLimit(type) / 1024) } }
  return specsProblem(error)
}

/** Text typed and not saved, per project, for as long as the page lives: another page of the app and back does not lose it. */
const keptDrafts = new Map<string, Record<string, string>>()

export function keepTemplateDrafts(place: string, drafts: Record<string, string>): void {
  if (Object.keys(drafts).length > 0) keptDrafts.set(place, drafts)
  else keptDrafts.delete(place)
}

/** `updatedAt` of the template each unsaved text was made from (`<place>:<scope>:<type>`): somebody may save it meanwhile. */
const draftMadeFrom = new Map<string, string | null>()

/** The unsaved texts without the one of `key`; with `ifStill`, only while it is still that text (typing during a save stays). */
export function withoutDraft(all: Record<string, string>, key: string, ifStill?: string): Record<string, string> {
  if (!Object.hasOwn(all, key) || (ifStill !== undefined && all[key] !== ifStill)) return all
  return Object.fromEntries(Object.entries(all).filter(([k]) => k !== key))
}

/** The unsaved texts of a project (`scope:type`), and how to change them; the browser asks before it closes a page with some. */
export function useTemplateDrafts(place: string): [Record<string, string>, (change: (all: Record<string, string>) => Record<string, string>) => void] {
  const [drafts, setDrafts] = useState<Record<string, string>>(() => keptDrafts.get(place) ?? {})
  useEffect(() => keepTemplateDrafts(place, drafts), [drafts, place])
  useUnsavedInTab(Object.keys(drafts).length > 0)
  return [drafts, setDrafts]
}

export function TemplatesSettings({ org, project, client, onNotAllowed: tellNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const onNotAllowed = useStable(tellNotAllowed)
  const orgAdmin = org.role === 'owner' || org.role === 'admin'
  const [scope, setScope] = useState<TemplateScope>('project')
  const [list, setList] = useState<Loaded<TemplateSummary[]>>({ status: 'loading' })
  const [selected, setSelected] = useState<TemplateTypeName>(TEMPLATE_TYPES[0])
  /** The template on screen, with the scope and type it was read for (`scope:type`). */
  const [detail, setDetail] = useState<Loaded<TemplateDetail & { key: string }>>({ status: 'loading' })
  const place = `${org.orgId}:${project.id}`
  const [drafts, setDrafts] = useTemplateDrafts(place)
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [saved, setSaved] = useState<'saved' | 'reset' | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const round = useRef(0)
  const editable = canEditTemplates(scope, org, project)
  const draftKey = `${scope}:${selected}`
  /** The scope and type on screen now: a save or reset that ends after the person moved on leaves the screen alone. */
  const showing = useRef(draftKey)
  useEffect(() => {
    showing.current = draftKey
  }, [draftKey])

  const listParams = useCallback(() => (scope === 'org' ? { orgId: org.orgId } : { orgId: org.orgId, projectId: project.id }), [org.orgId, project.id, scope])

  const failed = useCallback(
    (error: unknown, type: TemplateTypeName | null) => {
      const found = problemOf(error, type)
      if (found.notAllowed) onNotAllowed()
      return found
    },
    [onNotAllowed],
  )

  /** The newest reading of the list: the answer for the place that was chosen before says nothing any more. */
  const listRound = useRef(0)
  const loadList = useCallback(async () => {
    const mine = ++listRound.current
    try {
      const answer = scope === 'org'
        ? await client.call('specs.orgTemplates.list', { params: { orgId: org.orgId } })
        : await client.call('specs.templates.list', { params: { orgId: org.orgId, projectId: project.id } })
      if (mine !== listRound.current) return
      setList({ status: 'ready', value: answer.items })
    } catch (error) {
      if (mine !== listRound.current) return
      const problem = failed(error, null)
      // what is on the screen stays when only a later read fails
      setList(now => (now.status === 'ready' ? now : { status: 'error', problem }))
    }
  }, [client, failed, org.orgId, project.id, scope])

  /** `quiet`: the editor stays on the screen meanwhile, for whoever is typing in it. */
  const loadDetail = useCallback(async (quiet = false) => {
    const mine = ++round.current
    if (!quiet) setDetail({ status: 'loading' })
    try {
      const answer = scope === 'org'
        ? await client.call('specs.orgTemplates.get', { params: { orgId: org.orgId, type: selected } })
        : await client.call('specs.templates.get', { params: { orgId: org.orgId, projectId: project.id, type: selected } })
      if (mine !== round.current) return
      setDetail({ status: 'ready', value: { ...answer, key: `${scope}:${selected}` } })
      // somebody else saved the very text that stands here unsaved
      if (quiet) setDrafts(all => withoutDraft(all, `${scope}:${selected}`, answer.markdown))
    } catch (error) {
      if (mine !== round.current) return
      const problem = failed(error, null)
      setDetail(now => (quiet && now.status === 'ready' ? now : { status: 'error', problem }))
    }
  }, [client, failed, org.orgId, project.id, scope, selected, setDrafts])

  useEffect(() => {
    setList({ status: 'loading' })
    void loadList()
  }, [loadList])

  useEffect(() => {
    setProblem(null)
    setSaved(null)
    setConfirmReset(false)
    void loadDetail()
  }, [loadDetail])

  // somebody else saved or reset a template: a text typed here stays, and saving it says that there is another one now
  useChangedSettings(org.orgId, project.id, ['specs.template.updated', 'specs.template.reset'], () => {
    void loadList()
    void loadDetail(true)
  })

  // only the text read for the scope and type on screen: never, for a moment, the last type's under the new name
  const current = detail.status === 'ready' && detail.value.key === draftKey ? detail.value : null
  const text = Object.hasOwn(drafts, draftKey) ? drafts[draftKey]! : (current?.markdown ?? '')
  const dirty = current !== null && text !== current.markdown
  const bytes = utf8Bytes(text)
  const limit = templateLimit(selected)
  const tooLong = bytes > limit

  function edit(next: string) {
    if (current && !Object.hasOwn(drafts, draftKey)) draftMadeFrom.set(`${place}:${draftKey}`, current.updatedAt)
    // the stored text typed again is nothing to save
    setDrafts(all => (next === current?.markdown ? withoutDraft(all, draftKey) : { ...all, [draftKey]: next }))
    setSaved(null)
    setProblem(null)
  }

  /** Drop the unsaved text of `key`; with `ifStill`, only while it is still that text (typing during a save stays). */
  function forgetDraft(key: string, ifStill?: string) {
    setDrafts(all => withoutDraft(all, key, ifStill))
  }

  /** The answer of a save or reset of `key`, which may no longer be the template on screen. */
  function applyAnswer(answer: TemplateDetail, key: string) {
    const sameScope = showing.current.split(':')[0] === key.split(':')[0]
    if (showing.current === key) setDetail({ status: 'ready', value: { ...answer, key } })
    if (sameScope) setList(state => (state.status === 'ready' ? { status: 'ready', value: state.value.map(item => (item.type === answer.type ? { type: answer.type, group: answer.group, customised: answer.customised, updatedAt: answer.updatedAt, updatedBy: answer.updatedBy } : item)) } : state))
  }

  async function save() {
    if (!current || busy || !dirty) return
    if (tooLong) return setProblem({ key: 'specs.project.templates.tooLong', values: { kb: Math.round(limit / 1024) } })
    const key = draftKey
    const updatedAt = draftMadeFrom.has(`${place}:${key}`) ? draftMadeFrom.get(`${place}:${key}`) ?? null : current.updatedAt
    setBusy('save')
    setProblem(null)
    setSaved(null)
    try {
      const answer = scope === 'org'
        ? await client.call('specs.orgTemplates.put', { params: { orgId: org.orgId, type: selected }, body: { markdown: text, updatedAt } })
        : await client.call('specs.templates.put', { params: { orgId: org.orgId, projectId: project.id, type: selected }, body: { markdown: text, updatedAt } })
      // what was typed during the save stays a draft, and is now a change of the text just saved
      draftMadeFrom.set(`${place}:${key}`, answer.updatedAt)
      applyAnswer(answer, key)
      forgetDraft(key, text)
      if (showing.current === key) setSaved('saved')
    } catch (error) {
      const now = settingsNow<{ updatedAt: string | null }>(error)
      if (now) {
        // the text stays, and Save replaces the other one once the person was told
        draftMadeFrom.set(`${place}:${key}`, now.updatedAt)
        if (showing.current === key) {
          await loadDetail()
          setProblem({ key: 'specs.project.templates.changedMeanwhile' })
        }
        void loadList()
        return
      }
      const found = failed(error, selected)
      if (showing.current === key) setProblem(found)
    } finally {
      setBusy(null)
    }
  }

  async function reset() {
    if (!current || busy) return
    const key = draftKey
    setBusy('reset')
    setProblem(null)
    setSaved(null)
    try {
      if (scope === 'org') await client.call('specs.orgTemplates.reset', { params: { orgId: org.orgId, type: selected } })
      else await client.call('specs.templates.reset', { params: { orgId: org.orgId, projectId: project.id, type: selected } })
      applyAnswer({ ...current, customised: false, markdown: current.builtIn, updatedAt: null, updatedBy: null }, key)
      forgetDraft(key)
      if (showing.current === key) {
        setConfirmReset(false)
        setSaved('reset')
      }
    } catch (error) {
      const found = failed(error, selected)
      if (showing.current === key) setProblem(found)
    } finally {
      setBusy(null)
    }
  }

  const groups: Array<{ group: TemplateGroupName; items: TemplateSummary[] }> = []
  if (list.status === 'ready') {
    for (const item of list.value) {
      const last = groups[groups.length - 1]
      if (last && last.group === item.group) last.items.push(item)
      else groups.push({ group: item.group, items: [item] })
    }
  }

  const label = t(TEMPLATE_TYPE_KEYS[selected])
  const updated = current?.updatedAt ? relativeTime(current.updatedAt, serverNow(), i18n.language || 'en') : null

  return (
    <div className="flex min-w-0 flex-col gap-5" data-templates-settings="" data-template-scope={scope}>
      <ProjectSettingsHeading title={t('specs.project.templates.title')} description={t('specs.project.templates.description')}>
        <p className="text-label-sm text-foreground/70" data-template-placeholders="">
          {t('specs.project.templates.placeholders', { titlePlaceholder: TITLE_PLACEHOLDER, descriptionPlaceholder: DESCRIPTION_PLACEHOLDER })}{' '}
          {t('specs.project.templates.prefixPlaceholder', { prefixPlaceholder: PREFIX_PLACEHOLDER })}
        </p>
      </ProjectSettingsHeading>

      {scope === 'project' && (
        <WritingStandardSettings
          orgId={org.orgId}
          project={project}
          client={client}
          onNotAllowed={onNotAllowed}
          // the built-in requirements template follows the standard: read it again when it is on screen
          onSaved={() => {
            if (showing.current === 'project:spec-requirements') void loadDetail(true)
          }}
        />
      )}

      {orgAdmin && (
        <fieldset className="flex min-w-0 flex-col gap-2" data-template-scope-picker="">
          <legend className="mb-1.5 text-label-sm font-semibold">{t('specs.project.templates.scope.label')}</legend>
          <div data-specs-segments="filter" className="flex w-fit max-w-full flex-wrap gap-1 border border-border bg-sunken">
            {(['project', 'org'] as const).map(value => (
              <label key={value} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 px-2.5 py-1.5 text-label-sm text-muted-foreground hover:bg-fill-hover has-[:checked]:bg-accent-tint has-[:checked]:font-medium has-[:checked]:text-accent">
                <input type="radio" name={`${id}-scope`} value={value} checked={scope === value} onChange={() => setScope(value)} disabled={busy !== null} className="size-4 shrink-0 accent-accent-solid" data-template-scope-option={value} />
                <span className="min-w-0 wrap-anywhere">{t(value === 'project' ? 'specs.project.templates.scope.project' : 'specs.project.templates.scope.org')}</span>
              </label>
            ))}
          </div>
          {scope === 'org' && <p className="text-label-sm text-foreground/70">{t('specs.project.templates.scope.orgHint')}</p>}
        </fieldset>
      )}

      {list.status === 'error' && <SpecsProblemNotice problem={list.problem} onRetry={() => void loadList()} />}
      <div className="grid min-w-0 rounded-xl border border-border bg-raised @3xl:h-[clamp(25rem,calc(100dvh-12rem),40rem)] @3xl:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] @3xl:grid-rows-[minmax(0,1fr)] @5xl:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <nav aria-label={t('specs.project.templates.listLabel')} className={`${TEMPLATE_LIST_SURFACE} flex max-h-52 min-h-0 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-t-xl border-b border-border scroll-pt-16 [scrollbar-width:thin] @3xl:max-h-none @3xl:rounded-e-none @3xl:rounded-ss-xl @3xl:rounded-es-xl @3xl:border-e @3xl:border-b-0`} data-template-list="">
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
                          onClick={() => setSelected(item.type)}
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
        </nav>

        <div className="flex min-h-0 min-w-0 flex-col" data-template-editor={selected}>
          {(detail.status === 'loading' || (detail.status === 'ready' && !current)) && <div className="p-4"><SkeletonRows rows={6} /></div>}
          {detail.status === 'error' && <div className="p-4"><SpecsProblemNotice problem={detail.problem} onRetry={() => void loadDetail()} /></div>}
          {current && (
            <>
              <header className="flex shrink-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3 @3xl:px-5">
                <label htmlFor={`${id}-text`} className="text-label-lg font-semibold tracking-tight">{t('specs.project.templates.editorLabel', { name: label })}</label>
                <p id={`${id}-state`} className="text-label-sm text-muted-foreground" data-template-state={current.customised ? 'customised' : 'built-in'}>
                  {current.customised ? (updated ? t('specs.project.templates.editedWhen', { when: updated }) : t('specs.project.templates.editedState')) : t('specs.project.templates.builtInState')}
                </p>
              </header>
              {!editable && <div className="px-4 pt-3 @3xl:px-5"><Notice tone="info">{t(scope === 'org' ? 'specs.project.templates.readOnlyOrg' : 'specs.project.templates.readOnly')}</Notice></div>}
              <textarea
                key={draftKey}
                id={`${id}-text`}
                rows={14}
                spellCheck={false}
                readOnly={!editable}
                value={text}
                onChange={event => edit(event.target.value)}
                aria-describedby={`${id}-state ${id}-size`}
                aria-invalid={tooLong ? true : undefined}
                className={`min-w-0 resize-y border-0 bg-background px-4 py-3 font-mono text-label-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent [scrollbar-width:thin] @3xl:min-h-0 @3xl:flex-1 @3xl:resize-none @3xl:px-5 ${tooLong ? 'ring-1 ring-inset ring-destructive' : ''}`}
                onPaste={pasteMarkdown}
                data-template-text=""
              />
              <div aria-live="polite" className="shrink-0 space-y-2 border-t border-border px-4 py-2 empty:border-0 empty:py-0 @3xl:px-5">
                {saved === 'saved' && <Notice tone="info">{t(scope === 'org' ? 'specs.project.templates.savedOrg' : 'specs.project.templates.saved')}</Notice>}
                {saved === 'reset' && <Notice tone="info">{t('specs.project.templates.resetDone')}</Notice>}
                <SpecsProblemNotice problem={problem} />
              </div>
              <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-border bg-raised px-4 py-3 @3xl:rounded-s-none @3xl:rounded-ee-xl @3xl:px-5">
                {editable && (
                  <div className="flex flex-wrap gap-2">
                    <PrimaryButton onClick={() => void save()} disabled={busy !== null || !dirty || tooLong} data-template-save="">
                      {busy === 'save' ? t('specs.project.templates.saving') : t('specs.project.templates.save')}
                    </PrimaryButton>
                    <SecondaryButton onClick={() => { forgetDraft(draftKey); setProblem(null) }} disabled={busy !== null || !dirty} data-template-discard="">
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

      <WordTemplateSettings org={org} client={client} />
    </div>
  )
}
