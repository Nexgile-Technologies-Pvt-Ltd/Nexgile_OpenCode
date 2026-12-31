/**
 * What can be done with everybody who is ticked (SEE-5): remind them of the invitation, another role, a last day, or out. Beside it stands what taking them out would
 * leave behind, before anything is pressed; whoever presses reads what follows for each of them first (`ChangePeople.tsx`).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, MailPlus, UserCog, UserMinus, X } from 'lucide-react'
import { PEOPLE_LIMITS, type MemberStanding, type OrgRole, type PeopleDoes, type PersonLine } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { ChangePeople } from './ChangePeople'
import { RowMenu } from './RowMenu'
import { chosenOf, useLook } from './use-look'
import { leavesWords } from './words'

export interface ChosenBarProps {
  orgId: string
  viewer: MemberStanding
  roleLabel(role: OrgRole): string
  lastDays: boolean
  chosen: readonly PersonLine[]
  isFull: boolean
  /** Nobody is ticked any more. */
  onNobody(): void
  /** What the page says now, and who was changed. */
  onDone(said: string[], done: readonly string[]): void
}

const ICONS = { remind: MailPlus, role: UserCog, end: CalendarClock, take_out: UserMinus } as const satisfies Record<PeopleDoes, unknown>

export function ChosenBar({ orgId, viewer, roleLabel, lastDays, chosen, isFull, onNobody, onDone }: ChosenBarProps) {
  const { t } = useTranslation()
  const [does, setDoes] = useState<PeopleDoes | null>(null)
  const { answer } = useLook(orgId, chosen.length === 0 || does !== null ? null : { does: 'take_out', people: chosenOf(chosen) })
  // Whoever took the last tick off by the keyboard still stands in the row; the button that did it is gone, so the list has the focus
  const [isLeft, setIsLeft] = useState(false)
  useEffect(() => {
    if (!isLeft) return
    setIsLeft(false)
    document.querySelector<HTMLElement>('[data-people-tick-all], [data-people-tick]')?.focus()
  }, [isLeft])
  if (chosen.length === 0) return null
  const invited = chosen.some(({ invitation }) => invitation !== null)
  const members = chosen.some(({ member }) => member !== null)
  const offered: PeopleDoes[] = [...(invited ? ['remind' as const] : []), ...(members ? ['role' as const] : []), ...(members && lastDays ? ['end' as const] : []), 'take_out']
  return (
    <section aria-label={t('web.settings.people.chosen.about')} className="sticky bottom-2 z-sticky flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border bg-sunken p-3 text-label-sm" data-people-chosen={chosen.length}>
      <span role="status" className="me-1 font-semibold">{t('web.settings.people.chosen.count', { count: chosen.length, number: formatNumber(chosen.length) })}</span>
      {offered.map((one) => {
        const Icon = ICONS[one]
        return <SecondaryButton key={one} onClick={() => setDoes(one)} className="gap-1.5 max-sm:hidden" data-people-does={one}><Icon aria-hidden="true" className="size-4 shrink-0" />{t(`web.settings.people.does.${one}`)}</SecondaryButton>
      })}
      {/* on a phone the bar would cover a third of the list */}
      <span className="sm:hidden"><RowMenu label={t('web.settings.people.chosen.do')} actions={offered.map((one) => ({ name: one, label: t(`web.settings.people.does.${one}`), icon: ICONS[one], danger: one === 'take_out', run: () => setDoes(one) }))} /></span>
      <button
        type="button" data-people-nobody="" className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
        onClick={() => {
          setIsLeft(true)
          onNobody()
        }}
      ><X aria-hidden="true" className="size-4 shrink-0" /><span className="max-sm:sr-only">{t('web.settings.people.chosen.nobody')}</span></button>
      <span className="min-w-0 basis-full text-secondary max-sm:hidden xl:basis-auto" data-people-leaves="">{answer?.leaves ? leavesWords(t, answer.leaves) : ''}</span>
      {isFull && <span className="basis-full text-secondary">{t('web.settings.people.chosen.most', { number: formatNumber(PEOPLE_LIMITS.chosen) })}</span>}
      {does && (
        <ChangePeople
          orgId={orgId} does={does} chosen={chosen} viewer={viewer} roleLabel={roleLabel} onClose={() => setDoes(null)}
          onDone={(said, done) => {
            setDoes(null)
            onDone(said, done)
          }}
        />
      )}
    </section>
  )
}
