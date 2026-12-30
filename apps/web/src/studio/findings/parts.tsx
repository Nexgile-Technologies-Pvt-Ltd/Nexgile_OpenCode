/** Small pieces of the pages about findings (EVA-7): how far somebody is with one, and what a text cannot repair. */
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleDot, CircleSlash, Eye, RotateCcw, Wrench, type LucideIcon } from 'lucide-react'
import type { StudioFindingState } from '@nexgile/platform-client'
import { BADGE } from '../judges/parts'
import { STATES } from './words'

const LOOKS: Readonly<Record<StudioFindingState, { icon: LucideIcon; look: string }>> = {
  new: { icon: CircleDot, look: 'bg-accent-tint text-accent' }, back: { icon: RotateCcw, look: 'bg-destructive-tint text-destructive' }, seen: { icon: Eye, look: 'bg-sunken text-secondary' },
  working: { icon: Wrench, look: 'bg-info-tint text-info' }, repaired: { icon: CircleCheck, look: 'bg-success-tint text-success' }, dismissed: { icon: CircleSlash, look: 'bg-sunken text-secondary' },
}
/** A sign and a word, never the colour alone. */
export function FindingStateMark({ state }: { state: StudioFindingState }) {
  const { t } = useTranslation()
  const { icon: Icon, look } = LOOKS[state]
  return <span className={`${BADGE} max-w-full gap-1 whitespace-normal ${look}`} data-finding-state={state}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{t(STATES[state])}</span>
}
