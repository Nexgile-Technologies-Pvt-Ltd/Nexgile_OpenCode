/**
 * What an agent remembers about one subject: each entry with what stood there before, and for operators the ways to put it right, to delete it here or
 * with every other agent of the area, and to keep it for a legal case.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { API_ROUTES } from '../../api/routes.ts'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { isGone } from '../../state/lost.ts'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { aboutText, begunText, whoseText } from '../words.ts'
import { EntryCard, NotDone } from './entry.tsx'
import { type Move, MoveSubject } from './MoveSubject.tsx'

type OneMemory = Answer<'memory.get'>

export function MemoryPage({ area: { id: area, roles, features }, id }: { area: AreaOfMe; id: string }) {
  const texts = useTexts()
  const { t } = texts
  const { client, address } = useConsole()
  const leadOn = useWayOn()
  const known = useAnswer('memory.get', { params: { area, memory: id } })
  const { data } = known
  const mayChange = (API_ROUTES['memory.correct'].roles as readonly string[]).some((role) => roles.includes(role))
  const hasMore = mayChange && isHere({ feature: 'memory' }, { features })
  const refresh = (): void => void known.refresh()
  const toList = (): void => void leadOn(areaPath(area, 'memory'))
  const [isLeaving, setLeaving] = useState(false)
  // this person deletes it, and the news comes before the answer, or instead of it
  const wasDeleted = isLeaving && known.error?.code === 'not_found'
  useEffect(() => {
    if (wasDeleted) toList()
  }, [wasDeleted])
  const [move, setMove] = useState<Move | null>(null)
  const wasMoved = move !== null && known.error?.code === 'not_found'
  useEffect(() => {
    // nobody knows the place of it there, so the list looks for the number
    if (wasMoved && move.isLost) address.go(`${areaPath(area, 'memory')}?${new URLSearchParams({ search: move.to })}`)
  }, [wasMoved, move])
  const allHeld = data !== undefined && data.entries.every(({ isHeld }) => isHeld)
  return (
    <Page
      title={data ? aboutText(texts, data.about, data.agent === '') : t('memory.title')}
      known={wasDeleted || wasMoved ? undefined : known}
      actions={
        data && mayChange ? (
          <div className="flex flex-wrap gap-3">
            {hasMore && data.hold === null && <Hold area={area} id={id} at={known.at} refresh={refresh} />}
            {hasMore && data.hold === null && mayMove(data) && (
              <MoveSubject area={area} id={id} memory={data} at={known.at} refresh={refresh} onMove={setMove} onDone={(to) => void leadOn(areaPath(area, 'memory', to))} />
            )}
            {hasMore && data.others.length > 0 && <DeleteSubject area={area} id={id} memory={data} at={known.at} refresh={refresh} onLeave={setLeaving} onDone={allHeld ? refresh : toList} />}
            {!allHeld && (
              <ReasonDialog
                label={t('memory.deleteAll')}
                confirmLook="danger"
                title={t('memory.deleteAll.title')}
                confirm={t('memory.deleteAll.now')}
                reasonLabel={t('memory.reason')}
                send={(reason) => isGone(client('memory.delete', { params: { area, memory: id }, body: { reason } }), setLeaving)}
                failed={(failure) => <NotDone failure={failure} />}
                refresh={refresh}
                at={known.at}
                said={() => t('memory.deleteAll.done')}
                onDone={toList}
                goesAway
              >
                <p className="text-label">{data.agent === '' ? t('memories.programs.deleteAll') : t('memory.deleteAll.more', { agent: data.agent })}</p>
                {data.entries.some(({ isHeld }) => isHeld) && <p className="text-label">{t('memories.held.stays')}</p>}
              </ReasonDialog>
            )}
          </div>
        ) : undefined
      }
    >
      {data && (
        <div className="max-w-3xl">
          <p className="mb-4 max-w-prose break-words text-secondary">{whoseText(texts, data)}</p>
          {data.without > 0 && (
            <div className="mb-4">
              <Notice>{t('memories.kinds.without', { count: data.without })}</Notice>
            </div>
          )}
          {data.hold && <Held area={area} id={id} hold={data.hold} timeZone={data.timeZone} mayEnd={hasMore} at={known.at} refresh={refresh} />}
          <ul className="space-y-4">
            {data.entries.map(({ number, versions, isHeld, weight }) => {
              const params = { area, memory: id, number: String(number) }
              return (
                <EntryCard
                  key={number} area={area} timeZone={data.timeZone} number={number} versions={versions} until={versions[0]!.until} isHeld={isHeld} weight={weight} at={known.at} refresh={refresh} onLeave={setLeaving}
                  onDeleted={data.entries.length === 1 ? toList : refresh}
                  change={
                    mayChange
                      ? {
                          reasonLabel: t('memory.reason'),
                          correct: (body, reason) => client('memory.correct', { params, body: { ...body, reason } }),
                          delete: (body, reason) => client('memory.delete_entry', { params, body: { ...body, reason } }),
                          set: weight && { kinds: data.kinds, send: (body) => client('memory.set_entry', { params, body }) },
                        }
                      : null
                  }
                />
              )
            })}
          </ul>
          {data.others.length > 0 && (
            <section aria-labelledby="memory-others" className="mt-6">
              <h2 id="memory-others" className="mb-2 text-label-lg font-semibold">
                {t('memories.others')}
              </h2>
              <ul className="divide-y divide-subtle rounded-lg border bg-paper">
                {data.others.map((other) => (
                  <li key={other.id} className="px-4 py-3 text-label">
                    <Link to={areaPath(area, 'memory', other.id)} className="font-medium break-words underline underline-offset-2">
                      {whoseText(texts, other)}
                    </Link>{' '}
                    · {t('memory.count', { count: other.entries })}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      <AreaClock timeZone={data?.timeZone} />
      <p className="mt-6">
        <Link to={areaPath(area, 'memory')} className="underline underline-offset-2">
          {t('memory.toList')}
        </Link>
      </p>
    </Page>
  )
}

/** What is known about a case, or for all cases, belongs to no record of another system. */
const mayMove = ({ about, agent }: OneMemory): boolean => about !== null && !(agent === '' && about.field === 'case')

