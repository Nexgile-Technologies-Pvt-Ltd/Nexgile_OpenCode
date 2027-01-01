/**
 * The templates of a project or of its organisation, and the one that is open: read, edited, saved and taken back
 * (DOC-5). The Templates tab shows it as a list with a Markdown box, and the page of a feature as a page (DPH-2).
 *
 * Unsaved text is kept per type while the app is open, so another type, another tab of the page and another page lose
 * nothing. Somebody else's save meanwhile is said, and the text typed here stays until it is saved or discarded.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { FEATURE_TEMPLATE_MAX_BYTES, MAX_TEMPLATE_BYTES, memberAllows, type MemberStanding, type SpecProjectDetail, type TemplateDetail, type TemplateSummary, type TemplateTypeName, WORK_ITEM_LIMITS } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useStable } from '../../shell/use-stable'
import { settingsNow } from '../../settings/merge-settings'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedInTab } from '../hooks/useUnsaved'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { keepTemplates, readTemplates } from './kept-template'

/** Whose templates the tab shows: this project's, or the organisation's (owners and admins only). */
export type TemplateScope = 'project' | 'org'

/** The largest template of a type in UTF-8 bytes (the server's limit: a work item's description section, a feature's page, else 256 KB). */
export function templateLimit(type: TemplateTypeName): number {
  if (type === 'feature') return FEATURE_TEMPLATE_MAX_BYTES
  return type === 'work-item' ? WORK_ITEM_LIMITS.sectionBytes : MAX_TEMPLATE_BYTES
}

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length

