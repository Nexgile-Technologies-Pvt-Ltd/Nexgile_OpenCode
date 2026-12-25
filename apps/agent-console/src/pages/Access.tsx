/** Who has which role in the area, the access keys of programs, and whether the traces hold the values of the cases. */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { useAnswer, useNow, useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Page } from '../ui/Page.tsx'
import { momentIn } from '../ui/time.ts'
import type { ConsolePageProps } from './index.ts'
import { TraceContent } from './TraceContent.tsx'

const ROLE_NAMES: Record<string, TextKey> = { builder: 'role.builder', approver: 'role.approver', operator: 'role.operator', auditor: 'role.auditor', administrator: 'role.administrator' }
type Key = Answer<'access_keys.list'>['keys'][number]

/** What stands about a key: that it is over, or until when it holds. */
function endOf(key: Key, now: number): { text: TextKey; at: string } {
  if (key.revokedAt) return { text: 'access.key.revoked', at: key.revokedAt }
  return { text: Date.parse(key.endsAt) <= now ? 'access.key.ended' : 'access.key.until', at: key.endsAt }
}

export function Access({ area }: ConsolePageProps) {
  const { t, language } = useTexts()
  const now = useNow()
  const params = { area: area.id }
  const people = useAnswer('people.list', { params })
  const keys = useAnswer('access_keys.list', { params })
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
      {keys.data && (
        <section aria-labelledby="keys" className="max-w-3xl">
          <h2 id="keys" className="mb-2 text-label-lg font-semibold">
            {t('access.keys')}
          </h2>
          {keys.data.keys.length === 0 ? (
            <Notice>{t('access.noKeys')}</Notice>
          ) : (
            <ul className="divide-y divide-subtle rounded-lg border bg-paper">
              {keys.data.keys.map((key) => {
                const { text, at } = endOf(key, now)
                return (
                  <li key={key.id} className="px-4 py-3">
                    <p className="font-medium break-words">{key.name}</p>
                    <p className="text-label text-secondary">
                      {roleName(key.role)} · <code className="font-mono text-mono-ui">{key.start}…</code>
                    </p>
                    <p className="text-label">{t(text, { at: momentIn(language, Date.parse(at)) })}</p>
                  </li>
                )
              })}
            </ul>
          )}
          {keys.data.more && <p className="mt-2 text-label text-secondary">{t('access.more')}</p>}
        </section>
      )}
      <TraceContent area={area} />
    </Page>
  )
}
