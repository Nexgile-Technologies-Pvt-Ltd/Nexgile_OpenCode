/** Who talked in the round that is open, and how it went; before the first round, who can. */
import { useMemo, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioRound, StudioRoundLine } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS_INSIDE } from '../changes/parts'
import { CARD, SECTION_TITLE } from '../layout'
import type { TestsPlace } from '../tests/place'
import { Face, Mark } from './parts'
import { firstOfUser, placeOfTalk, resultOf, type RoundUser, whoOfTalk } from './rounds'
import { shortWords, TONES } from './words'

interface UserListProps {
  /** Null: nobody has talked yet. */
  round: StudioRound | null
  talks: readonly StudioRoundLine[]
  /** The conversation that is open. */
  open: number | null
  /** Those of the next round, shown while there is none before it. */
  next: readonly RoundUser[]
  mayEdit: boolean
  heading: RefObject<HTMLHeadingElement> | undefined
  onNew(): void
  onMove(): void
  hrefOf(to: Partial<TestsPlace>): string
}

const ROW = `flex min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-2 hover:bg-fill-hover aria-[current]:bg-accent-tint ${FOCUS_INSIDE}`

export function UserList({ round, talks, open, next, mayEdit, heading, onNew, onMove, hrefOf }: UserListProps) {
  const { t } = useTranslation()
  const byPlace = useMemo(() => new Map(talks.map((talk) => [talk.place, talk])), [talks])
  const now = round && open !== null ? whoOfTalk(round, open) : null
  const linkTo = (place: number) => hrefOf({ page: 'simulate', round: round!.id, talk: place })
  return (
    <section aria-labelledby="simulated-users" className={CARD} data-simulate-part="users">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id="simulated-users" ref={heading} tabIndex={heading && -1} className={SECTION_TITLE}>{t('studio.rounds.users')}</h2>
        {mayEdit && <SecondaryButton onClick={onNew} className="h-8 gap-1 px-2.5" data-new-user=""><Plus aria-hidden="true" className="size-4" />{t('studio.rounds.new.press')}</SecondaryButton>}
      </div>
      {!round && next.length === 0 && <p className="text-label-sm text-secondary">{t('studio.rounds.noUsers')}</p>}
      {!round && next.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1">
          {next.map(({ name, title }, index) => (
            <li key={name} className="flex min-w-0 items-center gap-2.5 px-2.5 py-2" data-round-user={name}><Face title={title} index={index} /><span dir="auto" className="min-w-0 font-medium wrap-anywhere">{written(title)}</span></li>
          ))}
        </ul>
      )}
      {round && (
        <ul role="list" className="-mx-1 flex max-h-[44rem] min-w-0 flex-col gap-1 overflow-y-auto px-1">
          {round.users.map(({ name, title }, user) => {
            const isOpen = now?.user === user
            const place = isOpen ? open! : firstOfUser(round, talks, user, now?.wish ?? 0)
            const line = byPlace.get(place)
            return (
              <li key={name} className="flex min-w-0 flex-col" data-round-user={name}>
                <ShellLink href={linkTo(place)} onClick={onMove} aria-current={isOpen ? 'true' : undefined} className={ROW}>
                  <Face title={title} index={user} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span dir="auto" className="font-medium text-foreground wrap-anywhere">{written(title)}</span>
                    <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.rounds.wants', { what: written(round.wishes[whoOfTalk(round, place).wish]!.title) })}</span>
                  </span>
                  {line && resultOf(line) !== 'good' && <Mark tone={TONES[resultOf(line)]}>{shortWords(t, line)}</Mark>}
                </ShellLink>
                {isOpen && round.wishes.length > 1 && (
                  <ul role="list" aria-label={t('studio.rounds.about', { title: written(title) })} className="mt-1 mb-2 flex min-w-0 flex-col border-s border-border ms-6 ps-2">
                    {round.wishes.map((wish, index) => {
                      const at = placeOfTalk(round, user, index)
                      const talk = byPlace.get(at)
                      return (
                        <li key={wish.id} className="min-w-0">
                          <ShellLink href={linkTo(at)} onClick={onMove} aria-current={at === open ? 'true' : undefined} className={`flex min-h-8 min-w-0 items-center justify-between gap-2 rounded-md px-2 py-1 text-label-sm hover:bg-fill-hover aria-[current]:bg-accent-tint aria-[current]:font-medium ${FOCUS_INSIDE}`} data-round-talk={at}>
                            <span dir="auto" className="min-w-0 wrap-anywhere">{written(wish.title)}</span>
                            {talk ? <Mark tone={TONES[resultOf(talk)]}>{shortWords(t, talk)}</Mark> : <span className="shrink-0 text-secondary">{t('studio.rounds.notYet')}</span>}
                          </ShellLink>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
