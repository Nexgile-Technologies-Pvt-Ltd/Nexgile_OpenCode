/** Beside the calls (TOL-3): whether an agent chooses better with the new texts, what a program finds in them, and which texts are by people. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioToolTextsKey, StudioToolTextsLook } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { CARD, SECTION_TITLE } from '../../layout'
import { LINK } from '../parts'
import { Pill } from './parts'
import { isRunning, keyOf } from './texts-store'

export interface BesideProps {
  look: StudioToolTextsLook
  busy: boolean
  /** Null: this person starts nothing. */
  onMeasure: (() => void) | null
  onOpen(key: StudioToolTextsKey): void
}

export function Measure({ look: { round }, busy, onMeasure }: Pick<BesideProps, 'look' | 'busy' | 'onMeasure'>) {
  const { t } = useTranslation()
  const id = useId()
  const measure = round?.measure
  // without a proposal the texts of before and of now are the same
  const canMeasure = round !== null && !isRunning(round) && round.open + round.taken > 0
  const isAtIt = isRunning(round) && round?.work === 'measure'
  return (
    <section aria-labelledby={id} className={CARD} data-texts-measure={measure ? `${measure.before} ${measure.after} ${measure.of}` : 'none'}>
      <h3 id={id} className={SECTION_TITLE}>{t('studio.map.texts.measure.title')}</h3>
      {measure ? (
        <>
          <p className="text-label-sm text-secondary">{t('studio.map.texts.measure.about', { count: measure.of, number: formatNumber(measure.of), time: formatDateTime(measure.at) })}</p>
          <table aria-labelledby={id} className="w-full border-collapse text-label">
            <thead><tr><td /><th scope="col" className="pb-1.5 text-start text-label-sm font-medium text-secondary">{t('studio.map.texts.measure.right')}</th></tr></thead>
            <tbody>
              {(['before', 'after'] as const).map((side) => (
                <tr key={side}>
                  <th scope="row" className="border-t border-border py-2 pe-3 text-start align-middle font-normal">{t(`studio.map.texts.measure.side.${side}`)}</th>
                  <td className="border-t border-border py-2">
                    <span className="flex items-center gap-2">
                      <strong className="font-semibold whitespace-nowrap tabular-nums">{t('studio.map.texts.measure.of', { right: formatNumber(measure[side]), of: formatNumber(measure.of) })}</strong>
                      <span aria-hidden="true" className="tool-texts-bar" data-side={side}><span style={{ width: `${measure.of === 0 ? 0 : (100 * measure[side]) / measure.of}%` }} /></span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <details className="min-w-0 text-label-sm" data-texts-questions="">
            <summary className="w-fit cursor-pointer rounded-sm font-medium text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('studio.map.texts.measure.questions')}</summary>
            <ol className="mt-2 flex min-w-0 flex-col gap-2">
              {measure.questions.map((one, index) => (
                <li key={index} className="min-w-0 border-t border-border pt-2 wrap-anywhere">
                  <bdi className="block">{one.question}</bdi>
                  <span className="block text-secondary">{t('studio.map.texts.measure.wanted')} <bdi className="font-medium text-foreground">{one.right}</bdi></span>
                  {(['before', 'after'] as const).map((side) => {
                    const isRight = side === 'before' ? one.wasRight : one.isRight
                    return (
                      <span key={side} className="block text-secondary">
                        {t(`studio.map.texts.measure.side.${side}`)}: <span className={isRight ? 'text-success' : 'text-destructive'}>{t(isRight ? 'studio.map.texts.measure.wasRight' : 'studio.map.texts.measure.wasWrong')}</span>
                        {!isRight && <> <bdi>{one[side] ?? t('studio.map.texts.measure.noTool')}</bdi></>}
                      </span>
                    )
                  })}
                </li>
              ))}
            </ol>
          </details>
        </>
      ) : <p className="text-label-sm text-secondary">{t(isAtIt ? 'studio.map.texts.measure.now' : 'studio.map.texts.measure.none')}</p>}
      {onMeasure && canMeasure && <div><SecondaryButton disabled={busy} onClick={onMeasure} data-texts-measure-now="">{t(measure ? 'studio.map.texts.measure.again' : 'studio.map.texts.measure.begin')}</SecondaryButton></div>}
    </section>
  )
}

export function Findings({ look: { close, promises }, onOpen }: Pick<BesideProps, 'look' | 'onOpen'>) {
  const { t } = useTranslation()
  const id = useId()
  /** The sentence around the two names, which are buttons. */
  const between = t('studio.map.texts.look.closeSays', { one: '\u0000', other: '\u0000' }).split('\u0000')
  const opens = (key: StudioToolTextsKey, name: string) => <button type="button" onClick={() => onOpen(key)} className={`${LINK} rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent`} data-texts-goto={keyOf(key)}><bdi>{name}</bdi></button>
  return (
    <section aria-labelledby={id} className={CARD} data-texts-findings={close.length + promises.length}>
      <h3 id={id} className={SECTION_TITLE}>{t('studio.map.texts.look.title')}</h3>
      {close.length + promises.length === 0 ? <p className="text-label-sm text-secondary">{t('studio.map.texts.look.nothing')}</p> : (
        <ul role="list" className="flex max-h-96 min-w-0 flex-col gap-2 overflow-y-auto text-label-sm">
          {promises.map((one) => (
            <li key={`promise ${keyOf(one)}`} className="min-w-0 wrap-anywhere"><Pill tone="bad">{t('studio.map.texts.look.promises')}</Pill> {opens(one, one.name)}: {t(`studio.map.texts.look.promise.${one.does}`, { name: one.name, word: one.word })}</li>
          ))}
          {close.map(({ names, keys }) => (
            <li key={`close ${keys.map(keyOf).join(' ')}`} className="min-w-0 wrap-anywhere"><Pill tone="weak">{t('studio.map.texts.look.close')}</Pill> {between[0]}{opens(keys[0], names[0])}{between[1]}{opens(keys[1], names[1])}{between[2]}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function Written({ look: { written } }: Pick<BesideProps, 'look'>) {
  const { t } = useTranslation()
  const id = useId()
  if (written.texts === 0) return null
  return (
    <section aria-labelledby={id} className={`${CARD} bg-sunken`} data-texts-written={written.texts}>
      <h3 id={id} className={SECTION_TITLE}>{written.people.length > 0 ? t('studio.map.texts.written.by', { names: formatList(written.people.map(({ name }) => name ?? t('studio.map.somebody'))) }) : t('studio.map.texts.written.title')}</h3>
      <p className="text-label-sm text-secondary">{t('studio.map.texts.written.says', { count: written.texts, number: formatNumber(written.texts) })}</p>
    </section>
  )
}
