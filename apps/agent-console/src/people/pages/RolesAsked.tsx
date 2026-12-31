/** The roles that the packages of the area ask for, with what each one decides and how many people have it: a step whose role nobody has waits for nobody. */
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { Link } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { EVERY_KEY, EVERYBODY, searchFor } from '../asked.ts'
import { roleName } from '../words.ts'
import { useAsks } from './RoleDialogs.tsx'

/** Whoever has no account has this role, and nobody gives it to them (docs/agents/public-agents.md). */
const VISITORS = 'visitor'

export function RolesAsked({ area }: { area: AreaOfMe }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('people.roles', { params: { area: area.id } })
  const asks = useAsks()
  const asked = known.data?.roles.filter((one) => one.asks.length > 0) ?? []
  if (known.data && asked.length === 0) return null
  return (
    <section aria-labelledby="roles" className="mb-8 max-w-3xl">
      <h2 id="roles" className="mb-2 text-label-lg font-semibold">
        {t('access.roles')}
      </h2>
      <p className="mb-3 text-label text-secondary">{t('access.roles.more')}</p>
      <KnownPart known={known} isSecond>
        {asked.length > 0 && (
          <Table label={t('access.roles')} columns={[{ id: 'role', name: t('access.role'), className: 'w-[24%]' }, { id: 'asks', name: t('access.roles.asks') }, { id: 'people', name: t('access.roles.people'), className: 'w-[20%]' }]}>
            {asked.map((one) => (
              <Row key={one.role} data-role={one.role}>
                <RowName className="font-medium">{roleName(texts, one.role)}</RowName>
                <Cell of="asks">{asks(one)}</Cell>
                <Cell of="people">
                  {one.people === 0 && one.role === VISITORS ? (
                    t('access.roles.visitors')
                  ) : one.people === 0 ? (
                    <span className="font-medium text-destructive">{t('access.roles.nobody')}</span>
                  ) : (
                    <Link to={areaPath(area.id, 'access') + searchFor({ ...EVERYBODY, role: one.role }, EVERY_KEY)} className="text-link underline underline-offset-2 hover:no-underline">
                      {t('access.roles.people.count', { count: one.people })}
                    </Link>
                  )}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </KnownPart>
    </section>
  )
}
