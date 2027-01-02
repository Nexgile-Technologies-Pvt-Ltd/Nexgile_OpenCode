/**
 * The same was done here before, and somebody has changed it since in the business system: a yes changes that back (docs/agents/changed-by-hand.md). Whoever is asked sees what
 * stands there now beside what will stand there, because nobody else knows that a colleague has put something right by hand.
 */
import { type Fields, insideOf, rowsOf } from '@nexgile/agent-spec/values'
import type { Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import type { Approval } from '../words.ts'
import { One } from './Values.tsx'

interface ChangedBackProps {
  area: string
  back: NonNullable<Approval['putsBack']>
  isOpen: boolean
  /** Those of the input: a field of the record has the same name there, or a name of its own. */
  fields: Fields
  times: Times
}

const LINK = 'font-medium underline underline-offset-2'

export function ChangedBack({ area, back: { at, fields: all, isTheirs, takenBack, saidNo, runId }, isOpen, fields, times }: ChangedBackProps) {
  const { t } = useTexts()
  const rowOf = (field: string, value: string | null) => {
    const way = field.split('.')
    return rowsOf({ [way.at(-1)!]: value }, way.length === 1 ? fields : insideOf(way.slice(0, -1), fields)).rows[0]!
  }
  const side = (field: string, value: string | null) => (value === null ? <span className="text-secondary">{t('runs.none')}</span> : <One row={rowOf(field, value)} times={times} />)
  const columns = [{ id: 'field', name: t('inbox.far.back.field') }, { id: 'now', name: t('inbox.far.back.now') }, { id: 'wanted', name: t('inbox.far.back.wanted') }]
  return (
    <Notice title={t('inbox.far.back')}>
      <p className="break-words">
        {takenBack ? t('inbox.far.back.undone', { at: times.moment(at), person: visible(takenBack.person ?? t('inbox.far.back.somebody')), undone: times.moment(takenBack.at) }) : t('inbox.far.back.at', { at: times.moment(at) })}
        {runId !== null && <> <Link to={areaPath(area, 'runs', runId)} className={LINK}>{t('inbox.far.back.run')}</Link></>}
      </p>
      {all.length > 0 ? (
        <div className="mt-2">
          <Table label={t('inbox.far.back.table')} columns={columns} look="short">
            {all.map(({ field, now, wanted }) => (
              <Row key={field}>
                <RowName><bdi className="font-medium">{visible(rowOf(field, now).name)}</bdi></RowName>
                <Cell of="now">{side(field, now)}</Cell>
                <Cell of="wanted">{side(field, wanted)}</Cell>
              </Row>
            ))}
          </Table>
        </div>
      ) : (
        <p>{t(isTheirs ? 'inbox.far.back.theirs' : 'inbox.far.back.list')}</p>
      )}
      {saidNo && (
        <p className="mt-2">
          {t('inbox.far.back.saidNo', { at: times.moment(saidNo.at) })} <Link to={areaPath(area, 'inbox', saidNo.approvalId)} className={LINK}>{t('inbox.far.back.saidNo.open')}</Link>
        </p>
      )}
      {isOpen && <p className="mt-2">{t('inbox.far.back.ask')}</p>}
    </Notice>
  )
}
