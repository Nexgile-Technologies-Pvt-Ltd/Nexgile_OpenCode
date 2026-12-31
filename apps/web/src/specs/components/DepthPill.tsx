/**
 * How complete something is, in one word or a number with one (EAS-1, DPH-6, docs/specs/features.md#how-complete-a-page-is): "complete",
 * "9 open", "not checked yet", "nothing written", "not complete". What is open has a colour, what is not known has none, and each says it in words.
 */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { DepthState } from '@nexgile/spec-model/page-depth'
import { formatNumber } from '../../format'

export interface DepthLike {
  state: DepthState
  open: number
}

const WORDS: Record<Exclude<DepthState, 'open'>, string> = {
  complete: 'specs.features.depth.state.complete',
  partly: 'specs.features.depth.state.partly',
  unchecked: 'specs.features.depth.state.unchecked',
  empty: 'specs.features.depth.state.empty',
}

export const depthWords = ({ state, open }: DepthLike, t: TFunction): string =>
  state === 'open' ? t('specs.features.depth.state.open', { count: open, number: formatNumber(open) }) : t(WORDS[state])

const LOOK: Record<DepthState, string> = {
  complete: 'text-success',
  open: 'bg-info-tint text-info',
  partly: 'text-secondary',
  unchecked: 'text-secondary',
  empty: 'text-secondary',
}

export function DepthPill({ depth, isHidden = false }: { depth: DepthLike; /** What it says is said elsewhere. */ isHidden?: boolean }) {
  const { t } = useTranslation()
  return (
    // the clear border is its edge in a contrast theme of the system, which draws no background
    <span aria-hidden={isHidden || undefined} data-depth={depth.state} data-depth-open={depth.open > 0 ? depth.open : undefined} className={`inline-flex w-fit max-w-full shrink-0 items-center rounded-md border border-transparent px-1.5 text-label-sm font-medium whitespace-nowrap ${LOOK[depth.state]}`}>
      {depthWords(depth, t)}
    </span>
  )
}
