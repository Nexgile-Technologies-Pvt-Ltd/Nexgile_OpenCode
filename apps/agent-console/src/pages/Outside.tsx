/** `areas/<area>/outside`: whom outside the company the agents and workflows of the area may ask, how their emails look, and what they may say (docs/agents/outside-answers.md). */
import { Domains } from '../outside/pages/Domains.tsx'
import { Kinds } from '../outside/pages/Kinds.tsx'
import { MailDesigns } from '../outside/pages/MailDesigns.tsx'
import { useAnswer, usePlace, useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Page } from '../ui/Page.tsx'
import { type ConsolePageProps, maySee } from './index.ts'

export function Outside({ area }: ConsolePageProps) {
  const { t } = useTexts()
  usePlace()
  const known = useAnswer('outside_rules.get', { params: { area: area.id } })
  const { data: rules } = known
  const mayChange = maySee({ needs: 'outside_rules.allow_domain' }, area.roles)
  return (
    <Page title={t('outside.title')} known={known}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('outside.what')}</p>
      {rules && (
        <div className="max-w-6xl space-y-6">
          {!rules.sends && <Notice title={t('outside.noMail')}>{t('outside.noMail.more')}</Notice>}
          <Domains key={`domains-${area.id}`} area={area.id} rules={rules} known={known} mayChange={mayChange} />
          <MailDesigns key={`designs-${area.id}`} area={area.id} mayChange={mayChange} />
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Kinds key={`kinds-${area.id}`} area={area.id} rules={rules} known={known} mayChange={mayChange} />
            <section aria-labelledby="outside-always" className="min-w-0 rounded-lg border bg-paper p-4">
              <h2 id="outside-always" className="mb-2 text-label-lg font-semibold">
                {t('outside.always')}
              </h2>
              <ul className="ms-4 list-disc space-y-1 text-label">
                {(['code', 'once', 'seen', 'record'] as const).map((one) => (
                  <li key={one}>{t(`outside.always.${one}`)}</li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </Page>
  )
}
