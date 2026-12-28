/** What the settings of a connection say, for whoever may not change it here. */
import { CardHead } from '../../connections/pages/Frame.tsx'
import { PERSONAL } from '../../pages/kinds.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { SHOWS_CERTIFICATE, claimText, CERTIFICATE } from '../form.ts'
import { choiceWords, type FormWords, labelIn, OF_SERVICE } from '../words.ts'
import type { Held } from './use-edit.tsx'

const isKind = (value: unknown): value is (typeof PERSONAL)[number] | 'secret' => value === 'secret' || (PERSONAL as readonly unknown[]).includes(value)
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Each field with its place, as the form has them. */
function linesOf(settings: Record<string, unknown>, place = ''): Array<[string, unknown]> {
  return Object.entries(settings).flatMap(([name, value]): Array<[string, unknown]> => {
    const here = place === '' ? name : `${place}.${name}`
    return isObject(value) && name === 'signed' ? [[here, true], ...linesOf(value, here)] : [[here, value]]
  })
}

export function SettingsShown({ held: { settings, test }, words = OF_SERVICE }: { held: Pick<Held, 'settings' | 'test'>; words?: FormWords }) {
  const { t } = useTexts()
  const { sign_in: signIn, ...rest } = settings
  const [way, given] = isObject(signIn) ? Object.entries(signIn)[0]! : [String(signIn ?? 'none'), {}]
  const shownWay = way === 'none' && settings[SHOWS_CERTIFICATE] === true ? CERTIFICATE : way
  const textOf = (place: string, value: unknown): string => {
    if (value === true) return t('connect.yes')
    const known = typeof value === 'string' ? choiceWords(place, value) : null
    if (known) return t(known)
    if (Array.isArray(value)) return value.map((one) => (place === 'hide' && isKind(one) ? t(`content.kind.${one}`) : String(one))).join(', ')
    return isObject(value) ? Object.entries(value).map(([name, one]) => entryOf(place, name, one)).join('\n') : String(value)
  }
  /** One line for each entry. A claim is shown as it goes into the token; everything else in words, such as a function with its secrets. */
  const entryOf = (place: string, name: string, one: unknown): string => {
    if (place.endsWith('claims')) return `${name}: ${claimText(one)}`
    if (!isObject(one)) return `${name}: ${textOf(`${place}.${name}`, one)}`
    return [name, ...Object.entries(one).map(([part, value]) => `${labelIn(t, words.field(`${place}.${part}`), part)}: ${textOf(`${place}.${part}`, value)}`)].join('. ')
  }
  const line = ([place, value]: [string, unknown]) => {
    return (
      <div key={place} className="min-w-0">
        <dt className="text-label text-secondary">{labelIn(t, words.field(place), place)}</dt>
        <dd className="wrap-anywhere whitespace-pre-line">{visible(textOf(place, value))}</dd>
      </div>
    )
  }
  const LIST = 'grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[repeat(2,minmax(0,1fr))]'
  return (
    <>
      <section className="rounded-lg border bg-paper p-4" aria-labelledby="where">
        <CardHead id="where">{t('connect.where')}</CardHead>
        <dl className={`mt-3 ${LIST}`}>
          {linesOf(rest).filter(([place]) => place !== SHOWS_CERTIFICATE).map(line)}
          {test && line(['test', true])}
        </dl>
      </section>
      {signIn !== undefined && <section className="rounded-lg border bg-paper p-4" aria-labelledby="sign-in">
        <h2 id="sign-in" className="mb-3 text-title">
          {t('connect.signIn')}
        </h2>
        <p className="mb-3 font-medium">{labelIn(t, words.way(shownWay), way)}</p>
        <dl className={LIST}>
          {(isObject(given) ? linesOf(given, way) : [[`${way}.${way}`, given] as [string, unknown]]).map(line)}
          {shownWay !== CERTIFICATE && settings[SHOWS_CERTIFICATE] === true && line([SHOWS_CERTIFICATE, true])}
        </dl>
      </section>}
    </>
  )
}
