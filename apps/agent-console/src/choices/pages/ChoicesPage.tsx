/** `connections?list=choices`: where agents work with one of several connections of the area under one name, and who may choose which (docs/agents/connection-choices.md). */
import type { ReactNode } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { ChoicesOf, NoChoicesYet, useChoices, WithSettings } from './ChoicesOf.tsx'

export function ChoicesPage({ area, me, lists }: { area: AreaOfMe; me: { id: string }; lists?: ReactNode }) {
  const { t } = useTexts()
  const known = useChoices(area)
  const all = known.data
  return (
    <Page title={t('connections.title')} open={t('connections.choices')} known={known}>
      {lists}
      {all && (
        <WithSettings area={area} me={me} refresh={() => void known.refresh()} mayChange={all.mayChange}>
          {(shared) => (
            <div className="max-w-5xl space-y-6">
              <p className="max-w-3xl">{t('choices.about')}</p>
              {all.names.length === 0 && all.possible.length === 0 && <Notice>{t('choices.none')}</Notice>}
              {all.names.map((of) => <ChoicesOf key={of.setting.name} of={of} area={area} me={me} all={all} shared={shared} />)}
              {all.possible.length > 0 && (
                <section aria-labelledby="no-choices" className="space-y-2">
                  <h2 id="no-choices" className="text-label-lg font-semibold">{t('choices.possible')}</h2>
                  <p className="max-w-3xl text-label text-secondary">{t(shared ? 'choices.possible.more' : 'choices.possible.others')}</p>
                  <ul className="divide-y divide-subtle rounded-lg border bg-paper">
                    {all.possible.map((of) => <NoChoicesYet key={`${of.package}.${of.connection}`} of={of} area={area} me={me} all={all} shared={shared} />)}
                  </ul>
                </section>
              )}
            </div>
          )}
        </WithSettings>
      )}
    </Page>
  )
}
