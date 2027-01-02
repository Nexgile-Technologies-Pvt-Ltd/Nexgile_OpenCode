/** On the page of the models: which of them translates what waits for a yes or an answer, and what its translations of a day may cost (docs/agents/approvals.md, "In another language"). */
import type { AreaOfMe } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { amountIn } from '../../runs/lengths.ts'
import { ModelAndMoney } from '../../settings/pages/ModelAndMoney.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import type { Role } from '../draft.ts'

const SETTING = 'translations'

export function TranslationsCard({ area, roles }: { area: AreaOfMe; roles: readonly Role[] }) {
  const { t, language } = useTexts()
  const known = useAnswer('settings.list', { params: { area: area.id } })
  const setting = known.data?.settings.find(({ name }) => name === SETTING)
  // a Runtime of before has no such setting
  if (known.data && !setting) return null
  const now = setting?.value as { model: string; money: string } | undefined
  const writers = roles.filter(({ writes }) => writes)
  const role = writers.find((one) => one.role === now?.model)
  return (
    <section aria-labelledby="translations" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id="translations" className="text-label-lg font-semibold">
        {t('models.translations.title')}
      </h2>
      <p className="mt-1 mb-3 text-label text-secondary">{t('models.translations.what')}</p>
      <KnownPart known={known} isSecond>
        {setting && now && (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
            {!role && <Notice>{t('models.translations.noRole', { role: visible(now.model) })}</Notice>}
            <dl className="flex flex-wrap gap-x-8 gap-y-2 text-label">
              <div className="min-w-0">
                <dt className="text-secondary">{t('models.translations.model')}</dt>
                <dd className="font-medium wrap-anywhere">
                  {visible(now.model)}
                  {role?.models[0] && <span className="font-normal text-secondary"> · {visible(role.models[0].model)}</span>}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-secondary">{t('models.translations.money')}</dt>
                <dd className="font-medium">{amountIn(language, now.money)}</dd>
              </div>
            </dl>
            {known.data!.proposals.some(({ name }) => name === SETTING) && (
              <p className="text-label">
                {t('models.translations.waits')}{' '}
                <Link to={areaPath(area.id, 'changes')} className="font-medium underline underline-offset-2">
                  {t('models.translations.waits.to')}
                </Link>
              </p>
            )}
            {setting.may === 'free' && maySee({ needs: 'settings.set' }, area.roles) && (
              <div className="justify-self-start">
                <ModelAndMoney
                  area={area.id}
                  setting={SETTING}
                  titleKey="models.translations.dialog"
                  moneyHintKey="models.translations.money.hint"
                  model={now.model}
                  money={now.money}
                  change={setting.change?.number ?? null}
                  roles={writers.map(({ role }) => role)}
                  at={known.at}
                  refresh={() => void known.refresh()}
                />
              </div>
            )}
          </div>
        )}
      </KnownPart>
    </section>
  )
}
