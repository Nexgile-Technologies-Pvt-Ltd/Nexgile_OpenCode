/** Compares a table or a number with its database now, in a connected Runtime (DAT-4): the results come to the entry as those of the command do. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioAsked, StudioMapEntry } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { LINK, Problem } from '../parts'
import { databaseProblem } from './database-words'
import { fieldsOf, textOf } from './form-parts'
import { Working } from './Working'
import { isOver, WorkStore } from './work-store'

export interface CheckNowProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  entry: Pick<StudioMapEntry, 'kind' | 'id' | 'content'>
  asked: StudioAsked | null
  /** Where it stands which databases there are, and what to do when there is none. */
  databaseHref: string
  /** The results stand at the entry. */
  onChecked(): void
}

/** The connection of the table, or of the table that the number is worked out from. */
export function connectionOf({ kind, content }: CheckNowProps['entry'], asked: StudioAsked | null): string | null {
  if (kind === 'object') return textOf(fieldsOf(content.questions).connection) || null
  return asked?.tables.find(({ id }) => id === content.object)?.connection ?? null
}

export function CheckNow({ client, params, entry, asked, databaseHref, onChecked }: CheckNowProps) {
  const { t } = useTranslation()
  const [store] = useState(() => new WorkStore({ client, params }))
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [looking, setLooking] = useState(false)
  const [error, setError] = useState<unknown>(null)
  /** The Runtimes were asked, and none has this database for tests. */
  const [isMissing, setIsMissing] = useState(false)
  useEffect(() => () => store.leave(), [store])
  const { work } = snapshot
  const isDone = work?.state === 'done'
  const told = useRef(onChecked)
  told.current = onChecked
  useEffect(() => { if (isDone) told.current() }, [isDone])

  const connection = connectionOf(entry, asked)
  // what is no longer right in a table shows in its numbers
  const numbers = entry.kind === 'object' ? (asked?.numbers ?? []).filter(({ object }) => object === entry.id) : []
  if (connection === null) return null
  const isBusy = looking || snapshot.asking || (work !== null && !isOver(work))
  const check = async () => {
    if (isBusy) return
    setLooking(true)
    setError(null)
    setIsMissing(false)
    try {
      const { databases } = await client.call('studio.tables.places', { params })
      const those = databases.filter((one) => one.connection === connection)
      const there = those.find((one) => one.isThere) ?? those[0]
      if (!there) return setIsMissing(true)
      await store.ask({ do: 'check', runtimeId: there.runtimeId, area: there.area, connection, entries: [{ kind: entry.kind, id: entry.id }, ...numbers.map(({ id }) => ({ kind: 'number' as const, id }))] })
    } catch (caught) {
      setError(caught)
    } finally {
      setLooking(false)
    }
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-check-now={work?.state ?? ''}>
      <SecondaryButton disabled={isBusy} onClick={() => void check()} data-check-button="">{t('studio.map.questions.checkNow.button')}</SecondaryButton>
      <Working snapshot={snapshot} store={store}>{isDone && <p>{t('studio.map.questions.checkNow.done')} {numbers.length > 0 && t('studio.map.questions.checkNow.numbers', { count: numbers.length })}</p>}</Working>
      <SaidHere isResult>{isMissing && <p data-check-missing="">{t('studio.map.questions.checkNow.missing', { connection })} <ShellLink href={databaseHref} className={LINK}>{t('studio.map.questions.checkNow.which')}</ShellLink></p>}</SaidHere>
      <Problem error={error} problemOf={databaseProblem} />
    </div>
  )
}
