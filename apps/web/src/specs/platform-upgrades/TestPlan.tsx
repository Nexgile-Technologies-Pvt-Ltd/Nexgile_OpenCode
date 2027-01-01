/** What to test before an upgrade (IMP-9): the test cases of the features that touched components belong to, and what no case checks. Read when somebody opens it. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformRisk, PlatformTestPlan } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptOpen } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { featurePath, testCasePath } from '../paths'
import type { Place } from './Components'
import { upgradesProblem } from './model'
import { LINK, Panel, RiskBadge, VerdictBadge } from './parts'

const caseNumber = (key: string): number => Number(/(\d+)$/.exec(key)?.[1] ?? 0)

function Group({ title, text, total, shown, name, children }: { title: string; text?: string; total: number; shown: number; name: string; children: ReactNode }) {
  const { t } = useTranslation()
  if (total === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2" data-plan={name} data-plan-total={total}>
      <h3 className="font-semibold">{title}</h3>
      {text && <p className="text-label-sm text-foreground/80">{text}</p>}
      <ul className={`${SPECS_PANEL} flex min-w-0 flex-col divide-y divide-border text-label-sm`}>{children}</ul>
      {total > shown && <p className="text-label-sm text-foreground/70">{t('specs.upgrades.plan.more', { count: total - shown, formatted: formatNumber(total - shown) })}</p>}
    </div>
  )
}
function Row({ verdict, risk, children }: { verdict: 'touched' | 'maybe'; risk: PlatformRisk; children: ReactNode }) {
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-5" data-plan-row={verdict}>
      <span className="min-w-0 flex-1 basis-56 wrap-anywhere">{children}</span>
      <span className="flex flex-wrap items-center gap-2"><VerdictBadge list={verdict} /><RiskBadge risk={risk} /></span>
    </li>
  )
}

export function PlanView({ plan, at, onRun }: { plan: PlatformTestPlan; at: Place; onRun?: (plan: PlatformTestPlan) => void }) {
  const { t } = useTranslation()
  const active = plan.cases.filter((c) => c.active).length
  const feature = (f: { name: string; title: string }) => <ShellLink href={featurePath(at.orgSlug, at.projectKey, f.name)} className={LINK}><span dir="auto">{f.title}</span></ShellLink>
  const isEmpty = plan.casesInAll + plan.rulesWithoutCaseInAll + plan.featuresWithoutCaseInAll + plan.objectsWithoutFeatureInAll === 0
  if (isEmpty) return <p className="text-label-sm" data-plan-empty="">{t('specs.upgrades.plan.empty')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {onRun && active > 0 && <SecondaryButton className="self-start" onClick={() => onRun(plan)} data-plan-run={active}>{t('specs.upgrades.plan.run', { count: active, formatted: formatNumber(active) })}</SecondaryButton>}
      <Group name="cases" title={t('specs.upgrades.plan.cases')} text={plan.cases.some((c) => !c.active) ? t('specs.upgrades.plan.drafts') : undefined} total={plan.casesInAll} shown={plan.cases.length}>
        {plan.cases.map((c) => (
          <Row key={c.id} verdict={c.verdict} risk={c.risk}>
            <ShellLink href={testCasePath(at.orgSlug, at.projectKey, caseNumber(c.key))} className={LINK}>{c.key}</ShellLink> <span dir="auto">{c.title}</span>
            {!c.active && ` (${t('specs.upgrades.plan.notActive')})`} <span className="text-foreground/70">{t('specs.upgrades.plan.of')} {feature(c.feature)}</span>
          </Row>
        ))}
      </Group>
      <Group name="rules" title={t('specs.upgrades.plan.rules')} text={t('specs.upgrades.plan.rulesText')} total={plan.rulesWithoutCaseInAll} shown={plan.rulesWithoutCase.length}>
        {plan.rulesWithoutCase.map((r, i) => (
          <Row key={`${r.feature.documentId} ${r.ref ?? i}`} verdict={r.verdict} risk={r.risk}>
            {r.ref && <><code dir="ltr">{r.ref}</code>{' '}</>}<span dir="auto">{r.text}</span> <span className="text-foreground/70">{t('specs.upgrades.plan.of')} {feature(r.feature)}</span>
          </Row>
        ))}
      </Group>
      <Group name="features" title={t('specs.upgrades.plan.features')} total={plan.featuresWithoutCaseInAll} shown={plan.featuresWithoutCase.length}>
        {plan.featuresWithoutCase.map((f) => <Row key={f.documentId} verdict={f.verdict} risk={f.risk}>{feature(f)}</Row>)}
      </Group>
      <Group name="objects" title={t('specs.upgrades.plan.objects')} text={t('specs.upgrades.plan.objectsText')} total={plan.objectsWithoutFeatureInAll} shown={plan.objectsWithoutFeature.length}>
        {plan.objectsWithoutFeature.map((o) => <Row key={o.id} verdict={o.verdict} risk={o.risk}><span dir="ltr">{t('specs.upgrades.component.name', { type: o.type, name: o.name })}</span></Row>)}
      </Group>
    </div>
  )
}

export function TestPlan({ client, params, at, round, onRun }: { client: SpecsClient; params: { orgId: string; projectId: string; upgradeId: string }; at: Place; round: number; onRun?: (plan: PlatformTestPlan) => void }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId, projectId, upgradeId } = params
  const [isOpen, setOpen] = useKeptOpen('test-plan')
  const [state, setState] = useState<{ plan: PlatformTestPlan | null; error: unknown }>({ plan: null, error: null })
  const [again, setAgain] = useState(0)
  const reads = useRef(0)
  useEffect(() => {
    if (!isOpen) return
    const mine = ++reads.current
    client.call('specs.platform.upgrades.testPlan', { params: { orgId, projectId, upgradeId } }).then(
      (plan) => mine === reads.current && setState({ plan, error: null }),
      (error: unknown) => mine === reads.current && setState({ plan: null, error }),
    )
    return () => {
      reads.current += 1
    }
  }, [client, orgId, projectId, upgradeId, isOpen, round, again])
  return (
    <Panel
      id={`${id}-plan`}
      title={t('specs.upgrades.plan.title')}
      action={<SecondaryButton aria-expanded={isOpen} aria-controls={`${id}-body`} onClick={() => setOpen(!isOpen)} data-plan-open="">{t(isOpen ? 'specs.upgrades.plan.hide' : 'specs.upgrades.plan.show')}</SecondaryButton>}
    >
      <p className="max-w-3xl text-label-sm text-foreground/80">{t('specs.upgrades.plan.intro')}</p>
      <div id={`${id}-body`} hidden={!isOpen}>
        {isOpen && !state.plan && !state.error && <SkeletonRows rows={3} label={t('specs.upgrades.plan.loading')} />}
        {isOpen && state.error !== null && <SpecsProblemNotice problem={upgradesProblem(state.error)} onRetry={() => setAgain((n) => n + 1)} />}
        {isOpen && state.plan && <PlanView plan={state.plan} at={at} onRun={onRun} />}
      </div>
    </Panel>
  )
}
