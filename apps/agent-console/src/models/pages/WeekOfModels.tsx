/** Beside the calls of a run: how long its models take until the first word, over the last days of the area. */
import type { Answer } from '../../api/client.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { lengthIn } from '../../runs/lengths.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { EVERY_TIMES_MS, keyOfModel, PARTS_OF_HUNDRED } from '../model-times.ts'

type Asked = Pick<Answer<'runs.times'>['calls'][number], 'model'>
/** A run asks a few, and a list of roles has a few more. */
const MOST = 8
/** In a narrow window the three numbers need the room beside them. */
const CELL = 'px-3 py-2 max-[24rem]:px-1.5'

export function WeekOfModels({ area, asked }: { area: AreaOfMe; asked: readonly Asked[] }) {
  // how the models do is for those who look after the area
  return maySee({ needs: 'models.times' }, area.roles) ? <Week area={area.id} asked={asked} /> : null
}

function Week({ area, asked }: { area: string; asked: readonly Asked[] }) {
  const { t, language } = useTexts()
  const { data } = useAnswer('models.times', { params: { area }, query: { days: 7 } }, { every: EVERY_TIMES_MS })
  const own = new Set(asked.flatMap(({ model }) => (model ? [keyOfModel(model)] : [])))
  const models = (data?.models ?? []).filter((one) => one.day === null && one.firstWord !== null && own.has(keyOfModel(one))).slice(0, MOST)
  if (models.length === 0) return null
  const isTwice = (name: string): boolean => models.filter(({ model }) => model === name).length > 1
  return (
    <section aria-labelledby="week-of-models" className="min-w-0 rounded-lg border bg-paper py-3 text-label">
      <h2 id="week-of-models" className="px-4 text-copy font-semibold">
        {t('times.models.week')}
      </h2>
      <table className="mt-1 w-full border-collapse">
        <thead className="bg-transparent text-secondary">
          <tr>
            <th scope="col" className={`${CELL} ps-4 max-[24rem]:ps-3 text-start font-normal`}>{t('times.models.firstWord')}</th>
            {PARTS_OF_HUNDRED.map((part) => (
              <th key={part} scope="col" className={`${CELL} text-end font-normal last:pe-4 max-[24rem]:last:pe-3`}>{t(`times.models.${part}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {models.map((one) => (
            <tr key={keyOfModel(one)}>
              <th scope="row" className={`${CELL} ps-4 max-[24rem]:ps-3 text-start font-normal wrap-anywhere`}>{visible(isTwice(one.model) ? `${one.model} (${one.connection})` : one.model)}</th>
              {PARTS_OF_HUNDRED.map((part) => (
                <td key={part} className={`${CELL} text-end whitespace-nowrap tabular-nums last:pe-4 max-[24rem]:last:pe-3`}>{lengthIn(language, one.firstWord![part])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 pt-2 text-secondary">
        {t('times.models.telemetry')}{' '}
        <Link to={areaPath(area, 'models')} className="underline underline-offset-2">{t('times.models.all')}</Link>
      </p>
    </section>
  )
}
