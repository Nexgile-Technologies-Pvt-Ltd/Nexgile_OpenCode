/** What a change makes of the rights or of the version of something: tables of before and after, on the page of the approval and in a conversation. */
import { useMemo, useState } from 'react'
import type { May, StandsFor } from '@nexgile/agent-spec/shown-before'
import { inWords } from '../../i18n/in-words.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, type Column, Row, RowName, Table } from '../../ui/Table.tsx'
import type { Approval } from '../words.ts'

type Comes = NonNullable<Approval['shows']>
export interface WhatChangesProps extends Pick<Comes, 'rights' | 'versions'> {
  times: Times
}

/** So many names at first, when a right changes for fewer. */
const FIRST_NAMES = 10
const MAY = { read: 'inbox.comes.rights.may.read', change: 'inbox.comes.rights.may.change', own: 'inbox.comes.rights.may.own' } as const satisfies Record<May, TextKey>
/** One that is not simply a person, such as everybody who may open a space. */
const STANDS_FOR = { everybody: 'inbox.comes.rights.for.everybody', us: 'inbox.comes.rights.for.us', group: 'inbox.comes.rights.for.group' } as const satisfies Record<StandsFor, TextKey>

export function WhatChanges({ rights, versions, times }: WhatChangesProps) {
  return (
    <div className="space-y-3">
      {versions && <Versions all={versions} times={times} />}
      {rights && <Rights rights={rights} />}
    </div>
  )
}

/** The version that people see now, and the one that they will see. */
function Versions({ all, times }: { all: NonNullable<Comes['versions']>; times: Times }) {
  const { t } = useTexts()
  const columns = useMemo((): Column[] => (['version', 'by', 'at', 'comment'] as const).map((id) => ({ id, name: t(`inbox.comes.versions.${id}`) })), [t])
  return (
    <Table label={t('inbox.comes.versions.title')} columns={columns}>
      {all.map(({ version, by, at, comment, isNow }) => (
        <Row key={version}>
          <RowName className={isNow ? 'font-semibold' : ''}><bdi>{isNow ? t('inbox.comes.versions.now', { version: visible(version) }) : visible(version)}</bdi></RowName>
          <Cell of="by">{by !== null && <bdi>{visible(by)}</bdi>}</Cell>
          <Cell of="at">{at !== null && (Number.isNaN(Date.parse(at)) ? <bdi>{visible(at)}</bdi> : <time dateTime={at}>{times.moment(at)}</time>)}</Cell>
          <Cell of="comment">{comment !== null && <bdi>{visible(comment)}</bdi>}</Cell>
        </Row>
      ))}
    </Table>
  )
}

/** Who may open it before and after, those with a difference first. The words say it, and the colour only helps. */
function Rights({ rights: { rows, more, moreChanges } }: { rights: NonNullable<Comes['rights']> }) {
  const { t } = useTexts()
  const [isAll, setAll] = useState(false)
  const columns = useMemo((): Column[] => (['who', 'before', 'after'] as const).map((id) => ({ id, name: t(`inbox.comes.rights.${id}`) })), [t])
  // everybody for whom something changes stands there at once
  const changes = rows.filter(({ before, after }) => before !== after).length
  const first = Math.max(changes, FIRST_NAMES)
  const shown = isAll || rows.length <= first + 2 ? rows : rows.slice(0, first)
  const words = (may: string | null) => (may === null ? t('inbox.comes.rights.nothing') : Object.hasOwn(MAY, may) ? t(MAY[may as May]) : visible(may))
  return (
    <div className="space-y-2">
      <Table label={t('inbox.comes.rights.title')} columns={columns} look="short">
        {shown.map(({ who, about, standsFor, before, after }, index) => (
          <Row key={index}>
            <RowName>
              <bdi className="font-medium">{standsFor === undefined ? visible(who) : inWords(t, STANDS_FOR, standsFor, { who: visible(who) })}</bdi>
              {about !== null && <bdi className="block text-secondary">{visible(about)}</bdi>}
            </RowName>
            <Cell of="before"><bdi>{words(before)}</bdi></Cell>
            <Cell of="after">{before === after ? <bdi>{words(after)}</bdi> : <Pill tone={after === null ? 'bad' : 'info'}>{words(after)}</Pill>}</Cell>
          </Row>
        ))}
      </Table>
      {shown.length < rows.length && <Button onClick={() => setAll(true)}>{t('inbox.comes.all', { count: rows.length })}</Button>}
      {more > 0 && <p className="text-label text-secondary">{t('inbox.comes.rights.more', { count: more, changes: moreChanges })}</p>}
    </div>
  )
}
