/**
 * HLP-1: the six steps of one project, read once for the entry in the side menu and the drawer, and what the person does with them.
 *
 * - They are read when the person goes to another page, takes over what an agent wrote, and once a minute. While the drawer shows they are read when something changes in
 *   the project (its live events), and every four seconds, because not everything that ends a step is an event of the project (a file that
 *   was read, a run of Cowork that is over). A tab that nobody sees reads nothing, and reads at once when the person comes back.
 * - Whether the drawer is open is kept in this browser (`menu/menu-choices.ts`), so it is the same on every page, after a reload and in
 *   a second tab. It hides for a while where something else needs its room: the agent's drawer below 1680 px, a side sheet as long as that needs it.
 * - Beside a document it waits below 1680 px: the text and its panel come first, and the steps do not come back into a review by themselves.
 *   The entry in the menu says how many are done, and opens them; the panel then folds, until the person asks for something in it.
 * - When all six are done they are finished: at once when the drawer is closed, else when the person closes it or goes to another page.
 *   From then on nothing is read and the menu has no entry, until the person opens them from Help.
 * - Somebody who came when the project had finished work already (`cameLater`) finds no entry either, from the first answer on.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectFirstStep, ProjectFirstSteps, SpecProjectDetail } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellHash } from '../../shell/router'
import { useSetFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import { useAppliedProposal } from '../agent/chat/applied'
import { DRAWER_BESIDE_MIN_PX, DRAWER_WITH_STEPS_MIN_PX, makeRoomForSteps, useAgentDrawer, whenDocumentOpens } from '../agent/chat/drawer-state'
import { useWorkflowView } from '../agent/chat/GetStarted'
import { useMayAsk } from '../agent/may-ask'
import { holdPanel, isRoomForSteps, useFrameChoice, usePanelRoom, type PanelOfPage } from '../editor/document-frame'
import { useMedia } from '../hooks/use-media'
import { roomInWindow, windowFrom } from '../components/text-scale'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { useStepsChoice } from '../menu/menu-choices'
import { atMostEvery } from '../menu/use-menu-counts'
import { GET_STARTED_HASH } from '../paths'
import { projectAllows } from '../permissions'
import { openChatWithSkill, watchDrawerClose } from '../tests/draft-with-agent'
import { hasFirstSteps, isAllDone, isNewProduct, stepPlace } from './first-steps'
import { focusControl } from './focus-control'

/** The drawer's element id (the entry's `aria-controls`). */
export const FIRST_STEPS_ID = 'spec-first-steps'

/** Events come close together: the steps are not read more often than this. */
const EVERY_MS = 1_000
const SHOWN_MS = 4_000
const HIDDEN_MS = 60_000

export interface FirstSteps {
  /** Null before the first answer. */
  now: ProjectFirstSteps | null
  /** The last reading failed; `now` is what was known before. */
  isFailed: boolean
  /** The side menu has the entry. */
  hasEntry: boolean
  isShown: boolean
  /** WLK-1: the agent plans a product here that is new, and another step is the next one. Null until that is known. */
  isNew: boolean | null
  retry(): void
  /** `from`: what gets the focus back. */
  open(from?: Element | null): void
  close(): void
  /** Closes it for a page that the person goes to, which gets the focus. */
  leave(): void
  goOn(step: ProjectFirstStep, from: Element | null): void
}

