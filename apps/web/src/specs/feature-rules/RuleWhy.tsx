/**
 * "Why?" beside a rule in the Rules tab (DBR-3.2): why the lines of code it rests on are as they are. The answer opens
 * under the rule: the reason with the words of the commit, pull request, ticket or comment that gives it, or when and
 * in which commit the lines were changed and that nobody wrote why. **Keep as source** makes the reason a source of the
 * rule.
 *
 * What the document names for the rule besides its code, such as the meeting that decided it, stands first (#1955), and the agent is
 * then asked by a press of its own. Otherwise a press reads the stored answer; when nobody asked yet, it asks the agent and looks again every few seconds until the
 * answer is there or the part is closed. The server says who may ask, and answers a question of today again without a
 * second one.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentPrice, FeatureRuleView, RuleWhy, RuleWhyAnswer, RuleWhyNamed } from '@nexgile/platform-client'
import { isAzurePullRequestUrl } from '@nexgile/shared/threads/pull-request-urls'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { codeOf, reasonOf } from '../../shell/errors'
import { useShellPath } from '../../shell/router'
import { JobTrouble } from '../agent/JobTrouble'
import { OrConnectAi } from '../agent/missing-ai'
import { agentProblem, jobErrorKey } from '../agent/model'
import { priceWords } from '../agent/price'
import { ShellLink } from '../components/parts'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { knowledgeFileHref } from '../paths'
import { ruleLabel, type Words } from './model'

/** How long the page waits between two looks at a question at work. */
export const WHY_POLL_MS = 3_000
/** Looks in a row that may fail before the page says so. */
const POLL_FAILURES = 3

export interface WhyState {
  open: boolean
  /** What the button did last: it reads or asks, or keeps the reason. */
  busy: 'reading' | 'keeping' | null
  why: RuleWhy | null
  problem: (Words & { silent?: boolean }) | null
}

const REASONS: Readonly<Record<string, string>> = {
  not_in_text: 'specs.rules.confirm.notInText',
  no_code_evidence: 'specs.rules.why.problem.noCode',
  repository_not_read: 'specs.rules.why.problem.notRead',
  answered_again: 'specs.rules.why.problem.answeredAgain',
  outdated: 'specs.rules.why.outdated',
}

/** What a press that failed says. */
export function whyProblem(error: unknown): NonNullable<WhyState['problem']> {
  if (codeOf(error) === 'feature_disabled') return { key: 'specs.rules.why.problem.off' }
  const reason = codeOf(error) === 'conflict' ? reasonOf(error) : null
  if (reason && Object.hasOwn(REASONS, reason)) return { key: REASONS[reason]! }
  return agentProblem(error)
}

/** Whether a rule has the button: it is in the text, and lines of code are named for it. */
export const hasWhy = (rule: Pick<FeatureRuleView, 'inText' | 'certainty'>): boolean => rule.inText && (rule.certainty?.evidence.pieces ?? 0) > 0

export interface WhyProps {
  client: Pick<SpecsClient, 'call'>
  ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'allowed'>
  /** What an answer costs, as the list of the rules says it. */
  price?: AgentPrice | undefined
}

export interface WhyControls {
  state: WhyState
  press(): void
  ask(): void
  keep(): void
}

const CLOSED: WhyState = { open: false, busy: null, why: null, problem: null }

