/** On the page of the models: how long each one takes until its first word and altogether, and how much it thinks, for all days together and for each one (SEE-1). */
import { Fragment, useMemo, useState } from 'react'
import { usePageSearch } from '@nexgile/ui/page-search'
import { lengthIn, tagOf } from '../../runs/lengths.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { dayIn } from '../../ui/time.ts'
import { EVERY_TIMES_MS, PARTS_OF_HUNDRED, type TimesOfModel, withDays } from '../model-times.ts'

const DAYS = ['1', '7', '30'] as const
const FIRST_MODELS = 20
const CELL = 'border-0 px-1.5 py-2 text-end whitespace-nowrap tabular-nums'
/** Where a group of three numbers begins. */
const FIRST = 'border-s border-subtle'
const GROUPS = ['firstWord', 'whole', 'thinking'] as const

export function ModelTimes({ area }: { area: string }) {
  const { t, language } = useTexts()
  const [days, setDays] = useState<(typeof DAYS)[number]>('7')
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [isAsked, setWhole] = useState(false)
  const isWhole = usePageSearch() || isAsked
  const known = useAnswer('models.times', { params: { area }, query: { days: Number(days) } }, { every: EVERY_TIMES_MS })
  const { data } = known
  const models = useMemo(() => (data ? withDays(data) : []), [data])
  const isTwice = (name: string): boolean => models.filter(({ all }) => all.model === name).length > 1
  const nameOf = ({ connection, model }: TimesOfModel): string => visible(model === '' ? t('times.models.nobody') : isTwice(model) ? `${model} (${connection})` : model)
  const press = (key: string): void => setOpen(open.has(key) ? new Set([...open].filter((one) => one !== key)) : new Set([...open, key]))

  const callsOf = (one: TimesOfModel) => (
    <span className="block font-normal text-secondary">
      {t('times.models.callsOf', { count: one.calls })}
      {one.failed > 0 && <span className="block text-destructive">{t('times.models.failed', { count: one.failed })}</span>}
    </span>
  )
  const three = (one: TimesOfModel, group: (typeof GROUPS)[number], first = '') => {
    const spread = one[group]
    // an answer says it, or its vendor does not
    if (group === 'thinking' && spread === null && one.calls > one.failed) return <td key={group} colSpan={3} className={`border-0 px-1.5 py-2 text-center text-secondary ${first}`}>{t('times.notTold')}</td>
    return PARTS_OF_HUNDRED.map((part, index) => (
      <td key={`${group} ${part}`} className={`${CELL} ${index === 0 ? first : ''}`}>
        {spread === null ? '–' : group === 'thinking' ? spread[part].toLocaleString(tagOf(language)) : lengthIn(language, spread[part])}
      </td>
    ))
  }
  const speed = (one: TimesOfModel): string => one.wordsInSecond?.toLocaleString(tagOf(language), { maximumFractionDigits: 1 }) ?? '–'
  const numbers = (one: TimesOfModel) => (
    <>
      {GROUPS.map((group) => three(one, group, FIRST))}
      <td className={`${CELL} pe-4 ${FIRST}`}>{speed(one)}</td>
    </>
  )
  /** The same in four lines, where the card has no room for ten numbers beside each other. */
  const lines = (one: TimesOfModel, indent = 'ps-4 @max-2xs:ps-2') => (
    <>
      {GROUPS.map((group) => (
        <tr key={group} className="align-baseline [&>td]:px-1 [&>td]:py-1 [&>td:last-child]:pe-4 @max-2xs:[&>td:last-child]:pe-2">
          <th scope="row" className={`border-0 py-1 pe-1 text-start font-normal text-secondary break-words ${indent}`}>{t(`times.models.${group}`)}</th>
          {three(one, group)}
        </tr>
      ))}
      <tr className="align-baseline [&>td]:pt-1 [&>td]:pb-3">
        <th scope="row" className={`border-0 pt-1 pe-1 pb-3 text-start font-normal text-secondary wrap-anywhere ${indent}`}>{t('times.calls.speed')}</th>
        <td colSpan={3} className={`${CELL} pe-4`}>{speed(one)}</td>
      </tr>
    </>
  )
  const eachDay = (key: string, all: TimesOfModel) => (
    <button type="button" aria-expanded={open.has(key)} aria-label={t('times.models.eachDay.of', { model: nameOf(all) })} onClick={() => press(key)} className="flex min-h-6 items-center gap-1 font-normal text-secondary underline underline-offset-2 pointer-coarse:min-h-11">
      {t('times.models.eachDay')}
    </button>
  )
  const shown = models.slice(0, isWhole ? undefined : FIRST_MODELS)
  return (
    <section aria-labelledby="how-long-models-take" className="@container min-w-0 rounded-lg border bg-paper">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1 basis-80">
          <h2 id="how-long-models-take" className="font-semibold">
            {t('times.models.title')}
          </h2>
          <p className="max-w-3xl text-label text-secondary">{t('times.models.what')}</p>
        </div>
        <Segments<(typeof DAYS)[number]> label={t('times.models.days')} field="days" options={DAYS.map((id) => ({ id, name: t(`times.models.days.${id}`) }))} chosen={days} onChoose={setDays} />
      </div>
      {!data && <div className="px-4 pb-4"><KnownPart known={known} isSecond /></div>}
      {data && models.length === 0 && <p className="border-t border-subtle px-4 py-4 text-label text-secondary">{t('times.models.none')}</p>}
      {models.length > 0 && (
        <div className="border-t border-subtle text-label">
          <table className="hidden w-full border-collapse @min-[43rem]:table">
            <thead className="text-secondary">
              <tr>
                <th rowSpan={2} scope="col" className="border-0 px-4 py-2 text-start align-bottom font-normal">{t('times.models.model')}</th>
                {GROUPS.map((group) => (
                  <th key={group} colSpan={3} scope="colgroup" className={`border-0 px-2 pt-2 pb-0 text-center font-normal ${FIRST}`}>{t(`times.models.${group}`)}</th>
                ))}
                <th rowSpan={2} scope="col" className={`w-22 border-0 py-2 ps-2 pe-4 text-end align-bottom font-normal ${FIRST}`}>{t('times.calls.speed')}</th>
              </tr>
              <tr>
                {GROUPS.map((group) => PARTS_OF_HUNDRED.map((part, index) => <th key={`${group} ${part}`} scope="col" className={`${CELL} font-normal ${index === 0 ? FIRST : ''}`}>{t(`times.models.${part}`)}</th>))}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ key, all, days: single }) => (
                <Fragment key={key}>
                  <tr className="border-t border-subtle align-top">
                    <th scope="row" className="min-w-32 border-0 px-4 py-2 text-start font-medium wrap-anywhere">
                      {nameOf(all)}
                      {callsOf(all)}
                      {single.length > 1 && eachDay(key, all)}
                    </th>
                    {numbers(all)}
                  </tr>
                  {open.has(key) &&
                    single.map((one) => (
                      <tr key={one.day} className="border-t border-subtle align-top text-secondary">
                        <th scope="row" className="border-0 py-2 ps-8 pe-4 text-start font-normal whitespace-nowrap">
                          {dayIn(language, one.day!)}
                          {callsOf(one)}
                        </th>
                        {numbers(one)}
                      </tr>
                    ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          <table className="w-full border-collapse @min-[43rem]:hidden">
            <thead className="text-secondary">
              <tr className="[&>th]:px-1 [&>th:last-child]:pe-4">
                <td className="border-0" />
                {PARTS_OF_HUNDRED.map((part) => <th key={part} scope="col" className={`${CELL} font-normal`}>{t(`times.models.${part}`)}</th>)}
              </tr>
            </thead>
            {shown.map(({ key, all, days: single }) => (
              <Fragment key={key}>
                <tbody className="border-t border-subtle">
                  <tr>
                    <th scope="rowgroup" colSpan={4} className="border-0 px-4 pt-2 pb-1 text-start font-medium wrap-anywhere">
                      {nameOf(all)}
                      {callsOf(all)}
                      {single.length > 1 && eachDay(key, all)}
                    </th>
                  </tr>
                  {lines(all)}
                </tbody>
                {open.has(key) &&
                  single.map((one) => (
                    <tbody key={one.day} className="border-t border-subtle">
                      <tr>
                        <th scope="rowgroup" colSpan={4} className="border-0 pt-2 pe-4 pb-1 ps-6 text-start font-normal">
                          {dayIn(language, one.day!)}
                          {callsOf(one)}
                        </th>
                      </tr>
                      {lines(one, 'ps-6')}
                    </tbody>
                  ))}
              </Fragment>
            ))}
          </table>
        </div>
      )}
      {!isWhole && models.length > FIRST_MODELS && (
        <Button className="mx-4 my-2" onClick={() => setWhole(true)}>
          {t('times.models.more', { count: models.length })}
        </Button>
      )}
      <p className="border-t border-subtle px-4 py-2 text-label text-secondary">{t('times.models.telemetry')}</p>
    </section>
  )
}
