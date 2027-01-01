/** What was measured with every new part on (RDY-2, docs/agents/new-parts.md#tests-with-every-part-on): the tests in both modes, and what all parts cost a Runtime together. */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { COST_LINES, COST_OF_ALL_PARTS, type CostLine, partGuide, TEST_SUITES, type TestCounts, TESTS_IN_BOTH_MODES } from '@nexgile/agent-spec/parts'
import { formatBytes, formatDay, formatNumber } from '../../format'
import { LINK } from '../changes/parts'

const HEAD = 'py-2 pe-1.5 sm:pe-3 text-start align-bottom text-label-sm font-medium text-secondary'
const CELL = 'border-t border-border py-2 pe-1.5 sm:pe-3 align-top text-label-sm'

function Card({ title, says, guide, children }: { title: string; says: string; guide: string; children(labelledBy: string): ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-raised px-4 py-3">
      <h2 id={id} className="text-label font-semibold">{title}</h2>
      <p className="text-label-sm text-secondary">
        {says} <a href={partGuide(guide)} target="_blank" rel="noreferrer" aria-label={t('studio.parts.guideOf', { name: title })} className={`${LINK} underline underline-offset-2`}>{t('studio.parts.guide')}</a>
      </p>
      {children(id)}
    </section>
  )
}

const Heads = ({ of }: { of: readonly string[] }) => <thead><tr>{of.map((name) => <th key={name} scope="col" className={HEAD}>{name}</th>)}</tr></thead>

function Counted({ green, red }: TestCounts) {
  const { t } = useTranslation()
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 ${red === 0 ? 'border-success/40 text-[color:var(--success-text)]' : 'border-destructive/40 text-[color:var(--destructive-text)]'}`}>
      {red === 0 ? t('studio.parts.tests.green', { count: green, number: formatNumber(green) }) : t('studio.parts.tests.red', { green: formatNumber(green), red: formatNumber(red) })}
    </span>
  )
}

export function Tests({ measured = TESTS_IN_BOTH_MODES }: { measured?: typeof TESTS_IN_BOTH_MODES }) {
  const { t } = useTranslation()
  return (
    <Card title={t('studio.parts.tests.title')} says={t('studio.parts.tests.says', { date: formatDay(measured.on) })} guide="new-parts#tests-with-every-part-on">
      {(id) => (
        <table aria-labelledby={id} className="w-full border-collapse" data-parts-tests="">
          <Heads of={[t('studio.parts.tests.which'), t('studio.parts.tests.none'), t('studio.parts.tests.all')]} />
          <tbody>
            {TEST_SUITES.map((suite) => (
              <tr key={suite}>
                <th scope="row" className={`${CELL} text-start font-normal`}>{t(`studio.parts.tests.suite.${suite}`)}</th>
                <td className={CELL}><Counted {...measured.suites[suite].none} /></td>
                <td className={CELL}><Counted {...measured.suites[suite].all} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}

const MIB = 1024 * 1024

export function Cost({ measured = COST_OF_ALL_PARTS }: { measured?: typeof COST_OF_ALL_PARTS }) {
  const { t } = useTranslation()
  const shown = (line: CostLine, value: number): string => {
    if (line === 'memory') return formatBytes(value * MIB)
    return line === 'start' || line === 'overview' ? t('studio.parts.cost.seconds', { number: formatNumber(value) }) : formatNumber(value)
  }
  return (
    <Card title={t('studio.parts.cost.title')} says={t('studio.parts.cost.says', { employees: formatNumber(measured.employees), agents: formatNumber(measured.agents), date: formatDay(measured.on) })} guide="sizing#with-every-new-part-on">
      {(id) => (
        <table aria-labelledby={id} className="w-full border-collapse" data-parts-cost="">
          <Heads of={[t('studio.parts.cost.which'), t('studio.parts.cost.none'), t('studio.parts.cost.all'), t('studio.parts.cost.allowed')]} />
          <tbody>
            {COST_LINES.map((line) => {
              const { none, all, allowed } = measured.lines[line]
              return (
                <tr key={line}>
                  <th scope="row" className={`${CELL} text-start font-normal`}>{t(`studio.parts.cost.line.${line}`)}</th>
                  <td className={`${CELL} tabular-nums sm:whitespace-nowrap`}>{shown(line, none)}</td>
                  <td className={`${CELL} tabular-nums sm:whitespace-nowrap ${all > allowed ? 'font-semibold text-[color:var(--destructive-text)]' : ''}`}>{shown(line, all)}</td>
                  <td className={`${CELL} tabular-nums sm:whitespace-nowrap text-secondary`}>{shown(line, allowed)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </Card>
  )
}

/** Below the parts: whoever decides about many of them at once wants to know whether they get along. */
export const Measured = () => <div className="grid min-w-0 gap-4 @4xl:grid-cols-2"><Tests /><Cost /></div>
