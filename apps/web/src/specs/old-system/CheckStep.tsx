/**
 * OLD-1, the step **Check**: the rules that were read beside their code (OLD-3), with the run that does it and the ones that wait
 * for a person; below, the second look (RUL-6), which looks for what is missing altogether.
 */
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { OldSystemStepOf, SpecProjectDetail } from '@nexgile/platform-client'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { formatNumber } from '../../format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { SPECS_LINK_WRAP } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { featurePath, featuresPath, placeHref, recoveryPath } from '../paths'
import { projectAllows } from '../permissions'
import { readRecoveryQuery, recoverySearch, type RecoveryQuery } from '../recovery/model'
import { RunView } from '../recovery/RunView'
import { Fact, Facts } from './Facts'

type Numbers = NonNullable<OldSystemStepOf<'check'>['numbers']>

/** What is counted beside the rules that agree, in this order; what is nothing is left out. */
const FACTS = ['again', 'toAccept', 'person', 'decided', 'left', 'hidden', 'noCode', 'reworded'] as const
const FACT_KEYS = {
  again: 'specs.oldSystem.check.rules.again',
  toAccept: 'specs.oldSystem.check.rules.toAccept',
  person: 'specs.oldSystem.check.rules.person',
  decided: 'specs.oldSystem.check.rules.decided',
  left: 'specs.oldSystem.check.rules.left',
  hidden: 'specs.oldSystem.check.rules.hidden',
  noCode: 'specs.oldSystem.check.rules.noCode',
  reworded: 'specs.oldSystem.check.rules.reworded',
} as const satisfies Record<(typeof FACTS)[number], string>

export interface WordsToAccept {
  href: string
  all: { isBusy: boolean; onPress(): Promise<void> } | null
}

