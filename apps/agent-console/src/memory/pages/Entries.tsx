/** What agents and programs have written in this area, the entry that was written last first: what it says, its kind, whom it is about, how much it counts today, and where it comes from. */
import type { Answer } from '../../api/client.ts'
import { LongText } from '../../inbox/pages/Values.tsx'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn } from '../../ui/time.ts'
import { aboutText, fromProgram, kindText } from '../words.ts'
import { WeightCell } from './Weight.tsx'

type Entry = Answer<'memory.entries'>['entries'][number]

export function Entries({ area, entries, timeZone }: { area: string; entries: readonly Entry[]; timeZone: string }) {
  const { t } = useTexts()
  return (
    <Table
      label={t('memories.list')}
      // five columns, and three of them hold whole sentences
      look="many"
      columns={[
        { id: 'entry', name: t('memories.list.entry') },
        { id: 'kind', name: t('memories.list.kind'), className: 'w-[13%]' },
        { id: 'about', name: t('memories.list.about'), className: 'w-[17%]' },
        { id: 'weight', name: t('memories.weight.today'), className: 'w-[18%]' },
        { id: 'from', name: t('memories.list.from'), className: 'w-[19%]' },
      ]}
    >
      {entries.map((entry) => (
        <OneEntry key={`${entry.memory} ${entry.number}`} area={area} entry={entry} timeZone={timeZone} />
      ))}
    </Table>
  )
}

function OneEntry({ area, entry, timeZone }: { area: string; entry: Entry; timeZone: string }) {
  const texts = useTexts()
  return (
    <Row>
      <RowName>
        <LongText text={entry.text} label={texts.t('memory.text')} />
        {entry.isHeld && (
          <p className="mt-1">
            <Pill tone="info">{texts.t('memories.held')}</Pill>
          </p>
        )}
      </RowName>
      <Cell of="kind">{entry.kind === null ? null : <Pill tone="good">{kindText(texts, entry.kind)}</Pill>}</Cell>
      <Cell of="about">
        <Link to={areaPath(area, 'memory', entry.memory)} className="underline underline-offset-2">
          <bdi>{aboutText(texts, entry.about, entry.agent === '')}</bdi>
        </Link>
      </Cell>
      <Cell of="weight">{entry.weight === null ? null : <WeightCell weight={entry.weight} />}</Cell>
      <Cell of="from">
        <From area={area} entry={entry} timeZone={timeZone} />
      </Cell>
    </Row>
  )
}

/** Who has written what stands there now: a person who put it right, a program with its system, or an agent, whose run is one press away. */
export function From({ area, entry: { by, program, agent, run, at }, timeZone }: { area: string; entry: Pick<Entry, 'by' | 'program' | 'agent' | 'run' | 'at'>; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const day = dateIn(language, Date.parse(at), timeZone)
  if (by !== null) return <bdi>{t('memories.found.byPerson', { who: visible(by.name ?? by.id), at: day })}</bdi>
  if (program !== null) return <Pill tone="info">{fromProgram(texts, program, timeZone)}</Pill>
  const text = <bdi>{t('memories.list.byAgent', { agent, at: day })}</bdi>
  return run === null ? (
    text
  ) : (
    <Link to={areaPath(area, 'runs', run)} className="underline underline-offset-2">
      {text}
    </Link>
  )
}
