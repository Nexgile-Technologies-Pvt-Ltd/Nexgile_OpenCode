/**
 * The cases of the open page for everything on it that says them (DPH-6): the line in its bar, and the panel Depth. Read once for the page, laid
 * over the text as it is typed (`model.ts`), and read again when the server tells of a change: of this text, of a case, or of the project's list.
 *
 * Nothing is asked while `specs.full_depth` is off, or for a page whose requirements go through no cases. When the numbers cannot be read there is
 * no line and no panel, and nothing red: the page is as useful as it was. They are asked for again within seconds, and come with the next change.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Editor } from '@tiptap/core'
import type { DocumentCaseStates, PlatformClient, PutCaseStateBody } from '@nexgile/platform-client'
import { casedRequirementsOf, hasCases, type CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { codeOf } from '../../shell/errors'
import { useSetFlag } from '../../shell/flags'
import { serializedDoc } from '../checks/serialized'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { LONG_BLOCKS, whenIdle } from '../editor/when-idle'
import { onProjectEvent } from '../versions/store'
import { pageCases, type PageCases, type RequirementCases } from './model'
import { isNotStored, whenStored } from './when-stored'

export type CasesClient = Pick<PlatformClient, 'call'>

/** The wait after the last change of the text before it is read, as long as the checks' (`CHECKS_DEBOUNCE_MS`): both read it once. */
export const READ_TEXT_MS = 400
/** The longest wait while somebody types on: two seconds after a change the line is right, for everybody. */
const READ_TEXT_AT_MOST_MS = 1_200
/** One press can tell of several changes. */
const SETTLE_MS = 150
/** While people type, the server tells of the text every few seconds. */
const GAP_MS = 1_000
/** A page whose project tells nothing, such as one that is only shared. */
const AGAIN_MS = 60_000
/** Numbers that could not be read the first time: the panel is missing without a word until then. Each wait is four times the one before, a minute at most. */
export const FIRST_AGAIN_MS = 3_000

/** What is sent about a case: `state` null takes back what was said. */
export type SaidOfCase = Pick<PutCaseStateBody, 'state' | 'reason' | 'threadId'>

export interface OpenPageCases extends PageCases {
  /** Says something about a case. Answers the key of a sentence when it did not work, and then nothing changed. */
  say(requirement: RequirementCases, caseId: string, said: SaidOfCase): Promise<string | null>
}

/** Whether what happened may change a number of this page. */
export function changesCases({ documentId, verb }: Pick<ProjectEvent, 'documentId' | 'verb'>, page: string): boolean {
  if (verb.startsWith('specs.requirement_cases.')) return true
  return documentId === page && (verb.startsWith('specs.requirement_case.') || verb.startsWith('specs.document.'))
}

const PROBLEMS: Readonly<Record<string, string>> = { stale_revision: 'specs.depth.problem.changed', forbidden: 'specs.depth.problem.rights', feature_disabled: 'specs.depth.problem.off', not_found: 'specs.depth.problem.changed' }
export const sayProblem = (error: unknown): string => (isNotStored(error) ? 'specs.depth.problem.unsaved' : (PROBLEMS[codeOf(error) ?? ''] ?? 'specs.depth.problem.failed'))

const Context = createContext<OpenPageCases | null>(null)
/** The cases of the page around; null where it has none, while they are off, and until they are known. */
export const usePageCases = (): OpenPageCases | null => useContext(Context)

const ComingContext = createContext(false)
/** Whether the cases of the page around are on their way: what shows them keeps its place (`packages/ui/src/lib/from-above.ts`). */
export const useCasesCome = (): boolean => useContext(ComingContext)

/** Whether the page can have cases, before it is known which. A guest asks for no switch of the organisation: the answer itself says that they are off. */
export function useMayHaveCases(ctx: Pick<SpecDocumentContext, 'guest' | 'orgId' | 'kind'>): boolean {
  const isSwitchedOn = useSetFlag('specs.full_depth', ctx.guest ? null : ctx.orgId)
  return (ctx.guest === true || isSwitchedOn) && hasCases(ctx.kind)
}

/** Around everything that belongs to one document. Only who asks with `usePageCases` is drawn again with a new number. `editor`: once it holds the text. */
export function PageCasesProvider({ client, ctx, editor, children }: { client: CasesClient; ctx: SpecDocumentContext; editor: Editor | null; children: ReactNode }) {
  const isOn = useMayHaveCases(ctx)
  const said = useSaidCases(client, isOn ? { orgId: ctx.orgId, documentId: ctx.documentId, projectId: eventsProjectOf(ctx) } : null)
  const { states, set, again } = said
  // the text is laid over what the server knows: it is not read before that is there, nor where the cases are off
  const live = useRequirementsOfText(states?.enabled ? editor : null, ctx.kind)
  const { orgId, documentId } = ctx
  const say = useCallback(
    async (requirement: RequirementCases, caseId: string, body: SaidOfCase): Promise<string | null> => {
      const shown = requirement.cases.find((one) => one.id === caseId)
      try {
        const answer = await whenStored(() => client.call('specs.caseStates.put', { params: { orgId, documentId, caseId }, body: { ...body, requirement: requirement.saved ?? { anchor: requirement.anchor, title: requirement.title.slice(0, 1_000) }, from: shown?.at ?? null } }))
        set((before) => before && { ...before, requirements: [...before.requirements.filter((one) => one.anchor !== answer.anchor), answer] })
        return null
      } catch (error) {
        if (codeOf(error) === 'stale_revision' || codeOf(error) === 'not_found') again()
        return sayProblem(error)
      }
    },
    [client, orgId, documentId, set, again],
  )
  const value = useMemo((): OpenPageCases | null => (states?.enabled ? { ...pageCases(states, live), say } : null), [states, live, say])
  // a page that the server knows no requirement of may have some in its text
  const isTextToCome = states?.enabled === true && states.requirements.length === 0 && live === null
  return (
    <ComingContext.Provider value={isOn && (states === null || isTextToCome)}>
      <Context.Provider value={value}>{children}</Context.Provider>
    </ComingContext.Provider>
  )
}