/** The question of one rule. Without `props` it does nothing. */
export function useRuleWhy(props: WhyProps | null, ruleId: string): WhyControls {
  const [state, setState] = useState<WhyState>(CLOSED)
  /** Which press an answer belongs to: closing the part, or leaving the page, drops what is on its way. */
  const round = useRef(0)
  const busy = useRef(false)
  const failures = useRef(0)
  const client = props?.client
  const orgId = props?.ctx.orgId
  const documentId = props?.ctx.documentId
  const maySuggest = props?.ctx.allowed.includes('document.suggest') ?? false

  const run = useCallback(
    async (what: 'read' | 'ask' | 'keep', jobId?: string | null) => {
      if (!client || !orgId || !documentId || busy.current) return
      busy.current = true
      const mine = ++round.current
      setState((s) => ({ ...s, open: true, busy: what === 'keep' ? 'keeping' : 'reading', problem: null }))
      const params = { orgId, documentId, ruleId }
      const request = async (): Promise<RuleWhy> => {
        if (what === 'keep') return client.call('specs.ruleWhy.keep', { params, body: { jobId: jobId! } })
        if (what === 'ask') return client.call('specs.ruleWhy.ask', { params })
        const why = await client.call('specs.ruleWhy.get', { params })
        // also when the server says it cannot be asked: its refusal says why. Not when the document names a reason: that is read first
        return why.state === 'none' && maySuggest && !why.named ? client.call('specs.ruleWhy.ask', { params }) : why
      }
      try {
        const why = await request()
        failures.current = 0
        if (mine === round.current) setState({ open: true, busy: null, why, problem: null })
      } catch (error) {
        if (mine === round.current) setState((s) => ({ ...s, busy: null, problem: whyProblem(error) }))
      } finally {
        busy.current = false
      }
    },
    [client, documentId, maySuggest, orgId, ruleId],
  )

  const press = () => {
    if (!state.open) return void run('read')
    round.current++
    setState(CLOSED)
  }

  const asking = state.open && state.busy === null && state.problem === null && state.why?.state === 'asking'
  const { why } = state
  useEffect(() => {
    if (!asking || !client || !orgId || !documentId) return
    const mine = round.current
    const timer = setTimeout(async () => {
      try {
        const next = await client.call('specs.ruleWhy.get', { params: { orgId, documentId, ruleId } })
        failures.current = 0
        if (mine === round.current) setState((s) => ({ ...s, why: next }))
      } catch (error) {
        if (mine !== round.current) return
        // one look that fails says nothing yet; the same answer again looks once more
        if (++failures.current < POLL_FAILURES) setState((s) => ({ ...s, why: s.why && { ...s.why } }))
        else setState((s) => ({ ...s, problem: whyProblem(error) }))
      }
    }, WHY_POLL_MS)
    return () => clearTimeout(timer)
  }, [asking, client, documentId, orgId, ruleId, why])

  useEffect(
    () => () => {
      round.current++
    },
    [],
  )
  return { state, press, ask: () => void run('ask'), keep: () => void run('keep', state.why?.jobId) }
}

const LINK = 'min-w-0 break-words underline underline-offset-2'

/** An address opens in a new tab; without one there is only the name. */
function Named({ url, children }: { url: string | null; children: ReactNode }) {
  const { t } = useTranslation()
  if (!url || !/^https?:\/\//.test(url)) return <span className="min-w-0 break-words">{children}</span>
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>
      {children}
      <span className="sr-only"> {t('specs.sources.newTab')}</span>
    </a>
  )
}

const SOURCE_KEYS: Readonly<Record<NonNullable<RuleWhyAnswer['source']>['kind'], string>> = {
  commit: 'specs.rules.why.from.commit',
  pull_request: 'specs.rules.why.from.pullRequest',
  pull_request_comment: 'specs.rules.why.from.comment',
  ticket: 'specs.rules.why.from.ticket',
  code_comment: 'specs.rules.why.from.codeComment',
}

/** The words for where a reason stands: "The text of commit 4f2a91c03d1e", "Merge request !12". */
export function sourceWords({ kind, name, url }: Pick<NonNullable<RuleWhyAnswer['source']>, 'kind' | 'name' | 'url'>): Words {
  // `!12` is GitLab's, and Azure DevOps', where it is a pull request
  if (kind === 'pull_request' && name.startsWith('!') && !(url && isAzurePullRequestUrl(url))) return { key: 'specs.rules.why.from.mergeRequest', values: { name } }
  return { key: SOURCE_KEYS[kind], values: { name } }
}

const NOT_READ_KEYS: Readonly<Record<RuleWhyAnswer['notRead'][number], string>> = {
  history: 'specs.rules.why.missing.history',
  pull_requests: 'specs.rules.why.missing.pullRequests',
  tickets: 'specs.rules.why.missing.tickets',
}

