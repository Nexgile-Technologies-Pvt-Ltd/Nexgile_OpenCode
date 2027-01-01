/** The last calls to the memory of the area, the newest first: who has done what in which case, why, and which entries it was about. */
import { LongText } from '../../inbox/pages/Values.tsx'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { type Call, callerText, doneText, reasonText } from '../calls.ts'
import { aboutText } from '../words.ts'

/** So many entries of a call stand there. The others come with one press. */
const FIRST = 3

export function CallList({ area, calls, timeZone }: { area: string; calls: readonly Call[]; timeZone: string }) {
  const { t } = useTexts()
  return (
    <Table
      label={t('memoryCalls.list')}
      columns={[
        { id: 'at', name: t('memoryCalls.at'), className: 'w-[17%]' },
        { id: 'did', name: t('memoryCalls.what'), className: 'w-[22%]' },
        { id: 'who', name: t('memoryCalls.who'), className: 'w-[21%]' },
        { id: 'entries', name: t('memoryCalls.entries') },
      ]}
    >
      {calls.map((one) => (
        <OneCall key={one.id} area={area} call={one} timeZone={timeZone} />
      ))}
    </Table>
  )
}

function OneCall({ area, call, timeZone }: { area: string; call: Call; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const reason = reasonText(texts, call)
  const isOfOther = call.by !== 'agent' && call.agent !== ''
  return (
    <Row>
      <RowName>
        <time dateTime={call.at}>{momentIn(language, Date.parse(call.at), timeZone)}</time>
      </RowName>
      <Cell of="did">
        <p>{doneText(texts, call)}</p>
        {reason && <p className="text-secondary">{reason}</p>}
      </Cell>
      <Cell of="who">
        <p className="wrap-anywhere">
          <bdi>{callerText(texts, call)}</bdi>
        </p>
        {isOfOther && <p className="wrap-anywhere text-secondary">{t('memoryCalls.of', { agent: `${call.package}/${call.agent}` })}</p>}
        {call.run !== null && (
          <Link to={areaPath(area, 'runs', call.run)} className="wrap-anywhere underline underline-offset-2">
            <bdi>{t('memoryCalls.run', { key: visible(call.case ?? call.run) })}</bdi>
          </Link>
        )}
      </Cell>
      <Cell of="entries">{call.entries.length > 0 && <EntriesOf area={area} call={call} />}</Cell>
    </Row>
  )
}

/** The memories of these entries, each once: an agent also reads what programs have written about the same customer. */
const memoriesOf = (entries: Call['entries']) => [...new Map(entries.flatMap(({ memory, about, agent }) => (memory === null ? [] : [[memory, { id: memory, about, isOfPrograms: agent === '' }] as const]))).values()]

function EntriesOf({ area, call: { entries, count } }: { area: string; call: Call }) {
  const texts = useTexts()
  const { t } = texts
  const lines = (some: Call['entries'], from: number) => (
    <ul className="space-y-1">
      {some.map((entry, index) => (
        <li key={from + index}>
          <EntryLine entry={entry} />
        </li>
      ))}
    </ul>
  )
  const rest = entries.slice(FIRST)
  return (
    <>
      {lines(entries.slice(0, FIRST), 0)}
      {rest.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer underline-offset-2 hover:underline">{t('memoryCalls.entries.rest', { count: rest.length })}</summary>
          <div className="mt-1">{lines(rest, FIRST)}</div>
        </details>
      )}
      {memoriesOf(entries).map(({ id, about, isOfPrograms }) => (
        <p key={id} className="mt-1">
          <Link to={areaPath(area, 'memory', id)} className="text-secondary underline underline-offset-2">
            <bdi>{isOfPrograms ? t('memoryCalls.fromPrograms', { about: aboutText(texts, about, true) }) : aboutText(texts, about)}</bdi>
          </Link>
        </p>
      ))}
      {count > entries.length && <p className="mt-1 text-secondary">{t('memoryCalls.entries.more', { count: count - entries.length })}</p>}
    </>
  )
}

function EntryLine({ entry: { is, text } }: { entry: Call['entries'][number] }) {
  const { t } = useTexts()
  if (is !== 'there' || text === null) return <span className="text-secondary">{t(is === 'not_yours' ? 'memoryCalls.entry.not_yours' : 'memoryCalls.entry.gone')}</span>
  return <LongText text={text} label={t('memory.text')} />
}