/** What came of reading each rule beside its code, and the way to those that wait for a person in a run that is not shown here. */
export function CheckedRules({ rules, shownRun, runHref, ruleHref, mayEdit, list = null, accept = null }: {
  rules: NonNullable<Numbers['rules']>
  shownRun: string | null
  runHref(runId: string): string
  /** A rule in its feature, with its sources open. */
  ruleHref(feature: string, anchor: string): string
  /** Says that lines of code still fit a rule in new words. */
  mayEdit: boolean
  /** Where the rules stand one by one beside their code, when no run shows them here: those that were checked while they were written. */
  list?: { href: string; onOpen(): void } | null
  /** Where the first new words are read and accepted, and all of that run at once for who may. */
  accept?: WordsToAccept | null
}) {
  const { t } = useTranslation()
  const elsewhere = rules.personIn.filter((r) => r.runId !== shownRun)
  const isChecked = rules.withCode > rules.left
  const more = rules.reworded - rules.rewordedFirst.length
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {(isChecked || rules.reworded > 0) && (
        <Facts>
          {isChecked && <Fact name="agree" label={t('specs.oldSystem.check.rules.agree')}>{t('specs.oldSystem.of', { part: formatNumber(rules.agree), all: formatNumber(rules.withCode) })}</Fact>}
          {FACTS.map((name) => rules[name] > 0 && <Fact key={name} name={name} label={t(FACT_KEYS[name])}>{formatNumber(rules[name])}</Fact>)}
        </Facts>
      )}
      {accept && rules.toAccept > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm" data-old-check-words={rules.toAccept}>
          <ShellLink href={accept.href} className={SPECS_LINK_WRAP} data-old-step-accept="">{t('specs.oldSystem.next.accept')}</ShellLink>
          {accept.all && <SecondaryButton onClick={() => void accept.all!.onPress()} disabled={accept.all.isBusy} aria-busy={accept.all.isBusy || undefined} data-old-step-accept-all="">{t('specs.suggestions.dock.acceptAll')}</SecondaryButton>}
        </div>
      )}
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.oldSystem.check.rules.how')}</p>
      {rules.reworded > 0 && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-old-check-reworded={rules.reworded}>
          <p className="max-w-3xl">{t(mayEdit ? 'specs.oldSystem.check.rules.rewordedHow' : 'specs.oldSystem.check.rules.rewordedWhy', { stillRight: t('specs.sources.code.stillRight') })}</p>
          <ul role="list" className="flex min-w-0 flex-col gap-1.5">
            {rules.rewordedFirst.map((r) => (
              <li key={`${r.name} ${r.anchor}`}>
                <ShellLink href={ruleHref(r.name, r.anchor)} className={SPECS_LINK_WRAP}>{t('specs.oldSystem.check.rules.rewordedRule', { rule: writtenAnchorId(r.anchor).id, feature: r.title })}</ShellLink>
              </li>
            ))}
            {more > 0 && <li>{t('specs.oldSystem.check.rules.rewordedMore', { count: more, number: formatNumber(more) })}</li>}
          </ul>
        </div>
      )}
      {list && !shownRun && isChecked && (
        <ShellLink href={list.href} onClick={list.onOpen} className={`w-fit text-label-sm ${SPECS_LINK_WRAP}`} data-old-check-list="">{t('specs.oldSystem.check.rules.list')}</ShellLink>
      )}
      {elsewhere.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-old-check-waiting={elsewhere.length}>
          {elsewhere.map((r) => (
            <li key={r.runId}>
              <ShellLink href={runHref(r.runId)} className={SPECS_LINK_WRAP}>{t('specs.oldSystem.check.rules.decide', { count: r.rules, number: formatNumber(r.rules) })}</ShellLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The second look at whole features, which finds rules that nobody wrote. */
export function SecondLooks({ numbers, featuresHref, under }: { numbers: Numbers; featuresHref: string; /** It stands under the checked rules, with a heading of its own. */ under: boolean }) {
  const { t } = useTranslation()
  const { features, looked, same, different, onlyDocument, onlyCode } = numbers
  return (
    <div className="flex min-w-0 flex-col gap-3" data-old-second-look="">
      {under && <h3 className="text-label font-semibold">{t('specs.oldSystem.check.look')}</h3>}
      {looked > 0 && (
        <Facts>
          <Fact name="looked" label={t('specs.oldSystem.check.looked')}>{t('specs.oldSystem.of', { part: formatNumber(looked), all: formatNumber(features) })}</Fact>
          <Fact name="same" label={t('specs.oldSystem.check.same')}>{formatNumber(same)}</Fact>
          <Fact name="different" label={t('specs.oldSystem.check.different')}>{formatNumber(different)}</Fact>
          <Fact name="onlyDocument" label={t('specs.oldSystem.check.onlyDocument')}>{formatNumber(onlyDocument)}</Fact>
          <Fact name="onlyCode" label={t('specs.oldSystem.check.onlyCode')}>{formatNumber(onlyCode)}</Fact>
        </Facts>
      )}
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.oldSystem.check.how')}</p>
      <ShellLink href={featuresHref} className={`w-fit text-label-sm ${SPECS_LINK_WRAP}`} data-old-step-more="">{t('specs.oldSystem.check.more')}</ShellLink>
    </div>
  )
}

export function CheckStep({ org, project, client, numbers, list, accept, seq, starting, onStarting, onChanged }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; numbers: OldSystemStepOf<'check'>['numbers']; list: { href: string; onOpen(): void } | null; accept: WordsToAccept | null; seq: number; starting: string | null; onStarting(id: string | null): void; onChanged(): void }) {
  const { session } = useSession()
  const { query, onQuery } = useRunQuery()
  if (!numbers) return null
  const { rules, runId } = numbers
  const looks = <SecondLooks numbers={numbers} featuresHref={featuresPath(org.slug, project.key)} under={rules !== null} />
  if (!rules) return looks
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <CheckedRules rules={rules} shownRun={runId} runHref={(id) => recoveryPath(org.slug, project.key, id)} ruleHref={(feature, anchor) => placeHref(featurePath(org.slug, project.key, feature), anchor)} mayEdit={projectAllows(project, 'document.edit')} list={list} accept={accept} />
      {runId && session && <RunView key={runId} org={org} project={project} client={client} runId={runId} userId={session.user.id} seq={seq} query={query} isStarting={starting === runId} onStarted={() => onStarting(null)} onQuery={onQuery} onChanged={onChanged} />}
      {looks}
    </div>
  )
}

/** What the page's address says of the run that a step shows. */
export function useRunQuery(): { query: RecoveryQuery; onQuery(next: Partial<RecoveryQuery>): void } {
  const search = useShellSearch()
  const query = useMemo(() => readRecoveryQuery(search), [search])
  const onQuery = useCallback((next: Partial<RecoveryQuery>) => navigateShell(`${window.location.pathname}${recoverySearch({ ...readRecoveryQuery(window.location.search), ...next, run: null }, window.location.search)}`, { replace: true }), [])
  return { query, onQuery }
}