interface DeedProps {
  area: string
  id: string
  /** When the page heard last. */
  at: number | null
  refresh(): void
}
const notDone = (failure: Failure): ReactNode => <NotDone failure={failure} />

/** With every agent, also those that this person has not looked at. */
function DeleteSubject({ area, id, memory, at, refresh, onLeave, onDone }: DeedProps & { memory: OneMemory; onLeave(isLeaving: boolean): void; onDone(): void }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const begun = useRef<Answer<'memory.delete_subject'> | null>(null)
  const about = aboutText(texts, memory.about, memory.agent === '')
  return (
    <ReasonDialog
      label={t('memories.subject.delete')}
      confirmLook="danger"
      title={t('memories.subject.title', { about })}
      confirm={t('memories.subject.now')}
      reasonLabel={t('memory.reason')}
      send={(reason) => isGone(client('memory.delete_subject', { params: { area, memory: id }, body: { reason } }).then((answer) => (begun.current = answer)), onLeave)}
      failed={notDone}
      refresh={refresh}
      at={at}
      said={() => (begun.current ? begunText(texts, begun.current) : t('memories.subject.gone'))}
      onDone={onDone}
      goesAway
    >
      <p className="text-label">{t('memories.subject.more')}</p>
      <ul className="list-disc space-y-1 ps-5 text-label">
        {[{ ...memory, entries: memory.entries.length }, ...memory.others].map(({ agent, package: name, entries }) => (
          <li key={`${name}/${agent}`} className="break-words">
            {t('memory.of', { agent, package: name })}: {t('memory.count', { count: entries })}
          </li>
        ))}
      </ul>
      <p className="text-label">{t('memories.held.stays')}</p>
    </ReasonDialog>
  )
}

function Hold({ area, id, at, refresh }: DeedProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  return (
    <ReasonDialog
      label={t('memories.hold')}
      confirmLook="main"
      title={t('memories.hold.title')}
      confirm={t('memories.hold.now')}
      reasonLabel={t('memory.reason')}
      send={(reason) => client('memory.hold', { params: { area, memory: id }, body: { reason } })}
      failed={notDone}
      refresh={refresh}
      at={at}
      said={() => t('memories.hold.done')}
      onDone={refresh}
      goesAway
    >
      <p className="text-label">{t('memories.hold.more')}</p>
    </ReasonDialog>
  )
}

function Held({ area, id, hold, timeZone, mayEnd, at, refresh }: DeedProps & { hold: NonNullable<OneMemory['hold']>; timeZone: string; mayEnd: boolean }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  return (
    <div className="mb-4">
      <Notice title={t('memories.held.title')}>
        <p className="break-words">{t('memories.held.by', { who: hold.by.name === null ? t('shell.somebody') : visible(hold.by.name), at: momentIn(language, Date.parse(hold.at), timeZone) })}</p>
        <p className="mb-3 break-words">{t('memory.why', { reason: visible(hold.reason) })}</p>
        {mayEnd && (
          <ReasonDialog
            label={t('memories.hold.end')}
            confirmLook="danger"
            title={t('memories.hold.end.title')}
            confirm={t('memories.hold.end.now')}
            reasonLabel={t('memory.reason')}
            send={(reason) => isGone(client('memory.end_hold', { params: { area, memory: id }, body: { reason } }), () => undefined)}
            failed={notDone}
            refresh={refresh}
            at={at}
            said={() => t('memories.hold.end.done')}
            onDone={refresh}
            goesAway
          >
            <p className="text-label">{t('memories.hold.end.more')}</p>
          </ReasonDialog>
        )}
      </Notice>
    </div>
  )
}
