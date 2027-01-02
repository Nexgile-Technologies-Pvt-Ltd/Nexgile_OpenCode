/**
 * The same was done here before, and somebody has changed it since in the business system: a yes changes that back (docs/agents/changed-by-hand.md). Whoever is asked sees what
 * stands there now beside what will stand there, because nobody else knows that a colleague has put something right by hand.
 */
import { type Fields, insideOf, rowsOf } from '@nexgile/agent-spec/values'
import { useId } from 'react'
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

type Turn = NonNullable<NonNullable<Approval['putsBack']>['inTurns']>['by'][number]

const LINK = 'font-medium underline underline-offset-2'

export function ChangedBack({ area, back: { at, fields: all, isTheirs, takenBack, saidNo, runId, inTurns }, isOpen, fields, times }: ChangedBackProps) {
  const { t } = useTexts()
  const listId = useId()
  const rowOf = (field: string, value: string | null) => {
    const way = field.split('.')
    return rowsOf({ [way.at(-1)!]: value }, way.length === 1 ? fields : insideOf(way.slice(0, -1), fields)).rows[0]!
  }
  const side = (field: string, value: string | null) => (value === null ? <span className="text-secondary">{t('runs.none')}</span> : <One row={rowOf(field, value)} times={times} />)
  const columns = [{ id: 'field', name: t('inbox.far.back.field') }, { id: 'now', name: t('inbox.far.back.now') }, { id: 'wanted', name: t('inbox.far.back.wanted') }]
  const nameOf = ({ kind, title, within, isTalk }: Turn) => {
    if (kind === 'workflow') return t('inbox.far.turns.workflow', { title: visible(title) })
    if (isTalk) return t('inbox.far.turns.talk', { title: visible(title) })
    return within === null ? t('inbox.far.turns.agent', { title: visible(title) }) : t('inbox.far.turns.within', { title: visible(title), within: visible(within) })
  }
  const other = inTurns?.by.find(({ isSame }) => !isSame)
  return (
    <Notice title={t(other ? 'inbox.far.turns' : 'inbox.far.back')}>
      <p className="break-words">
        {inTurns && other ? t(inTurns.times > 1 ? 'inbox.far.turns.often' : 'inbox.far.turns.once', { who: nameOf(other), at: times.moment(other.at), count: inTurns.times }) : takenBack ? t('inbox.far.back.undone', { at: times.moment(at), person: visible(takenBack.person ?? t('inbox.far.back.somebody')), undone: times.moment(takenBack.at) }) : t('inbox.far.back.at', { at: times.moment(at) })}
        {runId !== null && !other && <> <Link to={areaPath(area, 'runs', runId)} className={LINK}>{t('inbox.far.back.run')}</Link></>}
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
      {inTurns && other && (
        <div className="mt-2">
          <p id={listId} className="font-medium">{t('inbox.far.turns.list')}</p>
          <ol aria-labelledby={listId} className="mt-1 flex flex-col gap-1">
            {inTurns.by.map((turn) => (
              <li key={`${turn.at} ${turn.runId}`} className="break-words">
                {turn.runId === null ? times.moment(turn.at) : <Link to={areaPath(area, 'runs', turn.runId)} className={LINK}>{times.moment(turn.at)}</Link>}
                {': '}<bdi>{nameOf(turn)}</bdi> <span className="text-secondary">(<bdi>{visible(turn.package)}</bdi>)</span>, {t(turn.isSame ? 'inbox.far.turns.same' : 'inbox.far.turns.other')}{turn.isAgreed && `, ${t('inbox.far.turns.agreed')}`}
              </li>
            ))}
          </ol>
        </div>
      )}
      {saidNo && (
        <p className="mt-2">
          {t('inbox.far.back.saidNo', { at: times.moment(saidNo.at) })} <Link to={areaPath(area, 'inbox', saidNo.approvalId)} className={LINK}>{t('inbox.far.back.saidNo.open')}</Link>
        </p>
      )}
      {isOpen && <p className="mt-2">{t(other ? 'inbox.far.turns.ask' : 'inbox.far.back.ask')}</p>}
    </Notice>
  )
}
