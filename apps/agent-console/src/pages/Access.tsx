/** Who has which role in the area, who answers for its agents, the access keys of programs, and whether the traces hold the values of the cases. */
import type { TextKey } from '../i18n/index.ts'
import { WhoAnswers } from '../identities/pages/WhoAnswers.tsx'
import { Keys } from '../keys/pages/Keys.tsx'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import type { ConsolePageProps } from './index.ts'
import { TraceContent } from './TraceContent.tsx'

const ROLE_NAMES: Record<string, TextKey> = { builder: 'role.builder', approver: 'role.approver', operator: 'role.operator', auditor: 'role.auditor', administrator: 'role.administrator' }

export function Access({ area }: ConsolePageProps) {
  const { t } = useTexts()
  const people = useAnswer('people.list', { params: { area: area.id } })
  const roleName = (role: string): string => (ROLE_NAMES[role] ? t(ROLE_NAMES[role]) : role)
  return (
    <Page title={t('access.title')} known={people}>
      <section aria-labelledby="people" className="mb-8 max-w-3xl">
        <h2 id="people" className="mb-2 text-label-lg font-semibold">
          {t('access.people')}
        </h2>
        <ul className="divide-y divide-subtle rounded-lg border bg-paper">
          {people.data?.people.map((person) => (
            <li key={person.id} className="px-4 py-3">
              <p className="font-medium break-words">{person.name}</p>
              {person.email && <p className="text-label break-all text-secondary">{person.email}</p>}
              <p className="text-label break-words">{person.roles.map(({ role, source }) => (source === 'group' ? t('access.roleFromGroup', { role: roleName(role) }) : roleName(role))).join(', ')}</p>
            </li>
          ))}
        </ul>
        {people.data?.more && <p className="mt-2 text-label text-secondary">{t('access.more')}</p>}
      </section>
      <WhoAnswers key={`answers-${area.id}`} area={area} />
      <Keys key={area.id} area={area} />
      <TraceContent area={area} />
    </Page>
  )
}
