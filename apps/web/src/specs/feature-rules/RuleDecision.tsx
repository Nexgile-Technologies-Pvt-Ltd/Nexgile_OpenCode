/**
 * RUL-4 beside a rule in the Rules tab: what became of the question whether it is wrong, with the open point and the bug
 * (the mark in the text is in decision-mark.ts). **It looks wrong** asks the question: the rule is one side of an open
 * point, and the person names what speaks against it.
 *
 * The line itself keeps what the product does today. Once the bug is resolved and the code changed, **Suggest the new
 * wording** puts what is right into the text as a suggestion, for somebody who may edit the document to accept.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, openPointKey, type FeatureRuleDecision, type FeatureRuleView } from '@nexgile/platform-client'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg, type CurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecDocumentContext } from '../editor/registries'
import { projectKeyOfPage } from '../features/ChangesPanel'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { AddPointDialog, type AboutRule } from '../open-points/AddPointDialog'
import { pointProblem, pointRights } from '../open-points/model'
import { useMembers } from '../open-points/parts'
import { openPointPath, testBugPath } from '../paths'
import { bugKey } from './decision-mark'
import { ruleLabel } from './model'

const LINK = 'min-w-0 rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const STAGE_KEYS = {
  no_bug: 'specs.rules.decision.stage.noBug',
  bug: 'specs.rules.decision.stage.bug',
  declined: 'specs.rules.decision.stage.declined',
  code: 'specs.rules.decision.stage.code',
  wording: 'specs.rules.decision.stage.wording',
  suggested: 'specs.rules.decision.stage.suggested',
  done: 'specs.rules.decision.stage.done',
} as const
/** Of a rule that says already what is right: the code is behind it. */
const RIGHT_STAGE_KEYS: Partial<Record<keyof typeof STAGE_KEYS, string>> = { bug: 'specs.rules.decision.stage.bugRight', declined: 'specs.rules.decision.stage.declinedRight' }

export interface DecisionPlace {
  orgSlug: string
  projectKey: string
}

export interface RuleDecisionStateProps {
  decision: FeatureRuleDecision
  /** The rule's words of now. */
  text: string
  /** Where the project is, for the ways to the point and the bug; null outside a project's pages. */
  place: DecisionPlace | null
  date(iso: string): string
}

export function RuleDecisionState({ decision: d, text, place, date }: RuleDecisionStateProps) {
  const { t } = useTranslation()
  const point = openPointKey(d.point)
  const bug = bugKey(d)
  const pointLink = place ? <ShellLink href={openPointPath(place.orgSlug, place.projectKey, d.point)} className={`${LINK} font-mono`} data-rule-point={point}>{point}</ShellLink> : <span className="font-mono">{point}</span>
  const by = d.at && <p className="min-w-0 break-words text-foreground/70">{d.byName ? t('specs.rules.confirm.byOn', { name: d.byName, date: date(d.at) }) : t('specs.rules.confirm.on', { date: date(d.at) })}</p>
  return (
    <div className="flex min-w-0 flex-col gap-1 border-l-2 border-accent-solid pl-2" data-rule-decision={d.verdict ?? 'open'} data-rule-fix={d.stage ?? undefined}>
      {d.verdict === 'keep' ? (
        <>
          <p className="font-medium">{t('specs.rules.decision.keep')} {pointLink}</p>
          {d.reason && <p className="min-w-0 break-words" dir="auto" data-rule-keep-reason="">{t('specs.rules.rule.reason', { reason: d.reason })}</p>}
          {by}
          {d.changed && <p className="font-medium" data-rule-decision-changed="">{t('specs.rules.decision.changed')}</p>}
        </>
      ) : d.verdict === 'fix' ? (
        <>
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 font-medium">
            <span>{t(d.stage === 'declined' ? 'specs.rules.decision.declined' : 'specs.rules.decision.fix')}</span>
            {bug && (place ? <ShellLink href={testBugPath(place.orgSlug, place.projectKey, d.bug!)} className={`${LINK} font-mono`} data-rule-bug={bug}>{bug}</ShellLink> : <span className="font-mono">{bug}</span>)}
            {pointLink}
          </p>
          {d.right && <p className="min-w-0 break-words" data-rule-right=""><span className="text-foreground/70">{t('specs.rules.decision.right')}</span> <span dir="auto">{d.right}</span></p>}
          {by}
          {d.stage && <p className="min-w-0 break-words text-foreground/70" data-rule-stage="">{t((d.right !== null && ruleKey(ruleWords(d.right)) === ruleKey(ruleWords(text)) ? RIGHT_STAGE_KEYS[d.stage] : undefined) ?? STAGE_KEYS[d.stage])}</p>}
        </>
      ) : (
        <p className="font-medium">{t(d.verdict === 'unknown' ? 'specs.rules.decision.unknown' : 'specs.rules.decision.open')} {pointLink}</p>
      )}
    </div>
  )
}

type Ctx = Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'allowed' | 'shared'>

/** What the person may do with the question whether a rule is wrong. */
export interface RuleDecisions {
  /** Opens **It looks wrong**; null for who may not add an open point, and while it is turned off. */
  ask: ((rule: AboutRule) => void) | null
  /** Suggests the new words of a rule whose code changed; null for who may not suggest. */
  suggest: ((rule: FeatureRuleView) => void) | null
  busy: string | null
}

