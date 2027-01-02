/** All that could read the pages of an area: this machine, the models that see, and the services of other companies. An administrator tries each with a made-up page before anybody chooses it, and connects the services. */
import { useId } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown, useTexts } from '../../state/console.tsx'
import { CARD } from '../../ui/card.ts'
import { dollarsIn } from '../../ui/dollars.ts'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import type { Choice, Extra, PageReading, Service } from './known.ts'
import { TryReader } from './TryReader.tsx'
import { goesIn, readerName } from './words.ts'

const FORM = { path: 'files/reader/service', load: async () => (await withLateTexts(import('./ServiceForm.tsx'), 'agents.stop', 'agents.stop.covers', 'alerts', 'budgets', 'changes', 'memoryService', 'reads', 'secrets', 'setting')).ServiceButtons }

interface ReadersProps {
  area: AreaOfMe
  me: { id: string }
  known: Shown<PageReading>
  now: PageReading
}

export function Readers({ area, me, known, now }: ReadersProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const blind = now.choices.filter(({ why }) => why === 'not_seeing')
  const others = now.choices.filter(({ by, why }) => why !== 'not_seeing' && !now.services.some((service) => service.id === by))
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`}>
      <h2 id={id} className="text-label-lg font-semibold">
        {t('reads.readers')}
      </h2>
      <p className="text-label text-secondary">{t('reads.readers.about')}</p>
      <ul className="divide-y text-label">
        {others.map((choice) => (
          <li key={choice.by} data-reader={choice.by} className="space-y-1.5 py-3 first:pt-0">
            <Head name={readerName(texts, choice.reader)} isNow={choice.by === now.setting.by && choice.why === null} />
            <About choice={choice} />
            {choice.why === null && <TryReader area={area} known={known} by={choice.by} name={readerName(texts, choice.reader)} />}
          </li>
        ))}
        {now.services.map((service) => (
          <OfService key={service.id} area={area} me={me} known={known} now={now} service={service} />
        ))}
      </ul>
      {blind.length > 0 && <p className="text-label text-secondary">{t('reads.readers.blind', { names: new Intl.ListFormat(texts.language).format(blind.map(({ by }) => `“${visible(by)}”`)) })}</p>}
    </section>
  )
}

/** `isNow`: it is chosen, and it can. Why it can not stands below it otherwise. */
function Head({ name, isNow }: { name: string; isNow: boolean }) {
  const { t } = useTexts()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="min-w-0 font-medium wrap-anywhere">{name}</h3>
      {isNow && <Pill tone="info">{t('reads.isNow')}</Pill>}
    </div>
  )
}

/** Where the pages go, and what one costs there. */
function About({ choice: { reader, usdOfPage, why } }: { choice: Choice }) {
  const texts = useTexts()
  const { t, language } = texts
  if (why !== null) return <p>{t(`pieces.noReader.${why}`)}</p>
  return (
    <p>
      {goesIn(texts, reader)} {usdOfPage === null ? t('reads.page.free') : t('reads.page.price', { cost: dollarsIn(language, usdOfPage) })}
    </p>
  )
}

/** What a service finds only when it is asked for it, and paid. */
const KIND_OF = { formulas: 'formula', ticks: 'tick' } as const satisfies Record<Extra, Service['finds'][number]>

function OfService({ area, me, known, now, service }: ReadersProps & { service: Service }) {
  const { t, language } = useTexts()
  const { id, title, vendor, finds, now: connected, whyNot } = service
  const choice = now.choices.find(({ by }) => by === id)
  const names = new Intl.ListFormat(language).format([...finds, ...(connected?.extras ?? []).map((extra) => KIND_OF[extra])].map((kind) => t(`pieces.kind.${kind}`)))
  return (
    <li data-reader={id} className="space-y-1.5 py-3 last:pb-0">
      <Head name={title} isNow={id === now.setting.by && !choice?.why} />
      <p>{t('reads.service.of', { vendor })}</p>
      {connected && choice && <About choice={choice} />}
      {connected && <p className="text-secondary">{t('reads.service.finds', { what: names })}</p>}
      {connected?.key && <p className="text-secondary wrap-anywhere">{t(connected.key.in === 'named' ? 'reads.key.named' : 'reads.key.elsewhere', { name: visible(connected.key.at) })}</p>}
      {whyNot !== null ? (
        <p lang="en" className="text-secondary">
          {whyNot}
        </p>
      ) : (
        maySee({ needs: 'settings.set' }, area.roles) && now.canChange && <OpenPage page={FORM} area={area} me={me} known={known} now={now} service={service} />
      )}
      {connected && choice?.why === null && <TryReader area={area} known={known} by={id} name={title} />}
    </li>
  )
}
