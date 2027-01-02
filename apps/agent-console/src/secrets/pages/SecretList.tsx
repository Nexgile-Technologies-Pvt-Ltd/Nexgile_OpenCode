/** The table of the secrets: what each is for, where it lies, who uses it, since when its value holds, until when it should be renewed, and when something signed in with it last. */
import { useMemo } from 'react'
import { useNow, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, type Column, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn, dayIn } from '../../ui/time.ts'
import { countWords, liesWhere, type SecretToSee, titleOf, untilWords, usedWords } from '../words.ts'

interface SecretListProps {
  secrets: readonly SecretToSee[]
  /** The one that is open. */
  open: string | null
  timeZone: string
  /** One of them stands below, so the list takes a part of the window and is scrolled in it. */
  isShort: boolean
  pathOf(name: string): string
}

export function SecretList({ secrets, open, timeZone, isShort, pathOf }: SecretListProps) {
  const texts = useTexts()
  const { t, language } = texts
  const now = useNow(60_000)
  // whoever builds packages sees the names and not the places
  const hasPlaces = secrets.some(({ place }) => place !== null)
  const columns = useMemo(
    (): Column[] => [
      { id: 'name', name: t('secrets.list.name'), className: 'w-[24%]' },
      ...(hasPlaces ? [{ id: 'place', name: t('secrets.place'), className: 'w-[17%]' }] : []),
      { id: 'uses', name: t('secrets.uses'), className: 'w-[21%]' },
      { id: 'changed', name: t('secrets.changed') },
      { id: 'until', name: t('secrets.until') },
      { id: 'used', name: t('secrets.used') },
    ],
    [t, hasPlaces],
  )
  return (
    <div className={isShort ? 'max-h-96 overflow-y-auto overscroll-contain rounded-b-lg' : ''}>
      <Table label={t('secrets.title')} look="many" columns={columns} isInCard>
        {secrets.map((one) => {
          const until = untilWords(texts, one.daysLeft)
          return (
            <Row key={one.name} isOpen={one.name === open}>
              <RowName>
                <Link to={pathOf(one.name)} aria-current={one.name === open || undefined} className="font-semibold underline-offset-2 hover:underline">
                  {titleOf(one)}
                </Link>
                {one.about !== null && <span className="block text-secondary">{visible(one.about)}</span>}
              </RowName>
              {hasPlaces && (
                <Cell of="place">
                  {one.place && liesWhere(t, { place: one.place, purposes: one.purposes })} {one.from === 'file' && <Pill>{t('secrets.fixed')}</Pill>}
                </Cell>
              )}
              <Cell of="uses">{one.purposes !== null ? t(one.purposes.includes('files') ? 'secrets.uses.files' : 'secrets.uses.steps') : one.uses.length === 0 ? <Pill>{t('secrets.uses.nobody')}</Pill> : countWords(t, one.uses)}</Cell>
              {/* one that came to its place without the Runtime: nobody here knows when */}
              <Cell of="changed">{one.value ? dateIn(language, Date.parse(one.value.at), timeZone) : '–'}</Cell>
              <Cell of="until">
                {one.renewBy === null ? t('secrets.until.none') : until ? <Pill tone={until.tone}>{until.words}</Pill> : dayIn(language, one.renewBy)}
                {!one.hasValue && (
                  <span className="mt-1 block">
                    <Pill tone="bad">{t('secrets.value.missing')}</Pill>
                  </span>
                )}
                {one.next && (
                  <span className="mt-1 block">
                    <Pill tone="info">{t('secrets.next.waits')}</Pill>
                  </span>
                )}
              </Cell>
              <Cell of="used">{usedWords(texts, one.usedAt, now, timeZone)}</Cell>
            </Row>
          )
        })}
      </Table>
    </div>
  )
}
