/** All connections of an area: the name, what it is, how it stands and who works with it. Beside the one that is open, or alone where the window has room for only one of them. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { memo, useMemo } from 'react'
import type { Language, Texts } from '../../i18n/index.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import type { PillTone } from '../../ui/Pill.tsx'
import { onePath } from '../address.ts'
import { type Listed, systemName } from '../kinds.ts'
import { type Standing, standingOf } from '../state.ts'

/** What a row shows. Of texts and numbers alone, so that a new answer draws only the rows that changed. */
export interface Line {
  name: string
  kind: string
  tone: PillTone
  state: string
  users: string
}
const MOST_NAMED = 2
const wordsOf = (t: Texts['t'], { words, count }: Standing): string => (count === undefined ? t(words) : t(words, { count }))

function usersOf(t: Texts['t'], language: Language, titles: readonly string[] = []): string {
  if (titles.length === 0) return ''
  if (titles.length <= MOST_NAMED + 1) return titles.map(visible).join(', ')
  return t('connect.list.users.more', { names: titles.slice(0, MOST_NAMED).map(visible).join(', '), count: titles.length - MOST_NAMED })
}

/** The lines in which somebody finds what they look for, in the words that stand there. */
export function useLines(connections: readonly Listed[], find: string): Line[] {
  const { t, language } = useTexts()
  // days pass while a page is open
  const now = useNow(60_000)
  const lines = useMemo(
    () =>
      connections
        .map((one) => {
          const standing = standingOf(one, now)
          return { line: { name: one.name, kind: systemName(t, one), tone: standing.tone, state: wordsOf(t, standing), users: usersOf(t, language, one.usedBy) }, text: lookedFor([one.name, systemName(t, one), wordsOf(t, standing), ...(one.usedBy ?? [])].join('\n')) }
        })
        .toSorted((a, b) => a.line.name.localeCompare(b.line.name, 'en')),
    [connections, t, language, now],
  )
  const words = lookedFor(find.trim()).split(/\s+/)
  return useMemo(() => lines.filter(({ text }) => words.every((word) => text.includes(word))).map(({ line }) => line), [lines, words.join(' ')])
}

/** What it is has room for the longest word in the name of a system, “SuccessFactors”. */
const COLUMNS = 'sm:grid sm:grid-cols-[minmax(0,6fr)_minmax(7rem,5fr)_minmax(0,6fr)_minmax(0,6fr)] sm:gap-x-3'

interface ConnectionListProps {
  area: string
  lines: readonly Line[]
  /** The one that is open. */
  open: string | null
  /** What somebody looks for: it stays while they go from one to the next. */
  find: string
  /** Whoever builds packages sees which there are and how they stand, and opens none. */
  mayOpen: boolean
}

export function ConnectionList({ area, lines, open, find, mayOpen }: ConnectionListProps) {
  const { t } = useTexts()
  return (
    <div role="table" aria-label={t('connections.title')} aria-rowcount={lines.length + 1} className="overflow-hidden rounded-lg border bg-paper text-label">
      <div role="rowgroup" className="max-sm:sr-only">
        <div role="row" className={`border-b border-subtle px-4 py-2.5 text-secondary ${COLUMNS}`}>
          <span role="columnheader">{t('connect.list.name')}</span>
          <span role="columnheader">{t('connect.list.kind')}</span>
          <span role="columnheader">{t('connect.list.state')}</span>
          <span role="columnheader">{t('connect.list.users')}</span>
        </div>
      </div>
      <div role="rowgroup">
        {lines.map((line) => (
          <Row key={line.name} {...line} to={mayOpen ? onePath(area, line.name, find) : null} isOpen={line.name === open} />
        ))}
      </div>
    </div>
  )
}

const DOTS: Readonly<Record<PillTone, string>> = { good: 'bg-success-solid', bad: 'bg-destructive-solid', info: 'bg-info-solid', none: 'border border-control' }

/** There may be a thousand, and none of them changes while somebody opens another one. */
const Row = memo(function Row({ name, kind, tone, state, users, to, isOpen }: Line & { to: string | null; isOpen: boolean }) {
  const { t } = useTexts()
  return (
    <div role="row" className={`relative border-b border-subtle px-4 py-3 [contain-intrinsic-size:auto_3.5rem] [content-visibility:auto] last:border-b-0 ${COLUMNS} ${isOpen ? 'bg-accent-tint' : to === null ? '' : 'hover:bg-fill-hover'}`}>
      <span role="rowheader" className="block min-w-0 font-semibold wrap-anywhere max-sm:text-label-lg">
        {to === null ? (
          visible(name)
        ) : (
          <Link to={to} aria-current={isOpen || undefined} className="underline-offset-2 after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus">
            {visible(name)}
          </Link>
        )}
      </span>
      <span role="cell" className="block min-w-0 wrap-anywhere max-sm:text-secondary">
        {kind}
      </span>
      <span role="cell" className="flex min-w-0 items-baseline gap-1.5">
        <span aria-hidden className={`size-2 shrink-0 rounded-full forced-colors:border ${DOTS[tone]}`} />
        <span className="min-w-0 wrap-anywhere">{state}</span>
      </span>
      <span role="cell" className="block min-w-0 wrap-anywhere">
        {users !== '' && (
          <span aria-hidden className="text-secondary sm:hidden">
            {t('connect.list.users')}:{' '}
          </span>
        )}
        {users !== '' ? users : <span className="text-secondary max-sm:hidden">{t('connect.list.users.none')}</span>}
      </span>
    </div>
  )
})
