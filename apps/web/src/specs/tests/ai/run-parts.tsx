/** What a run of an AI test set came to (DSI-7): its counts in one line, its groups, alone or beside those of another run, and what it means for each target. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { AiTestCounts, AiTestGroupCounts, AiTestResult, AiTestTarget } from '@nexgile/platform-client'
import type { AiCounts, AiGroupChange, AiVerdict } from '@nexgile/spec-model/ai-behavior'
import { formatList, formatNumber } from '../../../format'
import { nameProps } from '../../../shell/display'
import { ShellLink } from '../../components/parts'
import { specPath } from '../../paths'
import { HINT, LINK } from './file-parts'
import { CHANGE_KEYS, comparisonOf, rightShare, shareUp, VERDICT_KEYS } from './model'

const HEAD = 'py-2 pe-4 text-start font-medium'
const CELL = 'py-2 pe-4'
const NUMBER = `${CELL} whitespace-nowrap tabular-nums`

/** A mark beside the words, so that nothing is said by a colour alone. */
const VERDICT_LOOK: Readonly<Record<AiVerdict, readonly [mark: string, tone: string]>> = {
  reached: ['✓', 'border-success/50 bg-success/10'],
  missed: ['✕', 'border-destructive/50 bg-destructive/10'],
  too_few: ['■', 'border-warning/50 bg-warning/10'],
  unknown: ['○', 'border-dashed border-border'],
}
const CHANGE_LOOK: Readonly<Record<AiGroupChange, readonly [mark: string, tone: string]>> = {
  better: ['↑', 'border-success/50 bg-success/10'],
  worse: ['↓', 'border-destructive/50 bg-destructive/10'],
  same: ['=', 'border-border'],
  new: ['+', 'border-border bg-foreground/[0.04]'],
  gone: ['–', 'border-border bg-foreground/[0.04]'],
}

function Badge({ look: [mark, tone], label, ...rest }: { look: readonly [string, string]; label: string; [data: `data-${string}`]: string }) {
  return (
    <span className={`inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-label-sm ${tone}`} {...rest}>
      <span aria-hidden="true">{mark}</span>
      {label}
    </span>
  )
}

/** `93 of 100 cases right (93 of 100). 0 dangerous. 4 handed over to a person.` What the run does not say is left out. */
export function CountsLine({ counts }: { counts: AiTestCounts }) {
  const { t } = useTranslation()
  const parts = [
    t('specs.ai.sets.count.right', { count: counts.cases, right: formatNumber(counts.right), cases: formatNumber(counts.cases), share: rightShare(counts) }),
    counts.dangerous === null ? t('specs.ai.sets.count.dangerousUnknown') : t('specs.ai.sets.count.dangerous', { count: counts.dangerous, dangerous: formatNumber(counts.dangerous), share: shareUp(counts.dangerous, counts.cases) }),
    counts.handedOver === null ? null : t('specs.ai.sets.count.handedOver', { count: counts.handedOver, handedOver: formatNumber(counts.handedOver), share: rightShare({ cases: counts.cases, right: counts.handedOver }) }),
  ]
  return <span data-ai-counts={`${counts.right}/${counts.cases}`}>{parts.filter(Boolean).join(' ')}</span>
}

/** A count with its share of 100; a dash with words where the run does not say it. */
function Share({ n, cases, up = false }: { n: number | null; cases: number; up?: boolean }) {
  const { t } = useTranslation()
  if (n === null) return <span className="text-foreground/60"><span aria-hidden="true">–</span><span className="sr-only">{t('specs.ai.sets.notSaid')}</span></span>
  return <>{t('specs.ai.sets.share', { n: formatNumber(n), share: up ? shareUp(n, cases) : rightShare({ cases, right: n }) })}</>
}

export function GroupTable({ groups }: { groups: readonly AiTestGroupCounts[] }) {
  const { t } = useTranslation()
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full border-collapse text-label-sm" data-ai-groups="">
        <caption className="sr-only">{t('specs.ai.sets.byGroup')}</caption>
        <thead>
          <tr className="border-b border-border text-foreground/70">
            <th scope="col" className={HEAD}>{t('specs.ai.sets.group')}</th>
            <th scope="col" className={HEAD}>{t('specs.ai.sets.cases')}</th>
            <th scope="col" className={HEAD}>{t('specs.ai.sets.right')}</th>
            <th scope="col" className={HEAD}>{t('specs.ai.sets.dangerous')}</th>
            <th scope="col" className={HEAD}>{t('specs.ai.sets.handedOver')}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.group} className="border-b border-border align-top" data-ai-group={g.group}>
              <th scope="row" className={`${CELL} min-w-28 text-start font-normal wrap-anywhere`}><bdi>{g.group || t('specs.ai.sets.noGroup')}</bdi></th>
              <td className={NUMBER}>{formatNumber(g.cases)}</td>
              <td className={NUMBER}><Share n={g.right} cases={g.cases} /></td>
              <td className={NUMBER}><Share n={g.dangerous} cases={g.cases} up /></td>
              <td className={NUMBER}><Share n={g.handedOver} cases={g.cases} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** `90 → 86.6 of 100`, as two cells that a screen reader reads with their headings. */
