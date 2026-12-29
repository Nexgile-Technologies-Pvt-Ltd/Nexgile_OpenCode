/**
 * The rules that the agent proposed for the project's test cases, `/o/:orgSlug/specs/:projectKey/tests/links` (DBR-7): by
 * feature and rule, each with the cases that would check it and why the agent thinks so.
 *
 * - A person who may write test cases accepts or declines them: all of one rule, or those that are ticked. An accepted one
 *   counts from then on, a declined one is not proposed again. Somebody who only reads sees the list without the controls.
 * - How many cases have no rule and no criterion, with a link to them in the list of cases, and **Ask the agent**, which
 *   opens a new chat with the request filled in; nothing is sent.
 * - `?feature=<document id>` lists one feature's. At most 200 are listed; the next ones follow when these are decided.
 * - The list is read again when something in the project changes. What the person ticked stays ticked while it is listed.
 */
import { SPECS_FILTER_SELECT as SELECT } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail, TestRuleLinkList } from '@nexgile/platform-client'
import { Scale } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { useNewScreens } from '../hooks/useNewScreens'
import { ShellLink, SkeletonRows } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { featurePath, isDocumentId, testCasePath, testLinksPath, testsPath } from '../paths'
import { onPartsOnly } from '../permissions'
import { openChatWithSkill } from './draft-with-agent'
import type { TestsProblem } from './errors'
import { TestsNav, TestsProblemNotice } from './parts'
import { caseKeyOf, coverageWords, decidedWords, groupLinks, ruleName, rulesProblem, type RuleDecision, type RuleGroup, type Words } from './rules-model'

const BUTTON = 'px-3 text-label-sm'
const LINK = 'rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

interface Place {
  orgSlug: string
  projectKey: string
}

interface GroupProps {
  group: RuleGroup
  at: Place
  mayDecide: boolean
  isBusy: boolean
  ticked: ReadonlySet<string>
  onTick(ids: readonly string[], on: boolean): void
  onDecide(decision: RuleDecision, ids: readonly string[]): void
}

/** A rule with the cases that were proposed for it. */
function RuleProposals({ group: { rule, links }, at, mayDecide, isBusy, ticked, onTick, onDecide }: GroupProps) {
  const { t } = useTranslation()
  const name = ruleName(rule)
  const ids = links.map((l) => l.id)
  const all = ids.every((id) => ticked.has(id))
  const box = useRef<HTMLInputElement>(null)
  const some = !all && ids.some((id) => ticked.has(id))
  useEffect(() => {
    if (box.current) box.current.indeterminate = some
  }, [some])
  return (
    <li className="flex min-w-0 flex-col gap-3 px-4 py-4 text-label-sm" data-rule-proposals={rule.ref ?? rule.id}>
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2">
        {mayDecide && <input ref={box} type="checkbox" className="mt-1 size-4 shrink-0" checked={all} disabled={isBusy} aria-label={t('specs.tests.rules.tickRule', { rule: name })} onChange={(event) => onTick(ids, event.target.checked)} data-rule-tick="" />}
        <p className="min-w-0 flex-1 basis-60 wrap-anywhere" data-rule-text="">
          {rule.ref && <span className="font-mono text-accent">{rule.ref}</span>} <bdi>{rule.text}</bdi>
        </p>
        {mayDecide && (
          <div className="flex flex-wrap gap-2">
            {(['accept', 'decline'] as const).map((decision) => (
              <SecondaryButton key={decision} className={BUTTON} disabled={isBusy} aria-label={t(decision === 'accept' ? 'specs.tests.rules.acceptRule' : 'specs.tests.rules.declineRule', { count: ids.length, rule: name })} onClick={() => onDecide(decision, ids)} data-rule-decide={decision}>
                {t(decision === 'accept' ? 'specs.tests.rules.acceptAll' : 'specs.tests.rules.declineAll', { count: ids.length })}
              </SecondaryButton>
            ))}
          </div>
        )}
      </div>
      <ul className={`flex min-w-0 flex-col gap-2 ${mayDecide ? 'ps-7' : ''}`}>
        {links.map((link) => {
          const key = caseKeyOf(link)
          return (
            <li key={link.id} className="flex min-w-0 items-start gap-3" data-rule-proposal={key}>
              {mayDecide && <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={ticked.has(link.id)} disabled={isBusy} aria-label={t('specs.tests.rules.tickCase', { case: key, rule: name })} onChange={(event) => onTick([link.id], event.target.checked)} data-rule-proposal-tick="" />}
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="min-w-0 wrap-anywhere">
                  <ShellLink href={testCasePath(at.orgSlug, at.projectKey, link.case.number)} className={LINK}>
                    <span className="font-mono text-accent">{key}</span> <bdi>{link.case.title}</bdi>
                  </ShellLink>
                  {link.case.originKey && <span className="text-foreground/70"> (<bdi data-rule-proposal-origin="">{link.case.originKey}</bdi>)</span>}
                </p>
                {link.reason && <p className="min-w-0 text-foreground/70 wrap-anywhere" data-rule-proposal-reason=""><bdi>{link.reason}</bdi></p>}
              </div>
            </li>
          )
        })}
      </ul>
    </li>
  )
}

