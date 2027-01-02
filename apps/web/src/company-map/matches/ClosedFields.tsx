/**
 * The fields of a match that the map does not open for joining (ONE-3). A draft of the agent never opens what says something about a person, so a match over two lists that it drafted has many of
 * them. They are named here, and one press writes "join" into both lists. That is a change like every other: what agents may show stays as it is, and somebody approves it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { formatList } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { useOnce } from '../../studio/once'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapEntry, MapKey } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { LINK_ALONE, Problem } from '../../studio/ontology/parts'
import type { Fields } from '../../studio/ontology/questions/form-parts'
import type { CompanyFilters } from '../place'
import { closedFields, objectOf, opened, SIDES } from './match-fields'

export interface ClosedFieldsProps {
  /** What the match says. */
  content: Fields
  /** The service says that a field is closed. */
  isClosed: boolean
  calls: Pick<MapCalls<CompanyFilters>, 'get' | 'decide'>
  hrefOf(key: MapKey): string
  mayWrite: boolean
  /** Both lists say something else now. */
  onOpened(): void
  /** What stands here when there is nothing to open. */
  children: ReactNode
}

type List = Pick<MapEntry, 'id' | 'title' | 'state' | 'content'>

export function ClosedFields({ content, isClosed, calls, hrefOf, mayWrite, onOpened, children }: ClosedFieldsProps) {
  const t = useMapText()
  const once = useOnce()
  const [lists, setLists] = useState<List[] | null>(null)
  const [isWriting, setIsWriting] = useState(false)
  const [isWritten, setIsWritten] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const isHere = useRef(true)
  useEffect(() => { isHere.current = true; return () => { isHere.current = false } }, [])
  // the button is gone after the press, and whoever pressed it with the keyboard goes on with what it did
  const done = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (isWritten) done.current?.focus() }, [isWritten])
  const ids = [...new Set(SIDES.map((side) => objectOf(content, side)))].filter((id) => id !== '').join(' ')
  const isAsked = isClosed || isWritten
  useEffect(() => {
    if (!isAsked) return
    const stop = new AbortController()
    void Promise.all(ids.split(' ').map((id) => calls.get({ kind: 'object', id }, stop.signal).catch(() => null))).then((found) => { if (!stop.signal.aborted) setLists(found.filter((one) => one !== null)) })
    return () => stop.abort()
  }, [calls, ids, isAsked])
  if (!isAsked) return children
  if (lists === null) return null

  const closed = closedFields(content, new Map(lists.map((list) => [`object/${list.id}`, list.content])))
  const ofList = ({ id }: List) => closed.filter(({ object }) => object === id)
  const open = async () => {
    setIsWriting(true)
    setError(null)
    try {
      for (const list of lists) {
        if (ofList(list).length === 0) continue
        // as it is now: somebody may have changed it since this page was opened, or the answer to the press before was lost
        const now = await calls.get({ kind: 'object', id: list.id })
        const names = closedFields(content, new Map([[`object/${list.id}`, now.content]])).map(({ field }) => field)
        const body = { decision: 'change' as const, revision: now.revision, content: opened(now.content, names) }
        const entry = names.length === 0 ? now : (await once({ id: list.id, ...body }, (key) => calls.decide({ kind: 'object', id: list.id }, body, key))).entry
        if (isHere.current) setLists((all) => all && all.map((one) => (one.id === list.id ? entry : one)))
      }
      if (!isHere.current) return
      setIsWritten(true)
      onOpened()
    } catch (caught) {
      if (isHere.current) setError(caught)
    } finally {
      if (isHere.current) setIsWriting(false)
    }
  }
  const waiting = lists.filter(({ state }) => state !== 'approved')
  if (closed.length === 0) {
    if (waiting.length === 0) return children
    return (
      <Notice tone="info">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1" data-match-opened={waiting.length}>
          <p ref={done} tabIndex={-1} className="min-w-0 wrap-anywhere focus:outline-none">{t('companyMap.match.open.waits')}</p>
          {waiting.map(({ id, title }) => <ShellLink key={id} href={hrefOf({ kind: 'object', id })} dir="auto" className={`${LINK_ALONE} min-w-0 wrap-anywhere`}>{title}</ShellLink>)}
        </div>
      </Notice>
    )
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-match-closed={closed.length}>
      <p className="min-w-0 wrap-anywhere">{t('companyMap.match.open.said')}</p>
      <dl className="grid min-w-0 gap-x-3 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
        {lists.filter((list) => ofList(list).length > 0).map((list) => (
          <div key={list.id} className="contents">
            <dt dir="auto" className="min-w-0 font-medium wrap-anywhere">{list.title}</dt>
            <dd className="min-w-0 wrap-anywhere">{formatList(ofList(list).map(({ title }) => title))}</dd>
          </div>
        ))}
      </dl>
      {mayWrite && (
        <>
          <p className="min-w-0 text-secondary">{t('companyMap.match.open.then')}</p>
          <SecondaryButton disabled={isWriting} onClick={() => void open()} data-match-open-fields="">{t('companyMap.match.open.do')}</SecondaryButton>
        </>
      )}
      {error !== null && <Problem error={error} />}
    </div>
  )
}