/** A rule in the text that nobody asked about, or that was to stay and is another one since. While its code is said to be wrong the question is answered. */
const mayAsk = (rule: FeatureRuleView): boolean => rule.inText && !rule.codeWrong && (!rule.decision || (rule.decision.verdict === 'keep' && rule.decision.changed))
/** Whether all its lines of code were named for words that it no longer has. */
const isAheadOfCode = ({ certainty }: Pick<FeatureRuleView, 'certainty'>): boolean => !!certainty && certainty.evidence.pieces > 0 && certainty.evidence.earlierWording === certainty.evidence.pieces
/** What the window of **It looks wrong** is told of the rule. */
export const aboutOf = (rule: Pick<FeatureRuleView, 'id' | 'ref' | 'text' | 'certainty' | 'codeToday'>): AboutRule => ({ id: rule.id, ref: rule.ref, text: rule.text, isAhead: isAheadOfCode(rule), codeToday: rule.codeToday })
export const hasDecisionAction = (rule: FeatureRuleView, decisions: RuleDecisions | null): boolean => decisions !== null && ((decisions.suggest !== null && rule.decision?.stage === 'wording') || (decisions.ask !== null && mayAsk(rule)))

/** The button of one rule, for the row of its actions; null when there is nothing to do. */
export function RuleDecisionAction({ rule, decisions }: { rule: FeatureRuleView; decisions: RuleDecisions }) {
  const { t } = useTranslation()
  const values = { rule: ruleLabel(rule, 60) }
  if (rule.decision?.stage === 'wording' && decisions.suggest)
    return <SecondaryButton className="h-8 px-3 text-label-sm" onClick={() => decisions.suggest!(rule)} disabled={decisions.busy !== null} aria-label={t('specs.rules.decision.suggestLabel', values)} data-rule-suggest-wording="">{t('specs.openPoints.fix.suggest')}</SecondaryButton>
  if (!decisions.ask || !mayAsk(rule)) return null
  return (
    <button type="button" className="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => decisions.ask!(aboutOf(rule))} aria-label={t('specs.rules.decision.askLabel', values)} data-rule-ask="">
      {t('specs.rules.decision.ask')}
    </button>
  )
}

/** The dialog, with the people who can own the point. */
function AskAboutRule({ org, ctx, client, rule, projectKey, onClose, onAdded }: { org: CurrentOrg; ctx: Ctx; client: Pick<SpecsClient, 'call'>; rule: AboutRule; projectKey: string; onClose(): void; onAdded(number: number): void }) {
  const me = useSession().session?.user.id ?? ''
  const members = useMembers(org, ctx.projectId, client as SpecsClient)
  return (
    <AddPointDialog
      client={client as SpecsClient}
      at={{ orgId: org.orgId, orgSlug: org.slug, projectKey }}
      projectId={ctx.projectId}
      members={members}
      specs={[]}
      me={me}
      rights={pointRights(ctx.allowed)}
      aboutRule={rule}
      onClose={onClose}
      onAdded={(point) => onAdded(point.number)}
    />
  )
}

/** The questions and the new words of a feature's rules; `onChanged` reads the rules again. */
export function useRuleDecisions(client: Pick<SpecsClient, 'call'>, ctx: Ctx, onChanged: () => Promise<void>): RuleDecisions & { dialog: React.ReactNode } {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const key = projectKeyOfPage()
  const pointsOn = useFlag('specs.open_points', ctx.orgId)
  const decisionsOn = useFlag('specs.rule_decisions', ctx.orgId)
  const on = pointsOn && decisionsOn && ctx.shared !== true
  const [asked, setAsked] = useState<AboutRule | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<ReturnType<typeof pointProblem> | null>(null)
  const [said, setSaid] = useState('')
  const running = useRef(false)
  /** The button that was pressed may be gone with what it did: then the rule has the focus. */
  const after = async (ruleId: string) => {
    await onChanged().catch(() => {})
    focusSoon(() => (isFocusLost() ? document.querySelector<HTMLElement>(`[data-rule="${CSS.escape(ruleId)}"]`) : null))
  }
  const suggest = async (rule: FeatureRuleView) => {
    if (running.current || !rule.decision) return
    running.current = true
    setBusy(rule.id)
    setProblem(null)
    setSaid('')
    try {
      await client.call('specs.openPoints.suggestWording', { params: { orgId: ctx.orgId, projectId: ctx.projectId, number: rule.decision.point } }, { idempotencyKey: createIdempotencyKey() })
      setSaid(t('specs.openPoints.said.wording'))
    } catch (error) {
      setProblem(pointProblem(error))
    } finally {
      // also after a refusal: something is not as the tab shows it
      await after(rule.id)
      running.current = false
      setBusy(null)
    }
  }
  return {
    ask: on && org && key && ctx.allowed.includes('document.comment') ? setAsked : null,
    suggest: on && ctx.allowed.includes('document.suggest') ? (rule) => void suggest(rule) : null,
    busy,
    dialog: (
      <>
        <p role="status" className="sr-only" data-rule-decision-said="">{said}</p>
        <SpecsProblemNotice problem={problem} />
        {asked && org && key && <AskAboutRule org={org} ctx={ctx} client={client} rule={asked} projectKey={key} onClose={() => setAsked(null)} onAdded={(number) => {
          setAsked(null)
          setSaid(t('specs.rules.decision.asked', { point: openPointKey(number) }))
          void after(asked.id)
        }} />}
      </>
    ),
  }
}
