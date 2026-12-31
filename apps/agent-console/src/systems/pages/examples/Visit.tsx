import { useTexts } from '../../../state/console.tsx'
import { dayIn, weekdayIn } from '../../../ui/time.ts'
import { Example, EXAMPLE_DAY, Part } from './Example.tsx'

/** The page that somebody gets, with a company that does not exist. It is a drawing of the result and no document, so nothing in it can be pressed. */
export function Visit({ names }: { names: Record<string, string> }) {
  const { t, language } = useTexts()
  const price = new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(9150)
  return (
    <Example heading={t('connections.together.visit.heading', { day: dayIn(language, EXAMPLE_DAY) })}>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-3">
          <Part title={t('connections.together.visit.say')} from={t('connections.together.visit.agent')}>
            {t('connections.together.visit.say.words')}
          </Part>
          <Part title={t('connections.together.visit.company')} from={names['apollo']}>
            {t('connections.together.visit.company.words', { count: 420, price })}
          </Part>
          <Part title={t('connections.together.visit.page')} from={names['linkedin']}>
            {t('connections.together.visit.page.words', { count: 12_345 })}
          </Part>
          <Part title={t('connections.together.visit.people')} from={names['apollo']}>
            {t('connections.together.visit.people.words')}
          </Part>
        </div>
        <Part title={t('connections.together.visit.way')} from={names['google-maps']}>
          <WayOnMap />
          {t('connections.together.visit.way.words', { count: 38, time: '08:10', weekday: weekdayIn(language, EXAMPLE_DAY) })}
        </Part>
      </div>
    </Example>
  )
}

/** Streets, a river and the way from one end to the other. The words beside it say everything. */
const WayOnMap = () => (
  <svg viewBox="0 0 320 220" aria-hidden className="mb-3 block w-full rounded-md bg-fill-selected">
    <g fill="none" strokeLinecap="round" className="stroke-paper">
      <path strokeWidth="9" d="M-10 60 L330 96 M70 -10 L104 230 M-10 176 L330 150 M232 -10 L214 230" />
      <path strokeWidth="5" d="M-10 118 L330 122 M150 -10 L160 230 M286 -10 L280 230 M24 -10 L36 230" />
    </g>
    <path fill="none" strokeWidth="13" className="stroke-info-tint" d="M-10 28 C80 44 120 6 200 34 S300 40 330 16" />
    <path fill="none" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" className="stroke-accent" d="M34 173 L98 168 L92 120 L158 120 L154 78 L226 85 L222 44" />
    <circle cx="34" cy="173" r="8" strokeWidth="4" className="fill-paper stroke-accent" />
    <circle cx="222" cy="44" r="9" className="fill-accent" />
  </svg>
)
