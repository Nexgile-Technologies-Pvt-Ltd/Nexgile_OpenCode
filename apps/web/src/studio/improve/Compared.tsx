/** The tests before and after a proposed change: what fell stands first, above everything else of the proposal, and the table has the rest. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { TriedTest } from '@nexgile/agent-spec/improve'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { BADGE } from '../judges/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { studioProjectPath } from '../paths'
import { dollars } from '../runtimes/runtime-words'
import { ranWords } from '../try/words'
import type { Compared as Numbers } from './improve'
import { judgeCalled, scoreWords } from './words'

interface Where {
  orgSlug: string
  projectId: string
  model: PackageModel
}
/** Names that stand in the page at once. */
const NAMES = 5

/** The titles of tests, each with the way to its file. */
function Names({ tests, orgSlug, projectId, model, withWhy = false }: Where & { tests: readonly TriedTest[]; withWhy?: boolean }) {
  const { t } = useTranslation()
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1.5">
      {tests.slice(0, NAMES).map(({ of, id, title, why }) => (
        <li key={`${of} ${id}`} className="min-w-0" data-test={id}>
          <span dir="auto" className="wrap-anywhere">{t('studio.improve.quoted', { text: written(of === 'other' ? t('studio.improve.otherCase') : title) })}</span>
          {of === 'package' && Object.hasOwn(model.tests, id) && <> <ShellLink href={studioProjectPath(orgSlug, projectId, 'code', { file: `tests/${id}.yaml` })} className={`${LINK} whitespace-nowrap`} aria-label={t('studio.improve.lookAt', { title })}>{t('studio.improve.look.at')}</ShellLink></>}
          {withWhy && why && <span dir="auto" className="block text-label-sm text-secondary wrap-anywhere">{written(why)}</span>}
        </li>
      ))}
      {tests.length > NAMES && <li className="text-label-sm text-secondary">{t('studio.improve.more', { count: tests.length - NAMES, number: formatNumber(tests.length - NAMES) })}</li>}
    </ul>
  )
}

/** Tests that passed and do not any more: whoever takes the change over reads this before anything else. */
export function Fell({ numbers, ...where }: Where & { numbers: Numbers }) {
  const { t } = useTranslation()
  const { fell } = numbers
  if (fell.length === 0) return null
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-tint px-3 py-2.5" data-fell={fell.length}>
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="font-semibold text-destructive">{t('studio.improve.fell', { count: fell.length, number: formatNumber(fell.length) })}</p>
        <Names {...where} tests={fell} withWhy />
      </div>
    </div>
  )
}

export function Table({ numbers, version, cases: all, isInCard = false, ...where }: Where & { numbers: Numbers; version: number; /** That there are: only the newest ones are tried. */ cases: number; isInCard?: boolean }) {
  const { t } = useTranslation()
  const { tests, cases, unjudged, others, scores, usd, ms, repaired } = numbers
  const share = ({ good, of }: { good: number; of: number }) => t('studio.improve.goodOf', { good: formatNumber(good), all: formatNumber(of) })
  const rows: Array<{ key: string; label: ReactNode; before: ReactNode; after: ReactNode; isBetter: boolean }> = [
    ...(tests.before.of > 0 ? [{ key: 'tests', label: t('studio.improve.row.tests'), before: share(tests.before), after: share(tests.after), isBetter: tests.after.good > tests.before.good }] : []),
    ...(cases.before.of > 0 ? [{ key: 'cases', label: t(all > cases.before.of ? 'studio.improve.row.newestCases' : 'studio.improve.row.cases', { count: cases.before.of, number: formatNumber(cases.before.of) }), before: share(cases.before), after: share(cases.after), isBetter: cases.after.good > cases.before.good }] : []),
    ...(others.before.of > 0 ? [{ key: 'others', label: t('studio.improve.row.others'), before: share(others.before), after: share(others.after), isBetter: others.after.good > others.before.good }] : []),
    ...scores.map(({ judge, before, after }) => {
      const words = (value: number | null) => (value === null ? '' : scoreWords(t, judgeCalled(where.model.judges, judge), value))
      return { key: `score ${judge}`, label: t('studio.improve.row.score', { judge: written(judge) }), before: words(before), after: words(after), isBetter: before !== null && after !== null && after > before && words(after) !== words(before) }
    }),
    ...(usd ? [{ key: 'usd', label: t('studio.improve.row.cost'), before: dollars(usd.before), after: dollars(usd.after), isBetter: false }] : []),
    ...(ms ? [{ key: 'ms', label: t('studio.improve.row.time'), before: ranWords(t, ms.before), after: ranWords(t, ms.after), isBetter: false }] : []),
  ]
  // the page of a finding is about its cases
  if (isInCard) rows.sort((a, b) => Number(b.key === 'cases') - Number(a.key === 'cases'))
  return (
    <section aria-labelledby="before-and-after" className={isInCard ? 'flex min-w-0 flex-col gap-3' : CARD} data-improve-part="tests">
      <h3 id="before-and-after" className={isInCard ? 'sr-only' : SECTION_TITLE}>{t('studio.improve.compared.title')}</h3>
      {rows.length === 0 && <p className="text-secondary" data-nothing-compared="">{t('studio.improve.compared.nothing')}</p>}
      {rows.length > 0 && (
        <table className="w-full table-fixed text-start">
          <thead>
            <tr className="text-label-sm text-secondary">
              <td className="w-[46%] py-2 pe-2" />
              <th scope="col" className="py-2 pe-2 text-start font-medium">{t('studio.improve.compared.before', { version: formatNumber(version) })}</th>
              <th scope="col" className="py-2 text-start font-medium">{t('studio.improve.compared.after')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, label, before, after, isBetter }) => (
              <tr key={key} className="border-t border-border" data-row={key}>
                <th scope="row" dir="auto" className="py-2.5 pe-2 text-start align-top font-normal wrap-anywhere">{label}</th>
                <td className="py-2.5 pe-2 align-top tabular-nums">{before}</td>
                <td className="py-2.5 align-top tabular-nums">{isBetter ? <span className={`${BADGE} -ms-2 whitespace-normal bg-success-tint font-semibold text-success`} data-better="">{after}</span> : after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {unjudged > 0 && <p className="text-label-sm text-secondary" data-unjudged={unjudged}>{t('studio.improve.unjudged', { count: unjudged, number: formatNumber(unjudged) })}</p>}
      {repaired.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5 border-t border-border pt-3" data-repaired={repaired.length}>
          <p className="font-medium">{t('studio.improve.repaired', { count: repaired.length, number: formatNumber(repaired.length) })}</p>
          <Names {...where} tests={repaired} />
        </div>
      )}
    </section>
  )
}