function Answer({ answer, date }: { answer: RuleWhyAnswer; date(iso: string): string }) {
  const { t } = useTranslation()
  const { source, change } = answer
  const request = change?.pullRequest && sourceWords({ kind: 'pull_request', ...change.pullRequest })
  return (
    <>
      {answer.outcome === 'reason' && source && (
        <>
          <p className="min-w-0 break-words font-medium" dir="auto" data-why-reason="">{answer.reason}</p>
          <figure className="flex min-w-0 flex-col gap-1">
            <blockquote className="min-w-0 whitespace-pre-line break-words border-l-2 border-border pl-2" dir="auto" data-why-quote="">{source.quote}</blockquote>
            <figcaption className="min-w-0 break-words" data-why-source={source.kind}>
              <Named url={source.url}>{t(sourceWords(source).key, sourceWords(source).values)}</Named>
              {source.title && <span dir="auto">{`: ${source.title}`}</span>}
            </figcaption>
          </figure>
        </>
      )}
      {change && (
        <p className="min-w-0 break-words" data-why-change={change.commit}>
          {t(change.how === 'added' ? 'specs.rules.why.added' : 'specs.rules.why.changed', { date: date(change.date) })} <Named url={change.url}>{change.commit.slice(0, 12)}</Named>
        </p>
      )}
      {answer.outcome === 'no_reason' && <p className="font-medium" data-why-none="no_reason">{t('specs.rules.why.noReason')}</p>}
      {answer.outcome === 'not_found' && <p className="font-medium" data-why-none="not_found">{t('specs.rules.why.notFound')}</p>}
      {/* named above already when the reason is from it */}
      {change?.pullRequest && request && !(source?.kind === 'pull_request' && source.name === change.pullRequest.name) && (
        <p className="min-w-0 break-words" data-why-pull-request="">
          <Named url={change.pullRequest.url}>{t(request.key, request.values)}</Named>
          {change.pullRequest.title && <span dir="auto">{`: ${change.pullRequest.title}`}</span>}
        </p>
      )}
      {answer.tickets.length > 0 && (
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-foreground/70">{t('specs.rules.why.tickets')}</p>
          <ul className="flex min-w-0 flex-col gap-0.5">
            {answer.tickets.map((ticket) => (
              <li key={ticket.key} className="min-w-0 break-words" data-why-ticket={ticket.key}>
                <Named url={ticket.url}>{ticket.key}</Named>
                {ticket.title && <span dir="auto">{` ${ticket.title}`}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {answer.notRead.map((what) => (
        <p key={what} className="text-foreground/70" data-why-missing={what}>{t(NOT_READ_KEYS[what])}</p>
      ))}
    </>
  )
}

/** What the document names for the rule: the meeting that decided it, with its words. */
function NamedFor({ named, date }: { named: readonly RuleWhyNamed[]; date(iso: string): string }) {
  const { t } = useTranslation()
  const path = useShellPath()
  return (
    <div className="flex min-w-0 flex-col gap-1" data-why-named="">
      <p className="font-medium">{t('specs.rules.why.named')}</p>
      {named.map(({ name, quote, at, fileId }, i) => {
        const href = fileId && knowledgeFileHref(path, fileId)
        return (
          <figure key={i} className="flex min-w-0 flex-col gap-1">
            <blockquote className="min-w-0 whitespace-pre-line break-words border-l-2 border-border pl-2" dir="auto">{quote}</blockquote>
            <figcaption className="min-w-0 break-words text-foreground/70">
              {name && <>{href ? <ShellLink href={href} className={LINK}><span dir="auto">{name}</span></ShellLink> : <span dir="auto">{name}</span>}, </>}
              {t('specs.rules.why.namedOn', { date: date(at) })}
            </figcaption>
          </figure>
        )
      })}
    </div>
  )
}

/** What a screen reader hears when it changes. */
function saidOf({ busy, why }: WhyState): string | null {
  if (busy === 'reading' || why?.state === 'asking') return 'specs.rules.why.asking'
  if (why?.kept) return 'specs.rules.why.kept'
  return why?.state === 'answered' || (why?.state === 'none' && why.named) ? 'specs.rules.why.ready' : null
}

export function WhyButton({ rule, controls, panelId, price }: { rule: FeatureRuleView; controls: WhyControls; panelId: string; price?: AgentPrice | undefined }) {
  const { t } = useTranslation()
  const { open } = controls.state
  return (
    <SecondaryButton className="h-8 px-3 text-label-sm" onClick={controls.press} aria-expanded={open} aria-controls={open ? panelId : undefined} title={open || !price ? undefined : `${t('specs.rules.why.costs')} ${t(priceWords(price).key, priceWords(price).values)}`} aria-label={t('specs.rules.why.actionLabel', { rule: ruleLabel(rule, 60) })} data-rule-why={open ? 'open' : 'closed'}>
      {t('specs.rules.why.action')}
    </SecondaryButton>
  )
}

/** What opens under the rule. */
export function WhyAnswer({ rule, controls, projectId, date, panelId }: { rule: FeatureRuleView; controls: WhyControls; projectId?: string; date(iso: string): string; panelId: string }) {
  const { t } = useTranslation()
  const { state, ask, keep } = controls
  const { why, busy, problem } = state
  if (!state.open) return null
  const values = { rule: ruleLabel(rule, 60) }
  const waiting = busy === 'reading' || (!problem && why?.state === 'asking')
  const said = saidOf(state)
  return (
    <div id={panelId} role="region" aria-label={t('specs.rules.why.answerOf', values)} aria-busy={waiting || undefined} className="flex min-w-0 flex-col items-start gap-1.5 border-l-2 border-accent-solid pl-2" data-why={problem ? 'problem' : waiting ? 'asking' : (why?.state ?? 'none')}>
      <p role="status" className="sr-only" data-why-said="">{said ? t(said) : ''}</p>
      {waiting && <p className="text-foreground/70" aria-hidden="true">{t('specs.rules.why.asking')}</p>}
      {!waiting && why?.named && <NamedFor named={why.named} date={date} />}
      {!waiting && why?.answer && (
        <>
          {why.outdated && <p className="font-medium" data-why-outdated="">{t('specs.rules.why.outdated')}</p>}
          <Answer answer={why.answer} date={date} />
          {why.askedAt && <p className="text-foreground/70">{t('specs.rules.why.askedOn', { date: date(why.askedAt) })}</p>}
        </>
      )}
      {!waiting && why?.state === 'failed' && <Notice tone="error">{t(jobErrorKey({ status: 'failed', errorCode: why.errorCode }) ?? 'specs.agent.errors.turnFailed')}</Notice>}
      {projectId && !waiting && why?.state === 'failed' && <JobTrouble projectId={projectId} errorCode={why.errorCode} at={null} />}
      {!waiting && !problem && why?.state === 'none' && !why.named && <p data-why-not-asked="">{t('specs.rules.why.notAsked')}</p>}
      {problem && !problem.silent && (
        <div data-why-problem={problem.key}>
          <OrConnectAi problem={problem}><Notice tone="error">{t(problem.key, problem.values)}</Notice></OrConnectAi>
        </div>
      )}
      {!waiting && why?.kept && <p className="text-foreground/70" data-why-kept="">{t('specs.rules.why.kept')}</p>}
      {!waiting && why && (why.canKeep || why.canAsk) && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {why.canKeep && (
            <SecondaryButton className="h-8 px-3 text-label-sm" onClick={keep} aria-disabled={busy === 'keeping' || undefined} aria-label={t('specs.rules.why.keepLabel', values)} data-why-keep="">
              {t('specs.rules.why.keep')}
            </SecondaryButton>
          )}
          {why.canAsk && (why.state !== 'none' || why.named) && (
            <SecondaryButton className="h-8 px-3 text-label-sm" onClick={ask} aria-label={t(why.state === 'none' ? 'specs.rules.why.historyLabel' : 'specs.rules.why.againLabel', values)} data-why-again="">
              {t(why.state === 'none' ? 'specs.rules.why.history' : 'specs.rules.why.again')}
            </SecondaryButton>
          )}
        </div>
      )}
    </div>
  )
}

/** The id of a rule's answer, for its button. */
export const useWhyPanelId = (): string => `why-${useId()}`
