/**
 * What the checks of the second agent left for the person (CWK-3), as a card of the run's page: that nobody checked the change, and why, or what
 * is still to be looked at, with how much it weighs, the "Done when" line or rule it is about, and its place in the change. The pull request
 * says the same; a run without one has it only here.
 */
import { useTranslation } from 'react-i18next'
import { CircleAlert, Info, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { CloudRun, CloudRunLeft, CloudRunLeftLine, CloudRunLeftWeight, CloudRunNotChecked } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'

const WEIGHTS: Readonly<Record<CloudRunLeftWeight, { icon: LucideIcon; word: string }>> = {
  stops: { icon: TriangleAlert, word: 'specs.cloudRun.left.stops' },
  should: { icon: CircleAlert, word: 'specs.cloudRun.left.should' },
  note: { icon: Info, word: 'specs.cloudRun.left.note' },
}
const NOT_CHECKED: Readonly<Record<CloudRunNotChecked, string>> = {
  budget: 'specs.cloudRun.left.notChecked.budget',
  no_answer: 'specs.cloudRun.left.notChecked.noAnswer',
  unreadable: 'specs.cloudRun.left.notChecked.unreadable',
  ended: 'specs.cloudRun.left.notChecked.ended',
}

/** Something is left, so the card is there. An API of the version before says nothing of it. */
export const hasLeft = (run: Pick<CloudRun, 'left'>): boolean => !!run.left && (!!run.left.notChecked || run.left.lines.length > 0 || !!run.left.more)

function LeftLine({ line: { weight, criterion, rule, place, text } }: { line: CloudRunLeftLine }) {
  const { t, i18n } = useTranslation()
  const { icon: Icon, word } = WEIGHTS[weight]
  const about = criterion ? t('specs.cloudRun.left.criterion', { n: formatNumber(criterion, { locale: i18n.language || 'en' }) }) : rule
  return (
    <li className="run-left-line" data-run-left-line={weight}>
      <Icon aria-hidden="true" className="size-4" />
      <div className="min-w-0 flex-1">
        <p className="text-label-sm"><span className="font-semibold">{t(word)}</span>{about && <span dir="auto" className="text-foreground/70">{', '}{about}</span>}</p>
        <p dir="auto">{text}</p>
        {place && <p dir="ltr" className="font-mono text-label-sm text-foreground/70" data-run-left-place="">{place}</p>}
      </div>
    </li>
  )
}

export function RunLeftCard({ left }: { left: CloudRunLeft }) {
  const { t, i18n } = useTranslation()
  return (
    <section aria-labelledby="run-left" className="run-card" data-run-left-for-you="">
      <h2 id="run-left" className="text-body font-semibold">{t('specs.cloudRun.left.title')}</h2>
      <ul className="run-left">
        {left.notChecked && (
          <li className="run-left-line" data-run-not-checked={left.notChecked}>
            <TriangleAlert aria-hidden="true" className="size-4" />
            <p className="min-w-0 flex-1">{t(NOT_CHECKED[left.notChecked])}</p>
          </li>
        )}
        {left.lines.map((line, n) => <LeftLine key={n} line={line} />)}
        {left.more && <li className="run-left-line" data-run-left-more=""><p className="text-foreground/70">{t('specs.cloudRun.left.more', { count: left.more, n: formatNumber(left.more, { locale: i18n.language || 'en' }) })}</p></li>}
      </ul>
    </section>
  )
}
