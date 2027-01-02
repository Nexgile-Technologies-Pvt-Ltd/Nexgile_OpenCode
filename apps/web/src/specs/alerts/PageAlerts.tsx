/**
 * PGE-6: what is open on this page as cards over the chat (`editor/DocumentAlerts.tsx`): code or another page that says something else, open
 * flags, criteria without a test, a source that changed, a design that is out of date, a page that is ready for approval. Which ones, and
 * in which order, the server says; none of them is worked out here, and none is made up when the server is silent.
 *
 * - The button does it, or leads to the exact place: a card presses what the page has already (its menu, the walk through the flags, the
 *   sheet of a difference).
 * - **Not now** asks why, hides the card, and the history keeps it (`PutAside.tsx`).
 * - Who may do nothing about it tells the person who looks after the page.
 * - `?alert=<kind>` (the home, a notification) puts that card first.
 */
import { useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { PAGE_ALERT_REASONS, type AnswerPageAlertBody, type PageAlert, type PageAlertKind, type PageAlerts as Alerts } from '@nexgile/platform-client'
import { codeOf, reasonOf, serviceWords } from '../../shell/errors'
import { flagsStore } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { differenceSheet } from '../comments/OpenDifference'
import { useDocumentComments } from '../comments/useFindings'
import { useGoThrough, useHasWalk } from '../comments/walk/useGoThrough'
import type { PieceAction } from '../components/piece-actions'
import { openSheet } from '../components/sheet-address'
import { DocumentAlertsContext, useDocumentAlerts, type DocumentAlert } from '../editor/DocumentAlerts'
import { useDocumentFrame } from '../editor/DocumentFrame'
import { DocumentMenuContext } from '../editor/document-menu'
import { usePageList } from '../editor/page-list'
import type { SpecDocumentContext } from '../editor/registries'
import { usePageCases } from '../depth/use-page-cases'
import { FEATURE_DESIGN_ENTRY } from '../feature-designs/HowItWorksInside'
import { projectKeyOfPage } from '../features/ChangesPanel'
import { askNow } from '../new-change/ask-agent'
import { alertOf, docChangesHref, documentAddress, ownDocPath, rewordedItemsPath, sourcesToCheckPath, specPath, testsPath, workItemPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { UPDATE_ENTRY } from '../summaries/model'
import { draftFlagsOn } from '../tests/draft-with-agent'
import { draftTestCases } from '../tests/draft-for-document'
import { PutAside } from './PutAside'
import { hasPageAlerts, usePageAlerts, type AlertsClient, type OpenAlerts } from './usePageAlerts'
import { alertWords, ASKED_WEIGHT, LOOKS, reasonHint, REASON_KEYS, toldWords, WEIGHTS } from './words'

export function PageAlerts({ ctx }: { ctx: SpecDocumentContext }) {
  // the server knows nothing about who only got a link, or a guest: nothing is asked
  return hasPageAlerts(ctx) ? <OpenPageAlerts key={ctx.documentId} ctx={ctx} client={platform} /> : null
}

function OpenPageAlerts({ ctx, client }: { ctx: SpecDocumentContext; client: AlertsClient }) {
  const alerts = usePageAlerts(client, ctx)
  const answer = useAnswers(client, ctx, alerts)
  useCards(ctx, alerts, answer)
  return alerts.state.status === 'ready' ? <PutAside rows={alerts.state.data.hidden} onShowAgain={(kind) => answer.say(kind, 'show')} problem={answer.problem} /> : null
}

// ── what the person says to one ─────────────────────────────────────────────

export interface AlertProblem {
  kind: PageAlertKind
  key: string
  values?: Record<string, unknown>
}

interface Answers {
  problem: AlertProblem | null
  say(kind: PageAlertKind, answer: AnswerPageAlertBody['answer']): Promise<void>
  tell(kind: PageAlertKind): Promise<void>
}

function useAnswers(client: AlertsClient, { orgId, documentId }: SpecDocumentContext, { state, set, refresh }: OpenAlerts): Answers {
  const [problem, setProblem] = useState<AlertProblem | null>(null)
  // once what it was about is settled, it is not said at the next one of its kind
  const isOver = problem !== null && state.status === 'ready' && ![...state.data.items, ...state.data.hidden].some(({ kind }) => kind === problem.kind) && !state.data.missing.includes(problem.kind)
  useEffect(() => {
    if (isOver) setProblem(null)
  }, [isOver])
  const params = (kind: PageAlertKind) => ({ orgId, documentId, kind })
  const press = async (kind: PageAlertKind, action: () => Promise<Alerts>) => {
    setProblem(null)
    try {
      set(await action())
    } catch (error) {
      // it was settled by somebody meanwhile: the card goes with the next answer
      if (reasonOf(error) === 'alert_gone') return refresh()
      if (reasonOf(error) === 'nobody_to_tell') return setProblem({ kind, key: 'specs.alerts.nobodyToTell' })
      const ofService = serviceWords(error)
      if (ofService) return setProblem({ kind, ...ofService })
      if (codeOf(error) === 'unavailable') return setProblem({ kind, key: 'specs.alerts.notSaved' })
      const { key, values, silent } = specsProblem(error)
      if (!silent) setProblem({ kind, key, ...(values ? { values } : {}) })
    }
  }
  return {
    problem,
    say: (kind, answer) => press(kind, () => client.call('specs.alerts.answer', { params: params(kind), body: { answer } })),
    tell: (kind) => press(kind, async () => (await client.call('specs.alerts.tell', { params: params(kind) })).alerts),
  }
}

// ── the cards ───────────────────────────────────────────────────────────────

/** Where these are done, somebody with a part of the project has nothing (SGN-7): they tell the person who looks after the page. */
const OF_THE_WHOLE_PROJECT: ReadonlySet<PageAlertKind> = new Set(['untested', 'source_changed', 'summary_behind'])

function useCards(ctx: SpecDocumentContext, alerts: OpenAlerts, { problem, say, tell }: Answers): void {
  const { t } = useTranslation()
  const { state, reload } = alerts
  const does = useWhatItDoes(ctx)
  const hasWalk = useHasWalk(ctx)
  const asked = useAskedAlert()
  const [isGoneClosed, setGoneClosed] = useState<string | null>(null)
  const list = useContext(DocumentAlertsContext)
  const others = new Set(usePageList(list).map(({ id }) => id))
  const openCases = usePageCases()?.depth.open ?? 0
  const mayEdit = ctx.allowed.includes('document.edit') || (ctx.locked === true && ctx.allowed.includes('suggestion.decide'))
  const read = state.status === 'ready' ? state.data : null

  const tellAction = (kind: PageAlertKind): PieceAction => ({ label: t('specs.alerts.tell'), onPress: () => tell(kind), data: { 'data-alert-tell': kind } })
  const cardOf = (alert: PageAlert): DocumentAlert | null => {
    const mayAct = alert.mayAct && !(ctx.part && OF_THE_WHOLE_PROJECT.has(alert.kind))
    const main = mayAct ? does(alert) : tellAction(alert.kind)
    // what does it is not on the page yet, or another card asks for the same
    if (!main || (alert.kind === 'ready' && others.has(`approve-${alert.phase}`))) return null
    const { title, text } = alertWords(alert, ctx.kind, t, { mayApprove: main.data?.['data-alert-approve'] !== undefined, openCases })
    const isTold = !mayAct && alert.told !== null
    const said = problem?.kind === alert.kind ? { problem: t(problem.key, problem.values) } : {}
    const at = { id: `page-${alert.kind}`, weight: asked === alert.kind ? ASKED_WEIGHT : WEIGHTS[alert.kind], kind: LOOKS[alert.kind], title, ...said }
    if (isTold) return { ...at, kind: 'done', text: toldWords(alert.told!, t), main: { label: t('specs.frame.alert.understood'), onPress: () => say(alert.kind, 'later') } }
    const notNow = t('specs.frame.alert.notNow')
    return {
      ...at,
      text,
      main,
      // the list of the comments ends with the same: "Go through all 7, one question at a time"
      ...(alert.kind === 'flags' && mayAct && hasWalk ? { offeredOn: 'comments' as const } : {}),
      quiet: {
        label: notNow,
        says: t('specs.comments.kinds.of', { action: notNow, name: title }),
        question: t('specs.alerts.reason.question'),
        choices: PAGE_ALERT_REASONS.map((reason) => ({ id: reason, label: t(REASON_KEYS[reason]), hint: reasonHint(reason, mayEdit, t), onPress: () => say(alert.kind, reason) })),
      },
    }
  }
  const isPartly = read !== null && read.missing.length > 0
  const isGone = asked !== null && read !== null && !read.missing.includes(asked) && !read.items.some(({ kind }) => kind === asked) && isGoneClosed !== asked
  useDocumentAlerts('page-alerts', [
    ...(read?.items.map(cardOf) ?? []),
    (state.status === 'error' || isPartly) && {
      id: 'page-alerts-unread',
      weight: 0,
      kind: 'info',
      isLine: true,
      title: '',
      text: t(isPartly ? 'specs.alerts.partlyRead' : 'specs.alerts.notRead'),
      main: { label: t('specs.alerts.readAgain'), onPress: reload },
    },
    isGone && { id: 'page-alert-gone', weight: 1, kind: 'info', isLine: true, title: '', text: t('specs.alerts.settled'), main: { label: t('specs.frame.closeMessage'), onPress: () => setGoneClosed(asked) } },
  ], state.status === 'loading')
}

/** The alert that the address names: the panel is open for it, over the text of a phone too. */
function useAskedAlert(): PageAlertKind | null {
  const search = useShellSearch()
  const reveal = useDocumentFrame()?.reveal
  const asked = alertOf(search)
  const shown = useRef<string | null>(null)
  useEffect(() => {
    if (asked === null || shown.current === search) return
    shown.current = search
    reveal?.('agent', 'link')
  }, [asked, search, reveal])
  return asked
}

const AGENT_CHANGES = ['specs.agent_chat', 'specs.agent_writes'] as const

/** One press asks the agent for the changes; it suggests them, and a person accepts each. */
async function askToChange({ orgId, projectId, documentId }: SpecDocumentContext, { rule, was, now, places }: Extract<PageAlert, { kind: 'value_elsewhere' }>, t: TFunction): Promise<void> {
  const names = places.map(({ name }) => name).join(', ')
  const request = now === null ? t('specs.alerts.valueElsewhere.askGone', { rule, was, places: names }) : t('specs.alerts.valueElsewhere.ask', { rule, was, now, places: names })
  await askNow({ client: platform, orgId, projectId }, { request, source: null, context: { kind: 'document', documentId }, from: document.activeElement })
}

/** What the button of each kind does. Null: the page has nothing yet that does it. */
function useWhatItDoes(ctx: SpecDocumentContext): (alert: PageAlert) => PieceAction | null {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const menu = useContext(DocumentMenuContext)
  // an entry of the menu comes with what the page reads: the card is drawn again then
  const entries = new Set(usePageList(menu).map(({ id }) => id))
  const comments = useDocumentComments(ctx)
  const { isWalking, go } = useGoThrough(ctx, comments)
  const [slug, key] = [org?.slug ?? null, projectKeyOfPage()]
  const place = slug !== null && key !== null ? { slug, key: decodeURIComponent(key) } : null

  const pressEntry = (id: string) => () => menu?.now(id)?.onSelect?.(document.activeElement instanceof HTMLElement ? document.activeElement : null)
  const leadsTo = (href: string): PieceAction => ({ label: t('specs.alerts.readChanged'), href, data: { 'data-alert-read': '' } })
  return (alert) => {
    switch (alert.kind) {
      case 'difference':
      case 'contradiction':
        return { label: t('specs.alerts.decide'), onPress: () => openSheet(differenceSheet(alert.number)), data: { 'data-alert-decide': String(alert.number) } }
      case 'flags':
        // the questions stand beside the text already
        if (isWalking) return null
        return {
          label: t('specs.alerts.goThrough', { count: alert.count }),
          data: { 'data-alert-walk': '' },
          onPress: () => go(alert.threadId),
        }
      case 'value_elsewhere': {
        if (!ctx.withoutAgent && AGENT_CHANGES.every((flag) => flagsStore.isOn(ctx.orgId, flag))) return { label: t('specs.alerts.valueElsewhere.change', { count: alert.count }), onPress: () => askToChange(ctx, alert, t), data: { 'data-alert-change-places': '' } }
        const [{ on, page }] = alert.places as [(typeof alert.places)[number]]
        return place && { label: t('specs.alerts.valueElsewhere.read'), href: ownDocPath(place.slug, place.key, { kind: on === 'design' ? 'design' : 'feature', name: page }), data: { 'data-alert-read': '' } }
      }
      case 'untested':
        if (!ctx.withoutAgent && draftFlagsOn(ctx.orgId)) return { label: t('specs.alerts.draftTests'), onPress: () => draftTestCases(ctx), data: { 'data-alert-draft-tests': '' } }
        return place && { label: t('specs.alerts.writeTests'), href: testsPath(place.slug, place.key), data: { 'data-alert-write-tests': '' } }
      case 'source_changed':
        return place && leadsTo(sourcesToCheckPath(place.slug, place.key, ctx.documentId))
      case 'work_behind': {
        const [first] = alert.items
        if (!place) return null
        return alert.count === 1 && first
          ? { label: t('specs.alerts.workBehind.open', { key: first.key }), href: workItemPath(place.slug, place.key, first.key), data: { 'data-alert-read': '' } }
          : { label: t('specs.alerts.workBehind.see'), href: rewordedItemsPath(place.slug, place.key, ctx.specId), data: { 'data-alert-read': '' } }
      }
      case 'design_behind': {
        const { source } = alert
        // the design of a feature is brought up to date by one press; what it is older than leads who may not
        if ((alert.because === 'finished_specs' || source?.kind === 'feature') && entries.has(FEATURE_DESIGN_ENTRY)) return { label: t('specs.featureDesigns.update'), onPress: pressEntry(FEATURE_DESIGN_ENTRY), data: { 'data-feature-design-write': '' } }
        if (alert.because === 'finished_specs') return place && alert.spec && leadsTo(specPath(place.slug, place.key, alert.spec.slug, 'design'))
        if (!source) return null
        if (source.kind === 'feature' && !(place && source.name)) return null
        const text = source.kind === 'feature' ? ownDocPath(place!.slug, place!.key, { kind: 'feature', name: source.name! }) : new URL(documentAddress(window.location, source.kind)).pathname
        return leadsTo(source.versionId === null ? text : docChangesHref(text, source.versionId))
      }
      case 'summary_behind':
        return entries.has(UPDATE_ENTRY) ? { label: t('specs.summary.update'), onPress: pressEntry(UPDATE_ENTRY), data: { 'data-alert-update-summary': '' } } : null
      case 'ready': {
        // whoever may approve it asks nobody (QAL-1)
        const approve = `approval-${alert.phase}-approve`
        if (entries.has(approve)) return { label: t('specs.approvals.actions.approve'), onPress: pressEntry(approve), data: { 'data-alert-approve': '' } }
        const entry = `approval-${alert.phase}-requestReview`
        return entries.has(entry) ? { label: t('specs.alerts.askApproval'), onPress: pressEntry(entry), data: { 'data-alert-ask-approval': '' } } : null
      }
    }
  }
}
