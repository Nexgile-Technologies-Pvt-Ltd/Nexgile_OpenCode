/** The addresses of an area to which other systems send events: how each one signs, what came to it in the last day, and which one needs a secret. */
import type { Answer } from '../../api/client.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { None } from '../../schedules/pages/ScheduleList.tsx'
import { dayTime } from '../../schedules/clock.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type Asked, pathTo } from '../asked.ts'
import type { Address } from '../form.ts'
import { formKey, isBad, nameOf, ofWorkflow, whyWords } from '../words.ts'

export type Addresses = Answer<'event_addresses.list'>

export function AddressList({ data, area, asked }: { data: Addresses; area: string; asked: Asked }) {
  const { t } = useTexts()
  return (
    <Table
      label={t('addresses.title')}
      look="many"
      columns={[
        { id: 'address', name: t('addresses.column.address'), className: 'w-[27%]' },
        { id: 'sign', name: t('addresses.form.sign'), className: 'w-[21%]' },
        { id: 'came', name: t('addresses.column.came') },
        { id: 'last', name: t('addresses.column.last') },
        { id: 'state', name: t('schedules.column.state'), className: 'w-[11.5rem]' },
      ]}
    >
      {data.addresses.map((one) => (
        <OneAddress key={one.id} address={one} area={area} asked={asked} />
      ))}
    </Table>
  )
}

function OneAddress({ address, area, asked }: { address: Address; area: string; asked: Asked }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  const { id, form, state, lacks, came, failed, last } = address
  const isOpen = asked.open.kind === 'address' && asked.open.address === id
  const why = last && whyWords(texts, { ...last, place: null, field: null })
  return (
    <Row data-address={id}>
      <RowName>
        <Link to={pathTo(area, { ...asked, open: { kind: 'address', address: id, event: '' } })} aria-current={isOpen ? 'true' : undefined} className={`underline underline-offset-2 hover:no-underline ${isOpen ? 'font-semibold' : 'font-medium'}`}>
          {nameOf(address)}
        </Link>
        <span className="block text-secondary">{ofWorkflow(address)}</span>
      </RowName>
      <Cell of="sign">{t(formKey(form))}</Cell>
      <Cell of="came">
        {came === 0 ? <None text={t('addresses.came.none')} /> : t('addresses.came', { count: came })}
        {failed > 0 && <span className="block font-medium text-destructive">{t('addresses.came.failed', { count: failed })}</span>}
      </Cell>
      <Cell of="last">
        {last === null ? (
          <span className="text-secondary">{t('addresses.last.never')}</span>
        ) : (
          <>
            <Dot tone={isBad(last) ? 'bad' : 'good'} className="me-1.5" />
            <time dateTime={last.at}>{dayTime(texts, last.at, now, Intl.DateTimeFormat().resolvedOptions().timeZone)}</time>
            {why && `: ${why}`}
          </>
        )}
      </Cell>
      <Cell of="state">
        {state === 'on' && lacks === null ? <Pill tone="good">{t('addresses.state.on')}</Pill> : <Pill tone="bad">{t(state === 'on' ? 'addresses.state.lacks' : `addresses.state.${state}`)}</Pill>}
        {state === 'on' && lacks !== null && <span className="mt-1 block wrap-anywhere text-secondary">{t('starts.wrong.missing', { value: visible(lacks) })}</span>}
      </Cell>
    </Row>
  )
}