/** Null: the page is not one of a project, or the person could do none of the steps. `page`: another one asks for the answer again. */
export function useFirstSteps(org: CurrentOrg | null, project: SpecProjectDetail | null, page: string, panel: PanelOfPage = null, client: SpecsClient = platform): FirstSteps | null {
  const { t } = useTranslation()
  const { session } = useSession()
  const mine = org && project && hasFirstSteps(project) ? { org, project } : null
  const orgId = mine?.org.orgId ?? ''
  const projectId = mine?.project.id ?? null
  const mayAsk = useMayAsk(mine?.org ?? null, projectId ?? '')
  const [choice, choose] = useStepsChoice({ userId: session?.user.id ?? null, orgId, projectId })

  // ── the room ────────────────────────────────────────────────────────────────
  const drawer = useAgentDrawer()
  const isAgentShown = drawer.project !== null && drawer.open && !drawer.folded
  const fitsAgent = useMedia(windowFrom(DRAWER_WITH_STEPS_MIN_PX))
  const frame = useFrameChoice(session?.user.id ?? null)
  const hasRoom = isRoomForSteps(panel, frame, usePanelRoom())
  const isOpen = mine !== null && choice === 'open' && (fitsAgent || (!isAgentShown && hasRoom)) && !drawer.sheet
  // The panel folds for the steps only as long as they stand there and the person stays with documents
  const isNoLongerHeld = choice !== 'open' || fitsAgent || isAgentShown || panel === null
  useEffect(() => {
    if (isNoLongerHeld) holdPanel(false)
  }, [isNoLongerHeld])

  // ── the answer ──────────────────────────────────────────────────────────────
  const [answer, setAnswer] = useState<{ projectId: string; now: ProjectFirstSteps | null; isFailed: boolean } | null>(null)
  const reader = useRef<{ ask(): void } | null>(null)
  const readsFor = choice === 'finished' ? null : projectId
  useEffect(() => {
    if (!readsFor) return
    let isGone = false
    const own = atMostEvery(async () => {
      try {
        const now = await client.call('specs.projects.firstSteps', { params: { orgId, projectId: readsFor } })
        // Every four seconds the same: nothing is drawn again
        if (!isGone) setAnswer((was) => (was && !was.isFailed && was.projectId === readsFor && JSON.stringify(was.now) === JSON.stringify(now) ? was : { projectId: readsFor, now, isFailed: false }))
      } catch {
        if (!isGone) setAnswer((was) => ({ projectId: readsFor, now: was?.projectId === readsFor ? was.now : null, isFailed: true }))
      }
    }, EVERY_MS)
    reader.current = own
    return () => {
      isGone = true
      own.stop()
      reader.current = null
    }
  }, [client, orgId, readsFor])
  const ask = useCallback(() => reader.current?.ask(), [])
  // also the first time: declared after the effect that makes the reader
  useEffect(ask, [ask, readsFor, page, isOpen])
  // while only the menu shows how many are done, forty open pages would ask for it after every change of anybody (WLK-4)
  useProjectEvents(orgId, isOpen ? readsFor : null, ask)
  // #2231: the person's own press is one question: "0 of 6" stood beside the 160 pages that they had just taken over
  useAppliedProposal(orgId, ask)
  usePeriodicRefresh(ask, isOpen ? SHOWN_MS : HIDDEN_MS)
  const known = answer !== null && answer.projectId === projectId ? answer : null
  const now = known?.now ?? null
  // Their rights changed while the page was open: the server gives them no step any more
  const hasSteps = now?.steps.length !== 0
  const isShown = isOpen && hasSteps
  // ── a product that is new ───────────────────────────────────────────────────
  const inDepth = useSetFlag('specs.full_depth', orgId)
  const hasNoCode = now?.steps.some((one) => one.step === 'code' && !one.done) === true
  // asked for beside the steps, not after them: they are shown once, in their order
  const { view: plan, isRead } = useWorkflowView(client, orgId, projectId ?? '', inDepth && isShown && (now === null || hasNoCode))
  const isNew = now === null || !isRead ? null : isNewProduct(now, plan)

  // ── the end ─────────────────────────────────────────────────────────────────
  const isDone = now !== null && isAllDone(now.steps)
  // The project had finished work before they came: its first change is not theirs, and the steps are there from Help only
  const isOver = isDone || now?.cameLater === true
  /** The page on which the person was told that the sixth step is done. */
  const toldOn = useRef<string | null>(null)
  useEffect(() => {
    if (isOver && choice === 'closed') return choose('finished')
    if (!isDone || choice === 'finished') {
      toldOn.current = null
      return
    }
    if (!isShown) return
    toldOn.current ??= page
    if (toldOn.current !== page) choose('finished')
  }, [isDone, isOver, choice, choose, isShown, page])

  // ── what the person does ────────────────────────────────────────────────────
  const openedFrom = useRef<HTMLElement | null>(null)
  const hasPanel = panel !== null
  const open = useCallback((from: Element | null = null) => {
    openedFrom.current = from instanceof HTMLElement ? from : null
    choose('open')
    if (roomInWindow() < DRAWER_WITH_STEPS_MIN_PX) {
      makeRoomForSteps()
      if (hasPanel) holdPanel(true)
    }
    // After the menu of a phone is closed, which gives the focus back to its button
    setTimeout(() => focusSoon(() => document.getElementById(FIRST_STEPS_ID)?.querySelector<HTMLElement>('[data-first-steps-title]')))
  }, [choose, hasPanel])
  const close = useCallback(() => {
    const from = openedFrom.current
    openedFrom.current = null
    choose(isDone ? 'finished' : 'closed')
    focusSoon(() => [from, ...document.querySelectorAll<HTMLElement>('[data-place="getStarted"], [data-project-menu-open], main h1[tabindex]')].find((one) => one?.isConnected && one.getClientRects().length > 0) ?? null)
  }, [choose, isDone])
  const leave = useCallback(() => choose('closed'), [choose])
  const goOn = (step: ProjectFirstStep, from: Element | null) => {
    if (!mine || !now) return
    const to = stepPlace(step, now.next, { orgSlug: mine.org.slug, projectKey: mine.project.key, mayConnect: projectAllows(mine.project, 'repositories.manage'), mayAsk, plansProduct: isNew === true && plan?.offer === true })
    if (!to) return
    // Over the page it would hide what it leads to
    if (roomInWindow() < DRAWER_BESIDE_MIN_PX) choose('closed')
    if (to.ask) {
      const request = t(to.ask.key, { title: to.ask.title })
      const watch = watchDrawerClose()
      void whenDocumentOpens(to.href)
        .then(() => openChatWithSkill({ orgId, projectId: mine.project.id, request, source: null, from, watch }))
        .finally(() => watch.stop())
    }
    navigateShell(to.href)
    if (!to.ask && to.controls) focusControl(to.controls, to.href)
  }

  // SHL-1: the address of the steps, which the project's home had
  const isAskedFor = useShellHash() === GET_STARTED_HASH && mine !== null
  useEffect(() => {
    if (!isAskedFor) return
    navigateShell(`${window.location.pathname}${window.location.search}`, { replace: true })
    open()
  }, [isAskedFor, open])

  if (!mine) return null
  return { now, isFailed: known?.isFailed ?? false, hasEntry: hasSteps && choice !== 'finished' && !(isOver && choice === 'closed'), isShown, isNew, retry: ask, open, close, leave, goOn }
}
