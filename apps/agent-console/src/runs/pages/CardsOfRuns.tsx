/** The six numbers of the runs on another page: of one agent, or of the whole area on its overview (SEE-3). A press on one leads into the list of the runs, with the same time and filter. */
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { addressOf, besideOf, type Filter, LAST, withFields } from '../filter.ts'
import { RunCards, useRunNumbers } from './RunCards.tsx'

const EVERY_MS = 30_000

export function CardsOfRuns({ area, only = {} }: { area: AreaOfMe; /** Whose runs. */ only?: Filter }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const last = LAST.find((one) => one === asked.get('last')) ?? '7d'
  const { against } = besideOf(asked)
  const filter = withFields(only, { last })
  const shown = useRunNumbers(area, filter, against, EVERY_MS)
  const go = (words: { last?: string; against?: string }): void => {
    const next = new URLSearchParams(asked)
    for (const [name, value] of Object.entries({ last, against, ...words })) {
      if (value === (name === 'last' ? '7d' : 'before')) next.delete(name)
      else next.set(name, value)
    }
    address.go(`${address.here().slice(1).replace(/\?.*$/s, '')}${next.size > 0 ? `?${next}` : ''}`, { replace: true })
  }
  // an agent that never ran, and an area without a run, have nothing to compare
  if (shown.numbers.data?.hasRuns === false) return null
  return (
    <section aria-labelledby="run-cards">
    <h2 id="run-cards" className="mb-2 text-label-lg font-semibold">
      {t('runs.title')}
    </h2>
    <RunCards
      {...shown} area={area} filter={filter} against={against} onAgainst={(next) => go({ against: next })}
      pathOf={(next) => areaPath(area.id, 'runs') + addressOf(next, { against })}
      time={
        <select aria-label={t('runs.find.time')} value={last} onChange={({ target: { value } }) => go({ last: value })} className={`${FIELD} max-w-44`}>
          {LAST.map((one) => (
            <option key={one} value={one}>
              {t(`runs.find.last.${one}` as TextKey)}
            </option>
          ))}
        </select>
      }
    >
      <Link to={areaPath(area.id, 'runs') + addressOf(filter, { against })} className="underline underline-offset-2">
        {t('runs.cards.toList')}
      </Link>
    </RunCards>
    </section>
  )
}
