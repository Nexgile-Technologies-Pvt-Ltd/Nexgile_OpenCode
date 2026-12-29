/**
 * DFT-2: a comment of the kind Differs that marks a difference between code and documents says how that stands, and leads to it: the
 * question is answered there, for all of its sides at once, and the comment goes with the answer. So it has no **Not a problem** of its own.
 */
import { useTranslation } from 'react-i18next'
import type { DifferenceState, SpecCommentThread } from '@nexgile/platform-client'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import type { SheetRef } from '../components/sheet-address'
import { useNewScreens } from '../hooks/useNewScreens'
import { differencePath } from '../paths'

export type ThreadDifference = NonNullable<SpecCommentThread['difference']>

export const DIFFERENCE_STATE_WORDS: Readonly<Record<DifferenceState, string>> = {
  open: 'specs.comments.difference.open',
  asked: 'specs.comments.difference.asked',
  code_wrong: 'specs.comments.difference.codeWrong',
  text_wrong: 'specs.comments.difference.textWrong',
  not_a_difference: 'specs.comments.difference.notADifference',
  gone: 'specs.comments.difference.gone',
}

/** `?sheet=difference:12`: the question beside the text (`differences/DifferenceSheet.tsx`). */
export const DIFFERENCE = 'difference'
export const differenceSheet = (number: number): SheetRef => ({ kind: DIFFERENCE, id: String(number) })

/** Its page, from the page the person is on; null outside an organisation. */
export function differenceHref(difference: ThreadDifference, pathname: string): string | null {
  const org = /^\/o\/([^/]+)\//.exec(pathname)?.[1]
  return org ? differencePath(decodeURIComponent(org), difference.projectKey, difference.number) : null
}

interface OpenDifferenceProps {
  difference: ThreadDifference
  /** What the comment is, for who hears the links of several one after the other. */
  name: string
  className?: string
}

export function OpenDifference(props: OpenDifferenceProps) {
  const href = typeof window === 'undefined' ? null : differenceHref(props.difference, window.location.pathname)
  return href && <DifferenceLink href={href} {...props} />
}

export function DifferenceLink({ href, difference, name, className = '' }: OpenDifferenceProps & { href: string }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const words = t('specs.comments.difference.show')
  const look = { className: `${SECONDARY_BUTTON_CLASS} no-underline ${className}`, 'aria-label': t('specs.comments.kinds.of', { action: words, name }), 'data-open-difference': difference.number }
  // on the new screens the question opens beside the text (DFT-3)
  return newScreens ? <SheetLink sheet={differenceSheet(difference.number)} href={href} {...look}>{words}</SheetLink> : <ShellLink href={href} {...look}>{words}</ShellLink>
}

/** "Difference 12: a person decides which side is right." */
export function DifferenceLine({ difference }: { difference: ThreadDifference }) {
  const { t } = useTranslation()
  return (
    <p className="text-label-sm text-foreground/80" data-difference-state={difference.state}>
      {t(difference.hasToChange ? 'specs.comments.difference.codeAndText' : DIFFERENCE_STATE_WORDS[difference.state], { number: difference.number })}
    </p>
  )
}