/** What the server knows, kept fresh. */
function useSaidCases(client: CasesClient, page: { orgId: string; documentId: string; projectId: string | null } | null) {
  const [read, setRead] = useState<{ of: string; states: DocumentCaseStates } | null>(null)
  const { orgId, documentId, projectId } = page ?? { orgId: '', documentId: '', projectId: null }
  const wanted = useRef<() => void>(() => {})
  /** Counts what was read and what was said here: a slow answer does not take the place of a newer one. */
  const turn = useRef(0)
  useEffect(() => {
    if (documentId === '') return
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastAt = 0
    let isGone = false
    let isKnown = false
    let missed = 0
    // beside `timer`: what happens meanwhile does not wait for it
    let later: ReturnType<typeof setTimeout> | null = null
    const load = async () => {
      timer = null
      if (later) clearTimeout(later)
      later = null
      lastAt = Date.now()
      const mine = ++turn.current
      try {
        const states = await client.call('specs.caseStates.get', { params: { orgId, documentId } })
        isKnown = true
        if (!isGone && mine === turn.current) setRead({ of: documentId, states })
      } catch {
        // what is known stays; the next change, or the next look at the page, asks again
        if (!isGone && !isKnown) later ??= setTimeout(() => void load(), Math.min(AGAIN_MS, FIRST_AGAIN_MS * 4 ** missed++))
      }
    }
    const soon = () => {
      timer ??= setTimeout(() => void load(), Math.max(SETTLE_MS, lastAt + GAP_MS - Date.now()))
    }
    wanted.current = soon
    void load()
    let wasDropped = false
    const stop = projectId === null ? null : onProjectEvent(orgId, projectId, (event) => changesCases(event, documentId) && soon(), undefined, (status) => {
      if (status === 'reconnecting') wasDropped = true
      else if (status === 'open' && wasDropped) {
        wasDropped = false
        soon()
      }
    })
    const look = () => document.visibilityState !== 'hidden' && soon()
    const every = setInterval(look, projectId === null ? AGAIN_MS : 5 * AGAIN_MS)
    document.addEventListener('visibilitychange', look)
    return () => {
      isGone = true
      stop?.()
      clearInterval(every)
      if (timer) clearTimeout(timer)
      if (later) clearTimeout(later)
      document.removeEventListener('visibilitychange', look)
      wanted.current = () => {}
    }
  }, [client, orgId, documentId, projectId])
  const set = useCallback((change: (before: DocumentCaseStates | null) => DocumentCaseStates | null) => {
    turn.current++
    setRead((before) => {
      const states = change(before?.states ?? null)
      return states && before ? { of: before.of, states } : before
    })
  }, [])
  const again = useCallback(() => wanted.current(), [])
  // one page's numbers never stand beside another one
  return { states: read && read.of === documentId ? read.states : null, set, again }
}

/** The requirements of the text on the screen, read a moment after each change; null while it is not there. */
function useRequirementsOfText(editor: Editor | null, kind: string): readonly CasedRequirement[] | null {
  const [read, setRead] = useState<{ of: Editor; requirements: readonly CasedRequirement[] } | null>(null)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let shown = ''
    let doc: Editor['state']['doc'] | null = null
    let changedAt = 0
    let took = 0
    const look = () => {
      timer = null
      if (editor.isDestroyed || editor.state.doc === doc) return
      doc = editor.state.doc
      const from = performance.now()
      const requirements = casedRequirementsOf(serializedDoc(doc).markdown, kind)
      took = performance.now() - from
      const reads = JSON.stringify(requirements.map(({ anchor, title, criteria }) => [anchor, title, criteria.map((c) => c.anchor)]))
      if (reads === shown) return
      shown = reads
      setRead({ of: editor, requirements })
    }
    const soon = () => {
      const now = performance.now()
      if (timer) clearTimeout(timer)
      else changedAt = now
      // a page that takes long to read is read less often: never more than a twentieth of the time
      timer = setTimeout(look, Math.max(0, Math.min(READ_TEXT_MS, changedAt + Math.max(READ_TEXT_AT_MOST_MS, took * 20) - now)))
    }
    // until a long text was read once, the numbers are the ones of the text that the server has
    let callOff: (() => void) | null = null
    if (editor.state.doc.childCount <= LONG_BLOCKS) look()
    else callOff = whenIdle([() => editor.isDestroyed || serializedDoc(editor.state.doc), look])
    editor.on('update', soon)
    return () => {
      editor.off('update', soon)
      callOff?.()
      if (timer) clearTimeout(timer)
    }
  }, [editor, kind])
  return read && read.of === editor ? read.requirements : null
}
