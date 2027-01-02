/** What the area says about its pages that are pictures: how much is read there, who does it, what of it leaves the network, and what that may cost. */
import { type ReactNode, useId } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { NoSettingsHere } from '../../new-parts/NoSettingsHere.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { type Shown, useTexts } from '../../state/console.tsx'
import { CARD } from '../../ui/card.ts'
import { dollarsIn } from '../../ui/dollars.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import type { PageReading } from './known.ts'
import { goesIn, readerName } from './words.ts'

const CHANGE = { path: 'files/reader/change', load: async () => (await withLateTexts(import('./ChangeReading.tsx'), 'agents.stop', 'agents.stop.covers', 'alerts', 'budgets', 'changes', 'pieces', 'reads', 'setting')).ChangeReading }

export function WhoReads({ area, me, known, now }: { area: AreaOfMe; me: { id: string }; known: Shown<PageReading>; now: PageReading }) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const { setting, reader, why, today, waits, canChange } = now
  const usd = (amount: string): string => dollarsIn(language, amount)
  const waiting = waits.find(({ name }) => name === 'pageReading')
  const isPaid = reader !== null && reader.kind !== 'here'
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`}>
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold">
        {t('reads.who')}
      </h2>
      <dl className="space-y-3 text-label">
        <Line name={t('reads.level')}>
          <span className="font-medium">{t(`pieces.level.${setting.level}`)}</span>. {t(`reads.level.${setting.level}`)} {t('reads.level.unless')}
        </Line>
        <Line name={t('reads.by')}>{reader ? `${readerName(texts, reader)}. ${goesIn(texts, reader)}` : t(`pieces.noReader.${why ?? 'no_folder'}`)}</Line>
        {isPaid && <Line name={t('reads.sends')}>{t(`reads.sends.${setting.sends}`)}</Line>}
        <Line name={t('reads.most')}>
          {isPaid && `${t('reads.most.money', { day: usd(setting.moneyOfDay), file: usd(setting.moneyOfFile) })} `}
          {t('reads.most.pages', { count: setting.pagesOfFile })}
          {today.pages > 0 && <span className="block text-secondary">{t('reads.today', { count: today.pages, cost: usd(today.usd) })}</span>}
        </Line>
      </dl>
      {waiting && (
        // the button that is off names it (`waitsId`)
        <p id="waits-pageReading" className="text-label">
          {t('reads.waits', { who: visible(waiting.by.name ?? waiting.by.id) })}{' '}
          {maySee({ needs: 'settings.list' }, area.roles) && (
            <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
              {t('reads.waits.to')}
            </Link>
          )}
        </p>
      )}
      {maySee({ needs: 'settings.set' }, area.roles) &&
        (canChange ? <OpenPage page={CHANGE} area={area} me={me} known={known} now={now} toCard={() => document.getElementById(id)} /> : <NoSettingsHere area={area} />)}
    </section>
  )
}

const Line = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt className="text-secondary">{name}</dt>
    <dd className="wrap-anywhere">{children}</dd>
  </div>
)
