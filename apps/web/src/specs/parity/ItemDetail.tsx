/**
 * One feature or rule of a parity plan (RPL-1.2): both sides beside each other, what the agent found, what was decided
 * and why it needs another look, the test that proves it, a feature's rules, and its history.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ParityEntity, ParityEvent, ParityItem, ParityItemDetail, ParityPassed, ParityPlan } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { AddSomebody } from '../components/AddSomebody'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { testCasePath, testRunPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { ActButtons, type ParityAct } from './ItemsTable'
import { entityLabel, EVENT_KEYS, LOOK_AGAIN_KEYS, STATE_KEYS } from './model'
import { ALONE, ComparedLine, FeatureName, ProposalLine, RuleWords, StateBadge } from './parts'

export interface ItemDetailViewProps {
  orgSlug: string
  projectKey: string
  plan: ParityPlan
  item: ParityItemDetail
  /** The documents of both sides by their ids, for the links. */
  documents: ReadonlyMap<string, string>
  busy: boolean
  testsOn: boolean
  backHref: string
  /** Where somebody is added to the project; null for whoever may not. */
  membersHref: string | null
  previous: { href: string; name: string } | null
  next: { href: string; name: string } | null
  parent: { href: string; name: string } | null
  onAct(act: ParityAct, items: readonly ParityItem[]): void
  onRefuseDrop(items: readonly ParityItem[]): void
  onPair(): void
  onProof(): void
  /** What a request said, and the rules of a feature. */
  status?: ReactNode
  children?: ReactNode
}

