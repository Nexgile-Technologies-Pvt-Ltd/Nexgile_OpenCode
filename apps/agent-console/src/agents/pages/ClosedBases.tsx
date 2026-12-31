/** People may write to an agent, or start its work, and may not search in a knowledge base in which it searches with their rights: it answers them without its documents (#2087). */
import { letInPath } from '../../knowledge/address.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'

/** `isPartly`: they find something in the other bases that are searched as one with it. */
export function ClosedBases({ area, bases, isPartly = false }: { area: AreaOfMe; bases: ReadonlyArray<{ base: string; roles: readonly string[] }>; isPartly?: boolean }) {
  const { t, language } = useTexts()
  return (
    <ul className="ms-4 list-disc break-words">
      {bases.map(({ base, roles }) => (
        <li key={base}>
          {t(isPartly ? 'agents.forThem.partly' : 'agents.forThem.one', { base: visible(base), roles: new Intl.ListFormat(language).format(roles.map(visible)) })}{' '}
          {area.roles.includes('administrator') ? (
            <Link to={letInPath(area.id, base, roles)} className="font-medium underline underline-offset-2">
              {t('agents.forThem.go', { base: visible(base) })}
            </Link>
          ) : (
            t('agents.forThem.ask')
          )}
        </li>
      ))}
    </ul>
  )
}
