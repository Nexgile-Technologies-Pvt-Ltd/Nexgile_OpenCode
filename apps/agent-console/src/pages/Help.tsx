/** `areas/<area>/help`: in a Runtime that Nexgile runs for its customer, who of its support asks to look inside, who may at the moment, and what they looked at (RDY-8, docs/agents/hosted-runtime.md#support). */
import { useRef } from 'react'
import { DoorCard } from '../help/pages/DoorCard.tsx'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import type { ConsolePageProps } from './index.ts'

const EVERY_MS = 10_000

export function Help({ area }: ConsolePageProps) {
  const { t } = useTexts()
  const known = useAnswer('help_doors.list', { params: { area: area.id } }, { every: EVERY_MS })
  const { data } = known
  const heading = useRef<HTMLHeadingElement>(null)
  const isOver = ({ state }: { state: string }): boolean => state === 'ended'
  const [now, before] = [data?.doors.filter((one) => !isOver(one)) ?? [], data?.doors.filter(isOver) ?? []]
  const on = { area, known, mayDecide: area.roles.includes('administrator'), goesAway: () => heading.current }
  return (
    <Page title={t('help.title')} known={known}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('help.what')}</p>
      {data && (
        <div className="grid max-w-4xl gap-8">
          <section aria-labelledby="help-now">
            <h2 ref={heading} id="help-now" tabIndex={-1} className="mb-2 text-label-lg font-semibold">
              {t('help.now')}
            </h2>
            {now.length === 0 ? <p>{t('help.now.none')}</p> : <ul className="grid gap-3">{now.map((door) => <DoorCard key={door.id} door={door} {...on} />)}</ul>}
          </section>
          {before.length > 0 && (
            <section aria-labelledby="help-before">
              <h2 id="help-before" className="mb-2 text-label-lg font-semibold">
                {t('help.before')}
              </h2>
              <ul className="grid gap-3">{before.map((door) => <DoorCard key={door.id} door={door} {...on} />)}</ul>
            </section>
          )}
        </div>
      )}
    </Page>
  )
}
