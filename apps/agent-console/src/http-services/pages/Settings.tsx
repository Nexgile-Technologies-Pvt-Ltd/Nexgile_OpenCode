/** What the settings of a connection say, for whoever may not change it here. */
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { SHOWS_CERTIFICATE, claimText, CERTIFICATE } from '../form.ts'
import { choiceWords, fieldWords, wayWords } from '../words.ts'
import type { Held } from './use-edit.tsx'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Each field with its place, as the form has them. */
function linesOf(settings: Record<string, unknown>, place = ''): Array<[string, unknown]> {
  return Object.entries(settings).flatMap(([name, value]): Array<[string, unknown]> => {
    const here = place === '' ? name : `${place}.${name}`
    return isObject(value) && name === 'signed' ? [[here, true], ...linesOf(value, here)] : [[here, value]]
  })
}

export function SettingsShown({ held: { settings, test } }: { held: Pick<Held, 'settings' | 'test'> }) {
  const { t } = useTexts()
  const { sign_in: signIn, ...rest } = settings
  const [way, given] = isObject(signIn) ? Object.entries(signIn)[0]! : [String(signIn ?? 'none'), {}]
  const shownWay = way === 'none' && settings[SHOWS_CERTIFICATE] === true ? CERTIFICATE : way
  const { label } = wayWords(shownWay)
  const textOf = (place: string, value: unknown): string => {
    if (value === true) return t('connect.yes')
    const words = typeof value === 'string' ? choiceWords(place, value) : null
    if (words) return t(words)
    return isObject(value) ? Object.entries(value).map(([name, one]) => `${name}: ${claimText(one)}`).join('\n') : String(value)
  }
  const line = ([place, value]: [string, unknown]) => {
    const words = fieldWords(place).label
    return (
      <div key={place} className="min-w-0">
        <dt className="text-label text-secondary">{words ? t(words) : visible(place)}</dt>
        <dd className="wrap-anywhere whitespace-pre-line">{visible(textOf(place, value))}</dd>
      </div>
    )
  }
  const LIST = 'grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[repeat(2,minmax(0,1fr))]'
  return (
    <>
      <section className="rounded-lg border bg-paper p-4" aria-labelledby="where">
        <h2 id="where" className="mb-3 text-title">
          {t('connect.where')}
        </h2>
        <dl className={LIST}>
          {linesOf(rest).filter(([place]) => place !== SHOWS_CERTIFICATE).map(line)}
          {test && line(['test', true])}
        </dl>
      </section>
      <section className="rounded-lg border bg-paper p-4" aria-labelledby="sign-in">
        <h2 id="sign-in" className="mb-3 text-title">
          {t('connect.signIn')}
        </h2>
        <p className="mb-3 font-medium">{label ? t(label) : visible(way)}</p>
        <dl className={LIST}>
          {(isObject(given) ? linesOf(given, way) : [[`${way}.${way}`, given] as [string, unknown]]).map(line)}
          {shownWay !== CERTIFICATE && settings[SHOWS_CERTIFICATE] === true && line([SHOWS_CERTIFICATE, true])}
        </dl>
      </section>
    </>
  )
}