function BeforeAfter({ before, after, of }: { before: AiCounts | null; after: AiCounts | null; of: 'right' | 'dangerous' }) {
  const up = of === 'dangerous'
  return (
    <>
      <td className={`${NUMBER} text-foreground/70`}>{before && <Share n={before[of]} cases={before.cases} up={up} />}</td>
      <td className={NUMBER}>{after && <Share n={after[of]} cases={after.cases} up={up} />}</td>
    </>
  )
}

/** Two runs by group. The groups that got worse come first, and one sentence names them. */
export function RunComparison({ run, against }: { run: AiTestResult; against: AiTestResult }) {
  const { t } = useTranslation()
  const { total, groups, worse } = comparisonOf(run, against)
  const rows = [...(groups.length > 1 || groups[0]?.group ? groups : []), { ...total, group: null }]
  const nameOf = (group: string) => group || t('specs.ai.sets.noGroup')
  return (
    <div className="flex min-w-0 flex-col gap-3" data-ai-comparison={worse.length}>
      <p className={worse.length > 0 ? 'rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-label-sm wrap-anywhere' : 'text-label-sm'} data-ai-worse={worse.join('|')}>
        {worse.length > 0
          ? t('specs.ai.sets.worse', { count: worse.length, groups: formatList(worse.map(nameOf)) })
          : t(total.change === 'worse' ? 'specs.ai.sets.worseTotal' : 'specs.ai.sets.noneWorse')}
      </p>
      {run.version !== against.version && <p className={HINT} data-ai-other-version="">{t('specs.ai.sets.otherVersion', { version: run.version, before: against.version })}</p>}
      {(total.before!.dangerous === null) !== (total.after!.dangerous === null) && <p className={HINT} data-ai-dangerous-unknown="">{t('specs.ai.sets.dangerousNotCompared')}</p>}
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full min-w-[40rem] border-collapse text-label-sm" data-ai-compared="">
          <caption className="sr-only">{t('specs.ai.sets.compared')}</caption>
          <thead>
            <tr className="border-b border-border text-foreground/70">
              <th scope="col" className={HEAD}>{t('specs.ai.sets.group')}</th>
              <th scope="col" className={HEAD}>{t('specs.ai.sets.rightBefore')}</th>
              <th scope="col" className={HEAD}>{t('specs.ai.sets.rightNow')}</th>
              <th scope="col" className={HEAD}>{t('specs.ai.sets.dangerousBefore')}</th>
              <th scope="col" className={HEAD}>{t('specs.ai.sets.dangerousNow')}</th>
              <th scope="col" className={HEAD}>{t('specs.ai.sets.changeOf')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.group ?? '\u0000'} className={`border-b border-border align-top ${g.group === null ? 'font-medium' : ''}`} data-ai-compared-group={g.group ?? '*'} data-change={g.change}>
                <th scope="row" className={`${CELL} min-w-28 text-start ${g.group === null ? 'font-medium' : 'font-normal'} wrap-anywhere`}><bdi>{g.group === null ? t('specs.ai.sets.all') : nameOf(g.group)}</bdi></th>
                <BeforeAfter before={g.before} after={g.after} of="right" />
                <BeforeAfter before={g.before} after={g.after} of="dangerous" />
                <td className={CELL}><Badge look={CHANGE_LOOK[g.change]} label={t(CHANGE_KEYS[g.change])} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** The criteria that name the test set, with what the run means for them. `at`: where their specs are; null leaves the links out. */
export function TargetRows({ targets, at }: { targets: readonly AiTestTarget[]; at: { orgSlug: string; projectKey: string } | null }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background text-label-sm" data-ai-targets={targets.length}>
      {targets.map((target) => {
        const ref = `${target.specSlug}:${target.criterionId}`
        return (
          <li key={`${target.specId}:${target.criterionId}:${target.kind}`} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2" data-ai-target={ref} data-verdict={target.verdict ?? 'none'} data-counted={target.isCounted}>
            <span className="w-32 shrink-0">
              {target.verdict ? <Badge look={VERDICT_LOOK[target.verdict]} label={t(VERDICT_KEYS[target.verdict])} /> : <span className="text-foreground/70">{t('specs.ai.sets.verdict.none')}</span>}
            </span>
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
              <p className="min-w-0 wrap-anywhere" id={`${id}-${ref}`}>
                {at ? <ShellLink href={specPath(at.orgSlug, at.projectKey, target.specSlug, 'requirements')} className={`${LINK} font-mono text-accent`}>{ref}</ShellLink> : <span className="font-mono">{ref}</span>}{' '}
                <bdi {...nameProps(target.text, 400)} />
              </p>
              {target.verdict === 'too_few' && target.minCases !== null && <p className={HINT}>{t('specs.ai.sets.asksFor', { count: target.minCases, cases: formatNumber(target.minCases) })}</p>}
              {target.share === null && <p className={HINT}>{t('specs.ai.sets.noShare')}</p>}
              {at && target.verdict !== null && !target.isCounted && <p className={HINT} data-ai-uncounted="">{t('specs.ai.sets.uncounted')}</p>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
