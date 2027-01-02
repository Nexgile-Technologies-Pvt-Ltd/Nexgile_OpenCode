/**
 * The documents of a spec in the order they are written, as one thin line under the bar (PGE-2): Requirements, Design, Tasks.
 * The one on the screen is strong, and pressing another one opens it. What each of them waits for stands in the panel
 * (`WorkflowBar`). A page that belongs to no spec has the way back to its list there (`PlaceLine`, PGE-5), of the same height, so that
 * the text of every document begins at the same line.
 *
 * An API contract is approved with the design of its spec, so its page says Design / orders.yaml. The way to a contract, and to
 * Build, is an entry of the menu and a link in the panel: there is room for a few controls over the text, and no more.
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { ShellLink } from '../components/parts'

export interface Phase {
  id: string
  name: string
  href: string
  isCurrent: boolean
  /** It is approved. */
  isDone?: boolean
  /** Its file. */
  title?: string
  /** It belongs to the one before it. */
  isPart?: boolean
  data?: Readonly<Record<`data-${string}`, string>>
}

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** `isLoading`: the spec is on its way. The line has its height already, so that the text does not move down when the words come. */
export function PhaseLine({ phases, isLoading }: { phases: readonly Phase[]; isLoading?: boolean }) {
  const { t } = useTranslation()
  const line = useRef<HTMLElement>(null)
  const current = phases.find((phase) => phase.isCurrent)?.id
  // What was pressed, a link here or an entry of the menu, may be gone when its document is open: the word gets the focus then
  const before = useRef(current)
  useBeforePaint(() => {
    if (before.current === current) return
    before.current = current
    if (isFocusLost()) line.current?.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true })
  }, [current])
  if (phases.length === 0) return isLoading ? <span className="frame-phases-wait" data-phase-line-waits="" /> : null
  return (
    <nav ref={line} aria-label={t('specs.approvals.stepsLabel')} data-phase-line="">
      <ol>
        {phases.map(({ id, name, href, isCurrent, isDone, title, isPart, data }, at) => {
          // the menu beside it has a link "Requirements" too, to those of all specs: a list of the links says which is which
          const step = isPart ? undefined : [t('specs.approvals.stepNumber', { number: formatNumber(phases.slice(0, at + 1).filter((phase) => !phase.isPart).length) }), title].filter(Boolean).join(', ')
          const words = (
            <>
              {isDone && <Check aria-hidden="true" />}
              <span>{name}</span>
              {isDone && <span className="sr-only"> {t('specs.approvals.state.approved')}</span>}
            </>
          )
          return (
            <li key={id} data-phase={id} data-done={isDone ? '' : undefined} data-part={isPart ? '' : undefined}>
              {isCurrent ? <span aria-current="page" tabIndex={-1} dir="auto" title={title} {...data}>{words}</span> : <ShellLink href={href} title={title} aria-description={step} {...data}>{words}</ShellLink>}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** Which list a feature, a design, a product page or a skill belongs to, and what kind of it this is: Designs / Service. */
export function PlaceLine({ list, kind }: { list: { name: string; href: string }; kind?: string | null }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('specs.frame.place')} data-place-line="">
      <ol>
        <li><ShellLink href={list.href}><span>{list.name}</span></ShellLink></li>
        {kind && <li data-part=""><span title={kind}><span>{kind}</span></span></li>}
      </ol>
    </nav>
  )
}
