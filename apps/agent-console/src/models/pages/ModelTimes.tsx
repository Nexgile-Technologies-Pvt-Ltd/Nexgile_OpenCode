/** On the page of the models: how long each one takes until its first word and altogether, and how much it thinks, for all days together and for each one (SEE-1). */
import { Fragment, useMemo, useState } from 'react'
import { lengthIn, tagOf } from '../../runs/lengths.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { visible } from '../../ui/outside.ts'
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
  const [isWhole, setWhole] = useState(false)
  const { data, error, isLost } = useAnswer('models.times', { params: { area }, query: { days: Number(days) } }, { every: EVERY_TIMES_MS })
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
  const numbers = (one: TimesOfModel) => (
    <>
      {GROUPS.map((group) => {
        const spread = one[group]
        // an answer says it, or its vendor does not
        if (group === 'thinking' && spread === null && one.calls > one.failed) return <td key={group} colSpan={3} className={`border-0 px-1.5 py-2 text-center text-secondary ${FIRST}`}>{t('times.notTold')}</td>
        return PARTS_OF_HUNDRED.map((part, index) => (
          <td key={`${group} ${part}`} className={`${CELL} ${index === 0 ? FIRST : ''}`}>
            {spread === null ? '–' : group === 'thinking' ? spread[part].toLocaleString(tagOf(language)) : lengthIn(language, spread[part])}
          </td>
        ))
      })}
      <td className={`${CELL} pe-4 ${FIRST}`}>{one.wordsInSecond?.toLocaleString(tagOf(language), { maximumFractionDigits: 1 }) ?? '–'}</td>
    </>
  )
  return (
    <section aria-labelledby="how-long-models-take" className="min-w-0 rounded-lg border bg-paper">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1 basis-80">
          <h2 id="how-long-models-take" className="font-semibold">
            {t('times.models.title')}
          </h2>
          <p className="max-w-3xl text-label text-secondary">{t('times.models.what')}</p>
        </div>
        <Segments<(typeof DAYS)[number]> label={t('times.models.days')} field="days" options={DAYS.map((id) => ({ id, name: t(`times.models.days.${id}`) }))} chosen={days} onChoose={setDays} />
      </div>
      {error && <div className="px-4 pb-3"><ErrorNotice error={error} /></div>}
      {!error && models.length === 0 && (
        <p className="border-t border-subtle px-4 py-4 text-label text-secondary">{data ? t('times.models.none') : t(isLost ? 'shell.nothingYet' : 'shell.loading')}</p>
      )}
      {models.length > 0 && (
        <div className="overflow-x-auto border-t border-subtle text-label" tabIndex={0} role="region" aria-label={t(`times.models.days.${days}`)}>
          <table className="w-full min-w-[43rem] border-collapse">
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
              {models.slice(0, isWhole ? undefined : FIRST_MODELS).map(({ key, all, days: single }) => {
                const isOpen = open.has(key)
                return (
                  <Fragment key={key}>
                    <tr className="border-t border-subtle align-top">
                      <th scope="row" className="min-w-32 border-0 px-4 py-2 text-start font-medium wrap-anywhere">
                        {nameOf(all)}
                        {callsOf(all)}
                        {single.length > 1 && (
                          <button type="button" aria-expanded={isOpen} aria-label={t('times.models.eachDay.of', { model: nameOf(all) })} onClick={() => press(key)} className="flex min-h-6 items-center gap-1 font-normal text-secondary underline underline-offset-2 pointer-coarse:min-h-11">
                            {t('times.models.eachDay')}
                          </button>
                        )}
                      </th>
                      {numbers(all)}
                    </tr>
                    {isOpen &&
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
                )
              })}
            </tbody>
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
