/** The named policies of an area, which a program names in its request. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { LookFor } from '@nexgile/ui/look-for'
import { useId, useState } from 'react'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { guardPath, linesOf, type Policy, titleOf, toolLinesOf } from '../words.ts'

/** From so many on somebody looks for one by its name. */
const LONG = 10

export function Policies({ area, policies, waiting, mayMake }: { area: AreaOfMe; policies: readonly Policy[]; waiting: number; mayMake: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [search, setSearch] = useState('')
  const words = lookedFor(search.trim())
  const found = policies.filter((one) => words === '' || lookedFor(`${one.name} ${titleOf(one)}`).includes(words))
  useHeard(() => (words === '' ? '' : t('guard.policies.found', { count: found.length })), { when: words })
  /** Without the settings of the area nobody can make one, whatever their role. */
  const isOff = !isHere({ feature: 'settings' }, area)
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('guard.policies')}
        </h2>
        {mayMake && <LinkButton to={guardPath(area.id, 'new')} look={policies.length === 0 ? 'main' : 'usual'}>{t('guard.new')}</LinkButton>}
      </div>
      <p className="text-label text-secondary">{t('guard.policies.what')}</p>
      {waiting > 0 && (
        <p className="text-label">
          <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
            {t('guard.policies.waits', { count: waiting })}
          </Link>
        </p>
      )}
      {isOff && <Notice>{t('guard.policies.off')}</Notice>}
      {policies.length === 0 && !isOff && (
        <Notice title={t('guard.policies.none')}>
          <p>{t(mayMake ? 'guard.policies.none.you' : 'guard.policies.none.other')}</p>
        </Notice>
      )}
      {policies.length > LONG && (
        <label className="block max-w-xs text-label">
          <span className="mb-1 block text-secondary">{t('guard.policies.search')}</span>
          <LookFor value={search} onLook={setSearch} className={FIELD} />
        </label>
      )}
      {policies.length > 0 &&
        (found.length === 0 ? (
          <p className="text-label">{t('guard.policies.found', { count: 0 })}</p>
        ) : (
          <Table isInCard look="few" label={t('guard.policies')} columns={(['policy', 'version', 'texts', 'tools'] as const).map((one) => ({ id: one, name: t(`guard.column.${one}`) }))}>
            {found.map((one) => (
              <Row key={one.name} data-policy={one.name}>
                <RowName>
                  <Link to={guardPath(area.id, 'policies', one.name)} className="font-medium text-link underline underline-offset-2 hover:no-underline">
                    {titleOf(one)}
                  </Link>
                  {one.title !== null && <code className="block font-mono text-mono-ui text-secondary">{one.name}</code>}
                </RowName>
                <Cell of="version">{one.version}</Cell>
                <Cell of="texts">{one.policy === null ? t('guard.policy.unknown') : linesOf(texts, one.policy).length}</Cell>
                <Cell of="tools">{one.policy === null ? null : toolLinesOf(texts, one.policy).length}</Cell>
              </Row>
            ))}
          </Table>
        ))}
      {policies.length > 0 && maySee({ needs: 'access_keys.create' }, area.roles) && (
        <p className="text-label text-secondary">
          {t('guard.policies.key')}{' '}
          <Link to={areaPath(area.id, 'access')} className="underline underline-offset-2">
            {t('access.title')}
          </Link>
        </p>
      )}
    </section>
  )
}
