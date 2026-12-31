/** The entries that say what somebody asks, in the same words or in others, the best one first (docs/agents/memory.md). */
import type { Answer } from '../../api/client.ts'
import { LongText } from '../../inbox/pages/Values.tsx'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn } from '../../ui/time.ts'
import { aboutText, fromProgram, kindText } from '../words.ts'
import { MemoryLines } from './MemoryLines.tsx'

type Found = Answer<'memory.find'>

export function FoundEntries({ area, search, found }: { area: string; search: string; found: Found }) {
  const { t } = useTexts()
  const { entries, about, moreAbout, more, without } = found
  return (
    <div className="space-y-4">
      {/* a number is looked for by its letters alone, and nobody has to hear that */}
      {without !== null && without !== 'only_codes' && <Notice>{t(`memories.found.without.${without}`)}</Notice>}
      {about.length > 0 && <Subjects area={area} search={search} about={about} more={moreAbout} timeZone={found.timeZone} />}
      {entries.length > 0 ? (
        <Table
          label={t('memories.found.table')}
          columns={[{ id: 'entry', name: t('memories.found.entry') }, { id: 'kind', name: t('memories.list.kind'), className: 'w-[13%]' }, { id: 'about', name: t('memories.found.about'), className: 'w-[16%]' }, { id: 'how', name: t('memories.found.how'), className: 'w-[17%]' }, { id: 'from', name: t('memories.found.from'), className: 'w-[18%]' }]}
        >
          {entries.map((one) => (
            <OneFound key={`${one.memory} ${one.number}`} area={area} entry={one} timeZone={found.timeZone} />
          ))}
        </Table>
      ) : (
        about.length > 0 && <Notice>{t('memories.found.none')}</Notice>
      )}
      {more && <p className="text-label text-secondary">{t('memories.found.more')}</p>}
      {entries.length + about.length > 0 && <AreaClock timeZone={found.timeZone} />}
    </div>
  )
}

function OneFound({ area, entry, timeZone }: { area: string; entry: Found['entries'][number]; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { found, likeness, by, run, program } = entry
  const at = dateIn(language, Date.parse(entry.at), timeZone)
  const from = by !== null ? t('memories.found.byPerson', { who: by.name ?? by.id, at }) : entry.case !== null ? t('memories.found.fromCase', { key: visible(entry.case), at }) : at
  return (
    <Row>
      <RowName>
        <LongText text={entry.text} label={t('memory.text')} />
        {entry.isHeld && (
          <p className="mt-1">
            <Pill tone="info">{t('memories.held')}</Pill>
          </p>
        )}
      </RowName>
      <Cell of="kind">{entry.kind === null ? null : <Pill tone="good">{kindText(texts, entry.kind)}</Pill>}</Cell>
      <Cell of="about">
        <Link to={areaPath(area, 'memory', entry.memory)} className="underline underline-offset-2">
          <bdi>{aboutText(texts, entry.about, entry.agent === '')}</bdi>
        </Link>
      </Cell>
      <Cell of="how">
        <Pill tone={found === 'words' ? 'info' : 'good'}>{t(`memories.found.by.${found}`, { likeness: (likeness ?? 0).toLocaleString(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })}</Pill>
      </Cell>
      <Cell of="from">
        {program !== null && by === null ? (
          <Pill tone="info">{fromProgram(texts, program, timeZone)}</Pill>
        ) : run === null ? (
          <bdi>{from}</bdi>
        ) : (
          <Link to={areaPath(area, 'runs', run)} className="underline underline-offset-2">
            <bdi>{from}</bdi>
          </Link>
        )}
      </Cell>
    </Row>
  )
}

/** Whoever writes the number of a customer looks for what is remembered about that customer. */
function Subjects({ area, search, about, more, timeZone }: { area: string; search: string; about: Found['about']; more: boolean; timeZone: string }) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="subjects">
      <h2 id="subjects" className="mb-2 font-medium break-words">
        {t('memories.found.subjects', { search: visible(search) })}
      </h2>
      <MemoryLines area={area} memories={about} timeZone={timeZone} />
      {more && <p className="mt-2 text-label text-secondary">{t('memories.found.subjects.more', { count: about.length })}</p>}
    </section>
  )
}
