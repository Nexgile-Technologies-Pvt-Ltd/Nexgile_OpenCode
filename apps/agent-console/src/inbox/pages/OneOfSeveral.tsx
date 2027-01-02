/**
 * The request names a record that stood beside others that fit just as well, such as three customers with one name. Whoever is asked sees them side by side, with
 * what tells them apart. Where nobody has said a name, such as for one of the orders of a customer, it is one sentence, and the others open below it.
 */
import { type Row as ValueRow, rowsOf } from '@nexgile/agent-spec/values'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import type { Approval } from '../words.ts'
import { One } from './Values.tsx'

type OneOf = Approval['oneOf'][number]

export function OneOfSeveral({ one, times }: { one: OneOf; times: Times }) {
  const { by, name, took, others, more, tells, said, isTheirs, isCut } = one
  const { t } = useTexts()
  if (isCut)
    return (
      <Notice title={t('inbox.far.several.first', { name: visible(name ?? '') })}>
        <p className="break-words">{t('inbox.far.several.first.more', { took: visible(took.key) })}</p>
        {isTheirs ? <p>{t('inbox.far.several.theirs')}</p> : <SideBySide one={one} times={times} />}
      </Notice>
    )
  const count = others.length + more + 1
  const other = others[0] ? visible(others[0].key) : t('inbox.far.several.another')
  const why = tells === 'nothing' ? (by === 'list' ? null : t('inbox.far.several.nothing')) : t(said === null ? 'inbox.far.several.hidden' : `inbox.far.several.${tells}`, { said: visible(said ?? ''), other })
  return (
    <Notice title={by === 'list' ? t('inbox.far.several.list', { count }) : t('inbox.far.several', { count, name: visible(name ?? '') })}>
      <p className="break-words">
        {t(by === 'list' ? 'inbox.far.several.took.list' : 'inbox.far.several.took', { took: visible(took.key) })} {why}
      </p>
      {isTheirs && <p>{t('inbox.far.several.theirs')}</p>}
      {others.length > 0 &&
        (by === 'name' ? (
          <SideBySide one={one} times={times} />
        ) : (
          <details>
            <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('inbox.far.several.compare')}</summary>
            <SideBySide one={one} times={times} />
          </details>
        ))}
    </Notice>
  )
}

function SideBySide({ one: { took, others, more, fields }, times }: { one: OneOf; times: Times }) {
  const { t } = useTexts()
  const all = [took, ...others].map((record) => ({ ...record, rows: new Map(rowsOf(record.values, fields).rows.map((row): [string, ValueRow] => [row.name, row])) }))
  const names = [...new Set(all.flatMap(({ rows }) => [...rows.keys()]))]
  const columns = [{ id: 'key', name: t('inbox.far.several.which') }, ...names.map((name, index) => ({ id: `field-${index}`, name: <bdi>{visible(name)}</bdi> }))]
  return (
    <>
      <div className="mt-2">
        <Table label={t('inbox.far.several.table')} columns={columns} look={columns.length > 5 ? 'many' : columns.length > 3 ? 'few' : 'short'}>
          {all.map(({ key, name, rows }, index) => (
            <Row key={key} isOpen={index === 0}>
              <RowName>
                <bdi className="font-medium">{visible(key)}</bdi>
                {name !== null && name !== key && <span className="block"><bdi>{visible(name)}</bdi></span>}
                {index === 0 && <span className="block text-secondary">{t('inbox.far.several.this')}</span>}
              </RowName>
              {names.map((field, at) => {
                const row = rows.get(field)
                return <Cell key={field} of={`field-${at}`}>{row ? <One row={row} times={times} /> : <span className="text-secondary">{t('runs.none')}</span>}</Cell>
              })}
            </Row>
          ))}
        </Table>
      </div>
      {more > 0 && <p className="mt-2">{t('inbox.far.several.more', { count: more })}</p>}
    </>
  )
}