function Part({ title, children, ...rest }: { title: string; children: ReactNode } & Record<`data-${string}`, string>) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`} {...rest}>
      <h3 id={id} className="text-label-sm font-semibold">{title}</h3>
      {children}
    </section>
  )
}

function SideOf({ entities, rule, orgSlug, projectKey, documents, marked, none }: { entities: readonly ParityEntity[]; rule: boolean; orgSlug: string; projectKey: string | null; documents: ReadonlyMap<string, string>; marked?: readonly string[]; none: string }) {
  if (entities.length === 0) return <p className="text-label-sm text-foreground/70">{none}</p>
  return (
    <ul className="flex min-w-0 flex-col gap-3">
      {entities.map((e) => (
        <li key={e.ruleId ?? e.featureId ?? e.name} className="flex min-w-0 flex-col gap-1 text-label-sm">
          <FeatureName entity={rule ? { ...e, gone: null } : e} orgSlug={orgSlug} projectKey={projectKey} documents={documents} strong={!rule} />
          {rule && <span className="text-body wrap-anywhere"><RuleWords entity={e} marked={marked} /></span>}
        </li>
      ))}
    </ul>
  )
}

function Passed({ label, passed, orgSlug, projectKey, which }: { label: string; passed: ParityPassed | null; orgSlug: string; projectKey: string; which: 'old' | 'new' }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  return (
    <div className="flex min-w-0 flex-wrap gap-x-1.5" data-parity-passed={passed ? which : undefined}>
      <dt className="font-medium">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">
        {passed ? <><ShellLink href={testRunPath(orgSlug, projectKey, passed.runId)} className="underline underline-offset-2"><span {...nameProps(passed.runName, 200)} /></ShellLink>{passed.at && <> · {dateTime(passed.at)}</>}</> : <span className="text-foreground/70">{t('specs.parity.proof.notYet')}</span>}
      </dd>
    </div>
  )
}

function HistoryEntry({ event }: { event: ParityEvent }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const { by, none } = event.kind === 'paired' && event.names.length === 0 ? { by: 'specs.parity.event.unpaired', none: 'specs.parity.event.unpairedNobody' } : EVENT_KEYS[event.kind]
  const values = {
    name: event.by?.name ?? '',
    names: formatList(event.names),
    state: event.state ? t(STATE_KEYS[event.state]) : '',
    why: event.why.map((w) => t(LOOK_AGAIN_KEYS[w])).join('; '),
  }
  return (
    <li className="flex min-w-0 flex-col gap-0.5 border-l-2 border-border pl-3 text-label-sm" data-parity-event={event.kind}>
      <span className="wrap-anywhere">
        {t(event.by?.name ? by : none, values)}
        {event.fromAgent && <> ({t('specs.parity.event.fromAgent')})</>}
        <span className="text-foreground/70"> · <time dateTime={event.at}>{dateTime(event.at)}</time></span>
      </span>
      {event.kind === 'drop_asked' && event.second?.name && <span>{t('specs.parity.event.asked', { name: event.second.name })}</span>}
      {event.reason && <span className="whitespace-pre-wrap wrap-anywhere">{event.reason}</span>}
      {event.oldText !== null && <span className="wrap-anywhere text-foreground/80">{t('specs.parity.event.oldWords', { text: event.oldText })}</span>}
      {event.newTexts.map((n, i) => <span key={i} className="wrap-anywhere text-foreground/80">{t('specs.parity.event.newWords', { text: n.ref ? `${n.ref} ${n.text}` : n.text })}</span>)}
    </li>
  )
}

export function ItemDetailView({ orgSlug, projectKey, plan, item, documents, busy, testsOn, backHref, membersHref, previous, next, parent, onAct, onRefuseDrop, onPair, onProof, status, children }: ItemDetailViewProps) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const heading = useRef<HTMLHeadingElement>(null)
  // a move from the list, or to the next one: the heading is read, and Tab goes on from here
  useEffect(() => heading.current?.focus(), [item.id])
  const rule = item.level === 'rule'
  const { decision, lookAgain, proposal, compared, numbers, proof } = item
  const mayChange = plan.mayDecide && item.old !== null
  // deciding on the last rule decides nothing about the feature itself: say so, or it stands there as open without a word
  const allRulesDecided = mayChange && !rule && item.state === 'open' && !item.waiting && item.rules !== null && item.rules.total > 0 && item.rules.open === 0
  const then = lookAgain !== null && decision !== null && (decision.oldText !== null || decision.newTexts.length > 0)
  const link = 'text-label-sm text-foreground/70 underline-offset-2 hover:text-accent hover:underline'
  return (
    <article className="flex min-w-0 flex-col gap-4" data-parity-item={item.id}>
      <nav aria-label={t('specs.parity.detail.nav')} className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
        <ShellLink href={backHref} className={link} data-parity-back="">{t('specs.parity.detail.back')}</ShellLink>
        {parent && <ShellLink href={parent.href} className={link} data-parity-parent="">{t('specs.parity.detail.parent', { name: parent.name })}</ShellLink>}
        {previous && <ShellLink href={previous.href} className={link} title={previous.name} data-parity-previous="">{t('specs.parity.detail.previous')}</ShellLink>}
        {next && <ShellLink href={next.href} className={link} title={next.name} data-parity-next="">{t('specs.parity.detail.next')}</ShellLink>}
      </nav>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h2 ref={heading} tabIndex={-1} className="min-w-0 text-label-lg font-semibold wrap-anywhere focus-visible:outline-none">{entityLabel(item.old ?? item.new[0]!)}</h2>
        <StateBadge item={item} />
      </div>
      {item.late && <p className="text-label-sm text-foreground/70">{t('specs.parity.lateSince', { time: dateTime(item.since) })}</p>}
      {allRulesDecided && <p className="text-label-sm" data-parity-rules-decided="">{t('specs.parity.detail.rulesDecided')}</p>}
      {status}
      <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label={t('specs.parity.detail.actions')}>
        <ActButtons items={[item]} plan={plan} busy={busy} onAct={onAct} onRefuseDrop={onRefuseDrop}>
          {mayChange && <SecondaryButton onClick={onPair} disabled={busy} aria-disabled={busy} data-parity-pair="">{t(item.new.length > 0 ? 'specs.parity.act.changePairs' : 'specs.parity.act.pair')}</SecondaryButton>}
        </ActButtons>
      </div>

      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        <Part title={t('specs.parity.detail.oldSide', { name: plan.old.projectName })} data-parity-side="old">
          <SideOf entities={item.old ? [item.old] : []} rule={rule} orgSlug={orgSlug} projectKey={plan.old.mayRead ? (plan.old.project?.key ?? null) : null} documents={documents} marked={numbers?.old} none={t('specs.parity.onlyNewSide')} />
        </Part>
        <Part title={t('specs.parity.detail.newSide', { name: plan.new.projectName })} data-parity-side="new">
          <SideOf entities={item.new} rule={rule} orgSlug={orgSlug} projectKey={projectKey} documents={documents} marked={numbers?.new} none={t('specs.parity.noPair')} />
        </Part>
      </div>
      {numbers && <p className="text-label-sm" data-parity-numbers-differ="">{t('specs.parity.detail.numbersDiffer', { old: numbers.old.length > 0 ? formatList(numbers.old) : t('specs.parity.detail.noNumber'), new: numbers.new.length > 0 ? formatList(numbers.new) : t('specs.parity.detail.noNumber') })}</p>}

      {proposal && (
        <Part title={t(proposal.state === 'waiting' ? 'specs.parity.detail.proposed' : proposal.state === 'accepted' ? 'specs.parity.detail.proposalAccepted' : 'specs.parity.detail.proposalRefused')} data-parity-proposal-box={proposal.state}>
          <ProposalLine proposal={proposal} />
          {proposal.note && <p className="text-label-sm wrap-anywhere">{proposal.note}</p>}
          <p className="text-label-sm text-foreground/70">{proposal.by?.name ? t('specs.parity.detail.agentFor', { name: proposal.by.name, time: dateTime(proposal.at) }) : t('specs.parity.detail.agentAt', { time: dateTime(proposal.at) })}</p>
        </Part>
      )}
      {compared && (
        <Part title={t('specs.parity.detail.compared')} data-parity-compared="">
          <ComparedLine compared={compared} />
          {compared.with.length > 0 && <ul className="flex min-w-0 flex-col gap-1 text-label-sm">{compared.with.map((e) => <li key={e.ruleId ?? e.name}><RuleWords entity={e} marked={numbers?.new} /></li>)}</ul>}
        </Part>
      )}

      {decision && (
        <Part title={t(lookAgain ? 'specs.parity.detail.decidedBefore' : item.waiting ? 'specs.parity.detail.asked' : 'specs.parity.detail.decided', { state: t(STATE_KEYS[decision.state]) })} data-parity-decision={decision.state}>
          <p className="text-label-sm text-foreground/70">{decision.by?.name ? t('specs.parity.detail.byAt', { name: decision.by.name, time: dateTime(decision.at) }) : dateTime(decision.at)}</p>
          {decision.reason && <p className="whitespace-pre-wrap text-label-sm wrap-anywhere">{decision.reason}</p>}
          {item.waiting && !item.nobodyAgrees && <p className="text-label-sm">{decision.second?.name ? t('specs.parity.detail.waitsFor', { name: decision.second.name }) : t('specs.parity.detail.waitsForAdmin')}</p>}
          {item.nobodyAgrees && <p className={ALONE} data-parity-nobody-agrees="">{t('specs.parity.detail.nobodyAgrees')}<AddSomebody href={membersHref} /></p>}
          {decision.agreedAt && <p className="text-label-sm text-foreground/70">{t('specs.parity.detail.agreed', { name: decision.agreedBy?.name ?? t('specs.members.unnamed'), time: dateTime(decision.agreedAt) })}</p>}
          {lookAgain && (
            <div className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-parity-why={lookAgain.why.join(' ')}>
              <p>{t('specs.parity.detail.lookAgain', { time: dateTime(lookAgain.at) })}</p>
              <ul className="list-disc pl-5">{lookAgain.why.map((w) => <li key={w}>{t(LOOK_AGAIN_KEYS[w])}</li>)}</ul>
            </div>
          )}
          {then && (
            <div className="grid min-w-0 gap-3 text-label-sm md:grid-cols-2" data-parity-then="">
              <p className="wrap-anywhere"><span className="block text-foreground/70">{t('specs.parity.detail.oldThen')}</span>{decision.oldText ?? '\u2013'}</p>
              <div className="wrap-anywhere"><span className="block text-foreground/70">{t('specs.parity.detail.newThen')}</span>{decision.newTexts.map((n, i) => <p key={i}>{n.ref ? `${n.ref} ` : ''}{n.text}</p>)}</div>
            </div>
          )}
        </Part>
      )}

      {children}

      {item.onlyNew.length > 0 && (
        <Part title={t('specs.parity.detail.onlyNew', { count: item.onlyNew.length, formatted: formatNumber(item.onlyNew.length) })} data-parity-only-new={String(item.onlyNew.length)}>
          <p className="text-label-sm text-foreground/70">{t('specs.parity.detail.onlyNewHint')}</p>
          <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-label-sm">{item.onlyNew.map((e) => <li key={e.ruleId ?? e.name}><RuleWords entity={e} /></li>)}</ul>
        </Part>
      )}

      {item.old && testsOn && (
        <Part title={t('specs.parity.proof.heading')} data-parity-proof-box="">
          {proof.testCase ? (
            <dl className="flex min-w-0 flex-col gap-1 text-label-sm">
              <div className="flex min-w-0 flex-wrap gap-x-1.5"><dt className="font-medium">{t('specs.parity.proof.testCase')}</dt><dd className="min-w-0 wrap-anywhere"><ShellLink href={testCasePath(orgSlug, projectKey, Number(proof.testCase.key.split('-').at(-1)))} className="underline underline-offset-2">{proof.testCase.key} {proof.testCase.title}</ShellLink></dd></div>
              <Passed label={t('specs.parity.proof.old')} passed={proof.old} orgSlug={orgSlug} projectKey={projectKey} which="old" />
              <Passed label={t('specs.parity.proof.new')} passed={proof.new} orgSlug={orgSlug} projectKey={projectKey} which="new" />
            </dl>
          ) : (
            <p className="text-label-sm text-foreground/70">{t(rule ? 'specs.parity.proof.none' : 'specs.parity.proof.noneFeature')}</p>
          )}
          {mayChange && <div><SecondaryButton onClick={onProof} disabled={busy} aria-disabled={busy} data-parity-prove="">{t(proof.testCase ? 'specs.parity.proof.change' : 'specs.parity.proof.name')}</SecondaryButton></div>}
        </Part>
      )}

      {item.history.length > 0 && (
        <Part title={t('specs.parity.detail.history')} data-parity-history={String(item.history.length)}>
          <ol className="flex min-w-0 flex-col gap-3">{item.history.map((e) => <HistoryEntry key={e.id} event={e} />)}</ol>
        </Part>
      )}
    </article>
  )
}