/** Whether the person may change the templates of a scope: project admins and owners, organisation owners and admins. */
export function canEditTemplates(scope: TemplateScope, org: MemberStanding, project: Pick<SpecProjectDetail, 'allowed'>): boolean {
  return scope === 'org' ? memberAllows(org, 'specs.manage') : projectAllows(project, 'project.manage')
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

/** What the tab kept of the text of a feature through a reload or a new sign-in, with what it was made from. */
function broughtBack(place: string, owner: string): Record<string, string> {
  const kept = Object.entries(readTemplates(owner))
  for (const [key, { madeFrom }] of kept) draftMadeFrom.set(`${place}:${key}`, madeFrom)
  return Object.fromEntries(kept.map(([key, { text }]) => [key, text]))
}

/**
 * The unsaved texts of a project (`scope:type`), and how to change them; the browser asks before it closes a page with some. With `owner`,
 * the person in this project, the text of a feature is also kept with the tab (`kept-template.ts`).
 */
export function useTemplateDrafts(place: string, owner?: string): [Record<string, string>, (change: (all: Record<string, string>) => Record<string, string>) => void] {
  const [drafts, setDrafts] = useState<Record<string, string>>(() => keptDrafts.get(place) ?? (owner ? broughtBack(place, owner) : {}))
  useEffect(() => {
    keepTemplateDrafts(place, drafts)
    if (owner) keepTemplates(owner, Object.fromEntries(Object.entries(drafts).map(([key, text]) => [key, { text, madeFrom: draftMadeFrom.get(`${place}:${key}`) ?? null }])))
  }, [drafts, place, owner])
  useUnsavedInTab(Object.keys(drafts).length > 0)
  return [drafts, setDrafts]
}

export interface TemplatesOnScreen {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  scope: TemplateScope
  /** The template that is open; null while the page shows none. */
  selected: TemplateTypeName | null
  /** The person, while the page of a feature is among the templates: their unsaved text of it waits for them. */
  userId?: string | undefined
  onNotAllowed(): void
}

export type OpenTemplate = ReturnType<typeof useTemplate>

/** The list of templates and the one that is open, with everything a person does to it. */
export function useTemplate({ org, project, client, scope, selected, userId, onNotAllowed: tellNotAllowed }: TemplatesOnScreen) {
  const onNotAllowed = useStable(tellNotAllowed)
  const [list, setList] = useState<Loaded<TemplateSummary[]>>({ status: 'loading' })
  /** The template on screen, with the scope and type it was read for (`scope:type`). */
  const [detail, setDetail] = useState<Loaded<TemplateDetail & { key: string }>>({ status: 'loading' })
  const place = `${org.orgId}:${project.id}`
  const [drafts, setDrafts] = useTemplateDrafts(place, userId ? `${userId}.${place}` : undefined)
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [saved, setSaved] = useState<'saved' | 'reset' | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const round = useRef(0)
  const editable = canEditTemplates(scope, org, project)
  const draftKey = `${scope}:${selected ?? ''}`
  /** The scope and type on screen now: a save or reset that ends after the person moved on leaves the screen alone. */
  const showing = useRef(draftKey)
  useEffect(() => {
    showing.current = draftKey
  }, [draftKey])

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

  /**
   * `quiet`: the editor stays on the screen meanwhile, for whoever is typing in it. What was read is given back also when a newer reading
   * overtook it: that one shows it, and whoever asked still has their answer.
   */
  const loadDetail = useCallback(async (quiet = false): Promise<TemplateDetail | undefined> => {
    const mine = ++round.current
    if (!selected) return
    if (!quiet) setDetail({ status: 'loading' })
    try {
      const answer = scope === 'org'
        ? await client.call('specs.orgTemplates.get', { params: { orgId: org.orgId, type: selected } })
        : await client.call('specs.templates.get', { params: { orgId: org.orgId, projectId: project.id, type: selected } })
      if (mine !== round.current) return answer
      setDetail({ status: 'ready', value: { ...answer, key: `${scope}:${selected}` } })
      // the very text that stands here unsaved is stored: somebody else saved it, or this page did while the person was on another one
      setDrafts(all => withoutDraft(all, `${scope}:${selected}`, answer.markdown))
      return answer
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
    const seen = detail.status === 'ready' ? detail.value.updatedAt : null
    void loadDetail(true).then(now => {
      // the question was about the text before: whoever still wants ours back reads this one first
      if (!confirmReset || !userId || !now || now.updatedAt === seen || now.updatedBy === userId || showing.current !== draftKey) return
      setConfirmReset(false)
      setProblem({ key: 'specs.project.templates.notTakenBack' })
    })
  })

  // only the text read for the scope and type on screen: never, for a moment, the last type's under the new name
  const current = detail.status === 'ready' && detail.value.key === draftKey ? detail.value : null
  const text = Object.hasOwn(drafts, draftKey) ? drafts[draftKey]! : (current?.markdown ?? '')
  const dirty = current !== null && text !== current.markdown
  const bytes = utf8Bytes(text)
  const limit = selected ? templateLimit(selected) : MAX_TEMPLATE_BYTES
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
    if (!current || !selected || busy || !dirty) return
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
        void loadList()
        if (showing.current !== key) return
        // the very text stands there: it was saved the first time, and only the answer got lost
        const isOurs = (await loadDetail())?.markdown === text
        if (isOurs) forgetDraft(key, text)
        if (showing.current !== key) return
        if (isOurs) setSaved('saved')
        else setProblem({ key: 'specs.project.templates.changedMeanwhile' })
        return
      }
      const found = failed(error, selected)
      if (showing.current === key) setProblem(found)
    } finally {
      setBusy(null)
    }
  }

  async function reset() {
    if (!current || !selected || busy) return
    const key = draftKey
    setBusy('reset')
    setProblem(null)
    setSaved(null)
    try {
      const query = current.updatedAt === null ? {} : { updatedAt: current.updatedAt }
      if (scope === 'org') await client.call('specs.orgTemplates.reset', { params: { orgId: org.orgId, type: selected }, query })
      else await client.call('specs.templates.reset', { params: { orgId: org.orgId, projectId: project.id, type: selected }, query })
      applyAnswer({ ...current, customised: false, markdown: current.builtIn, updatedAt: null, updatedBy: null }, key)
      forgetDraft(key)
      if (showing.current === key) {
        setConfirmReset(false)
        setSaved('reset')
      }
    } catch (error) {
      if (settingsNow(error)) {
        // another text than the one on the screen: it is shown, and whoever still wants ours back presses again
        void loadList()
        if (showing.current !== key) return
        setConfirmReset(false)
        await loadDetail()
        setProblem({ key: 'specs.project.templates.notTakenBack' })
        return
      }
      const found = failed(error, selected)
      if (showing.current === key) setProblem(found)
    } finally {
      setBusy(null)
    }
  }

  /** Throw the text away that nobody has saved. */
  function discard() {
    forgetDraft(draftKey)
    setProblem(null)
  }

  /** The built-in text follows the project's writing standard: read it again when it is on the screen. */
  function followStandard() {
    if (showing.current === 'project:spec-requirements') void loadDetail(true)
  }

  return { scope, selected, draftKey, editable, list, loadList, detail, loadDetail, current, text, dirty, bytes, limit, tooLong, drafts, edit, discard, save, reset, busy, problem, saved, confirmReset, setConfirmReset, followStandard }
}
