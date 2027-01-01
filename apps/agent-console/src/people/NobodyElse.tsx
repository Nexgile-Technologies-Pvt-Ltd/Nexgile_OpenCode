/** Beside what the reader asked for and a second person has to agree to: that there is nobody yet who could, and where somebody gets the role. Else nothing. */
import { areaPath } from '../state/address.ts'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { roleName } from './roles.ts'

const EVERY_MS = 60_000

export interface NobodyElseProps {
  area: string
  /** What the other person needs: a role here, or the one of an administrator in every area. */
  role: 'administrator' | 'operator' | 'everywhere'
}

export function NobodyElse({ area, role }: NobodyElseProps) {
  const texts = useTexts()
  const { t } = texts
  const { data: me } = useAnswer('me.get')
  const { data } = useAnswer('people.who_else', { params: { area } }, { every: EVERY_MS })
  if (!data || (role === 'everywhere' ? data.everywhere !== false : data.roles.includes(role))) return null
  const mayGive = me?.areas.find(({ id }) => id === area)?.roles.includes('administrator')
  return (
    <Notice data-nobody-else={role}>
      <p>{role === 'everywhere' ? t('shell.nobodyElse.everywhere') : t('shell.nobodyElse', { role: roleName(texts, role) })}</p>
      <p>
        {t('shell.nobodyElse.group')}{' '}
        {mayGive ? (
          <Link to={areaPath(area, 'access')} className="underline underline-offset-2">
            {t('shell.nobodyElse.give')}
          </Link>
        ) : (
          t('shell.nobodyElse.ask')
        )}
      </p>
    </Notice>
  )
}
