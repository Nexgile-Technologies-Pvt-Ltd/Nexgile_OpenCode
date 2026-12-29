/** The start for somebody who is signed in and has no role in any area: whom to ask for one, and what agents remember about them all the same. */
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'

export function NoRole({ me }: { me: { id: string; email: string | null } }) {
  const { t } = useTexts()
  const { data } = useAnswer('my_memory.areas')
  return (
    <Page title={t('memories.noRole')}>
      <p className="mb-4 max-w-prose">{t('memories.noRole.more')}</p>
      <p className="wrap-anywhere">{me.email ?? me.id}</p>
      {data && data.areas.length > 0 && (
        <>
          <p className="mt-6 mb-2 max-w-prose">{t('memories.noRole.kept')}</p>
          <ul className="max-w-prose divide-y divide-subtle rounded-lg border">
            {data.areas.map(({ id, name }) => (
              <li key={id}>
                <Link to={areaPath(id, 'memory', 'me')} className="block px-4 py-3 break-words hover:bg-fill-hover">
                  {visible(name)}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Page>
  )
}
