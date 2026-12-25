/** The area, and what the person may do in it. */
import type { TextKey } from '../i18n/index.ts'
import { useAnswer, useNow, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import { clockIn } from '../ui/time.ts'
import { ContentRules } from './ContentRules.tsx'
import type { ConsolePageProps } from './index.ts'

const ROLES: Record<string, { name: TextKey; does: TextKey }> = {
  builder: { name: 'role.builder', does: 'role.builder.does' },
  approver: { name: 'role.approver', does: 'role.approver.does' },
  operator: { name: 'role.operator', does: 'role.operator.does' },
  auditor: { name: 'role.auditor', does: 'role.auditor.does' },
  administrator: { name: 'role.administrator', does: 'role.administrator.does' },
}

export function Overview({ area }: ConsolePageProps) {
  const { t, language } = useTexts()
  const known = useAnswer('area.get', { params: { area: area.id } })
  const now = useNow()
  return (
    <Page title={area.name} known={known}>
      <section aria-labelledby="roles" className="max-w-prose">
        <h2 id="roles" className="mb-2 text-label-lg font-semibold">
          {t('overview.roles')}
        </h2>
        <dl className="divide-y divide-subtle rounded-lg border bg-paper">
          {area.roles.map((role) => (
            <div key={role} className="px-4 py-3">
              <dt className="font-medium break-words">{ROLES[role] ? t(ROLES[role].name) : role}</dt>
              <dd className="text-secondary">{t(ROLES[role]?.does ?? 'role.ofPackage.does')}</dd>
            </div>
          ))}
        </dl>
      </section>
      {known.data && <p className="mt-6 text-label text-secondary">{t('overview.timeZone', { zone: known.data.timeZone, time: clockIn(language, now, known.data.timeZone) })}</p>}
      {known.data && <ContentRules {...known.data.content} />}
    </Page>
  )
}