export interface TestLinksViewProps extends Omit<GroupProps, 'group' | 'mayDecide'> {
  list: TestRuleLinkList
  /** The feature document that is asked for; null for all. */
  feature: string | null
  onFeature(documentId: string | null): void
  /** Opens the agent with the request; absent while the agent cannot be asked. */
  onAsk?: ((from: Element) => void) | undefined
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function TestLinksView({ list, feature, onFeature, onAsk, ...row }: TestLinksViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const { at, isBusy, ticked, onTick, onDecide } = row
  const { items, total, counts, mayDecide } = list
  const groups = useMemo(() => groupLinks(items), [items])
  const coverage = coverageWords(counts)
  const waiting = list.features.filter((f) => f.proposed > 0 || f.documentId === feature)
  const chosen = items.filter((l) => ticked.has(l.id)).map((l) => l.id)
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 text-label-sm">
        <p className="min-w-0 wrap-anywhere" data-rules-coverage={`${counts.withoutRule}/${counts.cases}`}>
          {t(coverage.key, coverage.values)}
          {counts.withoutRule > 0 && <> <ShellLink href={testsPath(at.orgSlug, at.projectKey, '?rule=none')} className={`${LINK} underline`} data-rules-without="">{t('specs.tests.rules.showWithout')}</ShellLink></>}
        </p>
        {onAsk && counts.withoutRule > 0 && <SecondaryButton className={BUTTON} onClick={(event) => onAsk(event.currentTarget)} data-rules-ask="">{t('specs.tests.rules.ask')}</SecondaryButton>}
      </div>
      {(waiting.length > 1 || feature !== null) && (
        <div className="flex min-w-0 max-w-full flex-col gap-1 self-start">
          <label htmlFor={`${id}-feature`} className="text-label-sm font-medium">{t('specs.tests.rules.feature')}</label>
          <select id={`${id}-feature`} className={`${SELECT} max-w-full`} value={feature ?? ''} onChange={(event) => onFeature(event.target.value || null)} data-rules-feature="">
            <option value="">{t('specs.tests.rules.allFeatures')}</option>
            {waiting.map((f) => <option key={f.documentId} value={f.documentId}>{t('specs.tests.rules.featureOption', { feature: f.title, proposed: f.proposed })}</option>)}
            {feature !== null && !waiting.some((f) => f.documentId === feature) && <option value={feature}>{t('specs.tests.rules.oneFeature')}</option>}
          </select>
        </div>
      )}
      {items.length === 0 ? (
        <ProjectEmpty icon={Scale} data-rules-empty="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{t(feature === null ? 'specs.tests.rules.empty' : 'specs.tests.rules.emptyFeature')}</p>
        </ProjectEmpty>
      ) : (
        <>
          {mayDecide && (
            <div className="sticky top-0 z-10 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-sunken px-4 py-2 text-label-sm" role="group" aria-label={t('specs.tests.rules.decideTicked')} data-rules-bar={chosen.length}>
              <label className="inline-flex items-center gap-3">
                <input type="checkbox" className="size-4" checked={chosen.length === items.length} disabled={isBusy} onChange={(event) => onTick(items.map((l) => l.id), event.target.checked)} data-rules-tick-all="" />
                {t('specs.tests.rules.tickAll')}
              </label>
              <span aria-live="polite" data-rules-ticked="">{t('specs.tests.rules.ticked', { count: chosen.length })}</span>
              <span className="ms-auto flex flex-wrap gap-2">
                <PrimaryButton className={BUTTON} disabled={isBusy || chosen.length === 0} onClick={() => onDecide('accept', chosen)} data-rules-decide="accept">{t('specs.tests.rules.accept')}</PrimaryButton>
                <SecondaryButton className={BUTTON} disabled={isBusy || chosen.length === 0} onClick={() => onDecide('decline', chosen)} data-rules-decide="decline">{t('specs.tests.rules.decline')}</SecondaryButton>
              </span>
            </div>
          )}
          {groups.map((f) => (
            <section key={f.documentId} className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-${f.documentId}`} data-rules-of={f.name}>
              <h3 id={`${id}-${f.documentId}`} className="min-w-0 text-label font-semibold wrap-anywhere">
                <ShellLink href={featurePath(at.orgSlug, at.projectKey, f.name)} className={LINK}><span {...nameProps(f.title || f.name, 160)} /></ShellLink>
              </h3>
              <ul className={`${SPECS_PANEL} divide-y divide-border`}>
                {f.rules.map((group) => <RuleProposals key={group.rule.id} group={group} mayDecide={mayDecide} {...row} />)}
              </ul>
            </section>
          ))}
          {total > items.length && <p className="text-label-sm text-foreground/70" data-rules-more="">{t('specs.tests.rules.listed', { listed: items.length, total })}</p>}
        </>
      )}
    </>
  )
}

const featureOf = (search: string): string | null => {
  const id = new URLSearchParams(search).get('feature')
  return id && isDocumentId(id) ? id.toLowerCase() : null
}

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; list: TestRuleLinkList }

function Links({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const feature = featureOf(useShellSearch())
  const [state, setState] = useState<State>({ status: 'loading' })
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [isBusy, setIsBusy] = useState(false)
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  /** What the last decision came to; `seq` so that the same sentence is said, and takes the focus, twice. */
  const [said, setSaid] = useState<{ words: Words[]; seq: number } | null>(null)
  const result = useRef<HTMLParagraphElement>(null)
  const reads = useRef(0)
  const sending = useRef(false)
  const asks = [useFlag('specs.agent_chat', org.orgId), useFlag('specs.agent_writes', org.orgId)].every(Boolean)
  const at: Place = { orgSlug: org.slug, projectKey: project.key }

  const read = useCallback(
    async (isQuiet: boolean) => {
      const mine = ++reads.current
      if (!isQuiet) setState({ status: 'loading' })
      try {
        const list = await client.call('specs.testCaseRules.list', { params: { orgId: org.orgId, projectId: project.id }, query: feature === null ? {} : { documentId: feature } })
        if (mine !== reads.current) return
        setState({ status: 'ready', list })
        setTicked((now) => new Set(list.items.map((l) => l.id).filter((linkId) => now.has(linkId))))
      } catch (error) {
        // a quiet read that failed leaves the list as it is: the next change or a visit reads it again
        if (mine === reads.current) setState((now) => (isQuiet && now.status === 'ready' ? now : { status: 'error', error }))
      }
    },
    [client, feature, org.orgId, project.id],
  )
  useEffect(() => {
    void read(false)
    return () => {
      reads.current += 1
    }
  }, [read])
  useProjectEvents(org.orgId, project.id, () => {
    if (!sending.current) void read(true)
  })
  // the entries go, and the button with them: the focus goes to what the decision came to
  useEffect(() => {
    if (said) result.current?.focus()
  }, [said])

  async function decide(decision: RuleDecision, linkIds: readonly string[]) {
    if (sending.current || linkIds.length === 0) return
    sending.current = true
    setIsBusy(true)
    setProblem(null)
    try {
      const answer = await client.call('specs.testCaseRules.decide', { params: { orgId: org.orgId, projectId: project.id }, body: { decision, linkIds: [...linkIds] } })
      await read(true)
      setSaid((before) => ({ words: decidedWords(decision, answer), seq: (before?.seq ?? 0) + 1 }))
    } catch (error) {
      setProblem(rulesProblem(error))
    } finally {
      sending.current = false
      setIsBusy(false)
    }
  }

  const newScreens = useNewScreens()
  const title = state.status === 'ready' && feature !== null ? state.list.features.find((f) => f.documentId === feature)?.title : undefined
  const ask = (from: Element) =>
    void openChatWithSkill({ orgId: org.orgId, projectId: project.id, request: title ? t('specs.tests.rules.requestFeature', { feature: title }) : t('specs.tests.rules.request'), source: null, from })
  return (
    <section className={newScreens ? 'flex min-w-0 flex-col gap-3.5' : 'spec-list-panel'} aria-labelledby={`${id}-title`} data-rules-page="">
      <TestsNav orgSlug={org.slug} projectKey={project.key} current="rules" />
      {newScreens ? (
        <h2 id={`${id}-title`} className="sr-only">{t('specs.tests.rules.title')}</h2>
      ) : (
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.tests.rules.title')}</h2>
          <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.tests.rules.intro')}</p>
        </div>
      )}
      <p ref={result} role="status" tabIndex={-1} className="rounded-md bg-accent/10 px-3 py-2 text-label-sm outline-none wrap-anywhere empty:hidden" data-rules-said="">
        {said ? said.words.map((w) => t(w.key, w.values)).join(' ') : ''}
      </p>
      <TestsProblemNotice problem={problem} />
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.tests.rules.loading')} />}
      {state.status === 'error' && <TestsProblemNotice problem={rulesProblem(state.error)} onRetry={() => void read(false)} />}
      {state.status === 'ready' && (
        <TestLinksView
          list={state.list}
          at={at}
          feature={feature}
          isBusy={isBusy}
          ticked={ticked}
          onFeature={(documentId) => navigateShell(testLinksPath(org.slug, project.key, documentId))}
          onAsk={asks && state.list.mayDecide ? ask : undefined}
          onTick={(ids, on) =>
            setTicked((now) => {
              const next = new Set(now)
              for (const linkId of ids) {
                if (on) next.add(linkId)
                else next.delete(linkId)
              }
              return next
            })
          }
          onDecide={(decision, ids) => void decide(decision, ids)}
        />
      )}
    </section>
  )
}

export default function TestLinksPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) =>
        // the cases of a whole project: not for somebody with a part of it
        onPartsOnly(project) ? (
          <NotFoundPage />
        ) : (
          <ProjectFrame orgSlug={org.slug} project={project} current="tests" own={{ fact: t('specs.tests.rules.fact') }}>
            <Links key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />
          </ProjectFrame>
        )
      }
    />
  )
}
