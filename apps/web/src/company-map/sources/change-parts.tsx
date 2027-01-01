/** What the card of a source that changed (`ChangesCard.tsx`) and the one of a document (`PaperChangesCard.tsx`) have in common: the table, what a change hits, and what came of a press. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CompanyMapSourceChange } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { LINK } from '../../cloud/looks'
import { formatDateTime } from '../../format'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { entryPath } from '../paths'
import { countsOf, meansNow } from './changes'

/** So many entries stand there by their names. Of more, the first one does, and the others are counted. */
const NAMED = 2
export const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'
/** A way to another page that stands where the other lines have a button. */
export const GO = `${SECONDARY_BUTTON_CLASS} ${SMALL}`
export const CELL = 'px-3 py-3 align-top @max-[44rem]:block @max-[44rem]:px-0 @max-[44rem]:py-1'
const HEAD = 'px-3 py-2 text-start text-label-sm font-medium text-secondary'

export function ChangesHead() {
  const { t } = useTranslation()
  return (
    <thead className="@max-[44rem]:sr-only">
      <tr>
        <th scope="col" className={`${HEAD} w-[42%]`}>{t('companyMap.changes.head.what')}</th>
        <th scope="col" className={HEAD}>{t('companyMap.changes.head.hits')}</th>
        <th scope="col" className={`${HEAD} w-[26%]`}><span className="sr-only">{t('companyMap.changes.head.do')}</span></th>
      </tr>
    </thead>
  )
}

type Change = Pick<CompanyMapSourceChange, 'hits' | 'state' | 'until'>
/** The entry itself, or the list of them. */
export const wayToHits = (slug: string, { hits }: Pick<Change, 'hits'>, list: string): string => (hits.total === 1 && hits.entries[0] ? entryPath(slug, hits.entries[0]) : list)

/** "Revenue, 2 numbers", and what it means for them until somebody answers. */
export function HitsCell({ change, children }: { change: Change; children?: ReactNode }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const { hits, state } = change
  const named = hits.entries.slice(0, hits.total + hits.others <= NAMED ? NAMED : 1)
  const counts = countsOf(change, named.length, t)
  const { key: means, until } = meansNow(change)
  return (
    <td className={CELL} data-hits={hits.total}>
      <span className="wrap-anywhere">
        {named.map((entry, n) => <Comma key={`${entry.kind}/${entry.id}`} isFirst={n === 0}><ShellLink href={entryPath(slug, entry)} className={`${LINK} !text-label`}><bdi>{written(entry.title)}</bdi></ShellLink></Comma>)}
        {counts.length > 0 && <Comma isFirst={named.length === 0}>{counts.join(', ')}</Comma>}
      </span>
      <span className="block text-label-sm text-secondary" data-means={state}>{t(means, { count: hits.total + hits.others, ...(until !== null && { until: formatDateTime(until) }) })}</span>
      {children}
    </td>
  )
}
const Comma = ({ isFirst, children }: { isFirst: boolean; children: ReactNode }): ReactNode => <>{!isFirst && ', '}{children}</>

interface Done { words: string | null; said: React.RefObject<HTMLParagraphElement>; say(words: string): void }
/** What came of the last press. The button that somebody pressed is gone with its line, so the keyboard goes on from the words. */
export function useDone(): Done {
  // an object, because two presses in a row can have the same words
  const [done, setDone] = useState<{ words: string } | null>(null)
  const said = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (done !== null) said.current?.focus() }, [done])
  return { words: done?.words ?? null, said, say: (words) => setDone({ words }) }
}
export const DoneNote = ({ done: { words, said } }: { done: Done }): ReactNode => words !== null && <p ref={said} tabIndex={-1} role="status" className="rounded-md bg-success-tint px-3 py-2 text-label-sm wrap-anywhere outline-none" data-changes-done="">{words}</p>
