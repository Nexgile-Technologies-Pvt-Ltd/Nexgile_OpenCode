/** One change: who, when and why, what it made different, and what would be different if somebody went back to it. */
import { useState } from 'react'
import type { ConsolePageProps } from '../../pages/index.ts'
import { timesIn } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Link } from '../../ui/Link.tsx'
import { KnownPart, MayCome, Page } from '../../ui/Page.tsx'
import { settingName } from '../words.ts'
import { Facts } from './ChangeList.tsx'
import { Differences, Value } from './Differences.tsx'
import { GoBack, waitsId } from './SettingButtons.tsx'
import { useSettings } from './state.ts'

const SIDES = ['before', 'now'] as const

export function ChangePage({ area, me, number }: Pick<ConsolePageProps, 'area' | 'me'> & { number: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const params = { area: area.id, number: Number(number) }
  const [beside, setBeside] = useState<(typeof SIDES)[number]>('before')
  const known = useAnswer('settings.get_change', { params, query: { beside: 'before' } })
  const { shared, wayBack, mayChange, known: settings } = useSettings(area, me, () => void known.refresh())
  const { data } = known
  const setting = data && wayBack(data)
  const waits = data !== undefined && shared.proposals.some((one) => one.name === data.name)
  return (
    <Page title={data ? settingName(texts, data.name) : t('changes.one', { number })} known={known}>
      {data && (
        <div className="max-w-4xl">
          <p className="mb-1 flex flex-wrap items-center gap-2 text-label font-medium">
            {t('changes.one', { number: String(data.number) })}
            <span className={`rounded-full px-2 py-0.5 ${data.isNow ? 'bg-success-tint' : 'bg-fill-selected'}`}>{t(data.isNow ? 'changes.isNewest' : 'changes.isOlder')}</span>
          </p>
          <Facts change={data} times={timesIn(language, data.timeZone, data.at, data.at)} />
          <section aria-labelledby="change-differences" className="mt-6">
            <h2 id="change-differences" className="mb-2 text-title">
              {t('changes.differences')}
            </h2>
            {!data.isNow && (
              <fieldset className="mb-3 flex flex-wrap gap-x-5 gap-y-2 text-label">
                <legend className="sr-only">{t('changes.differences.beside')}</legend>
                {SIDES.map((side) => (
                  <label key={side} className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
                    <input type="radio" name="beside" value={side} checked={beside === side} onChange={() => setBeside(side)} />
                    {t(`changes.beside.${side}`)}
                  </label>
                ))}
              </fieldset>
            )}
            {beside === 'before' || data.isNow ? <Differences name={data.name} differences={data.differences} isCut={data.more} /> : <BesideNow area={area.id} number={data.number} newest={setting?.change?.number} />}
          </section>
          <section aria-labelledby="change-value" className="mt-6">
            <h2 id="change-value" className="mb-2 text-title">
              {t('changes.value')}
            </h2>
            <div className="text-label">{data.value === null ? t('changes.value.file') : <Value name={data.name} value={data.value} />}</div>
          </section>
          {mayChange && <MayCome known={settings} />}
          {setting && (
            <div className="mt-6">
              {waits && <p id={waitsId(data.name)} className="mb-2 text-label text-secondary">{t('changes.waits')}</p>}
              <GoBack to={data.number} setting={setting} {...shared} />
            </div>
          )}
        </div>
      )}
      <p className="mt-6">
        <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
          {t('changes.toList')}
        </Link>
      </p>
      <AreaClock timeZone={data?.timeZone} />
    </Page>
  )
}

/** `newest`: with a newer change, "now" is another value. */
function BesideNow({ area, number, newest }: { area: string; number: number; newest: number | undefined }) {
  const known = useAnswer('settings.get_change', { params: { area, number }, query: { beside: 'now' } })
  return (
    <KnownPart key={newest} known={known} isSecond>
      {known.data && <Differences name={known.data.name} differences={known.data.differences} isCut={known.data.more} isAhead />}
    </KnownPart>
  )
}
