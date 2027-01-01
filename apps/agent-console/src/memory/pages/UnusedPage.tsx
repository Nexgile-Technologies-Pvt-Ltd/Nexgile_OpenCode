/** What nobody has read or written for a year, what lies there the longest first. An operator takes out what shall stay, and deletes the others together. */
import { useId, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { API_ROUTES } from '../../api/routes.ts'
import { LongText } from '../../inbox/pages/Values.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { aboutText, begunText, whoseText } from '../words.ts'
import { SOON_MS } from './AroundMemory.tsx'
import { NotDone } from './entry.tsx'

type Unused = Answer<'memory.unused'>['entries'][number]
/** As the Runtime has it. */
const MOST_KEPT_BACK = 1000
const keyOf = ({ memory, number }: Pick<Unused, 'memory' | 'number'>): string => `${number} ${memory}`

export function UnusedPage({ area: { id: area, roles } }: { area: AreaOfMe }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, address } = useConsole()
  const leadOn = useWayOn()
  usePlace()
  const query = address.query()
  const [before, after] = [query.get('before') ?? '', query.get('after') ?? '']
  const known = useAnswer('memory.unused', { params: { area }, query: { ...(before && { before }), ...(after && { after }) } })
  const growth = useAnswer('memory.growth', { params: { area } }, { every: (last) => (last?.deletions.length ? SOON_MS : 30_000) })
  const { data } = known
  const mayDelete = (API_ROUTES['memory.delete_unused'].roles as readonly string[]).some((role) => roles.includes(role))
  /** What shall stay, also from the other pages of the list. */
  const [kept, setKept] = useState<ReadonlyMap<string, Pick<Unused, 'memory' | 'number'>>>(new Map())
  const begun = useRef<Answer<'memory.delete_unused'> | null>(null)
  const path = areaPath(area, 'memory', 'unused')
  const refresh = (): void => {
    void known.refresh()
    void growth.refresh()
  }
  const keep = (one: Unused, stays: boolean): void => {
    const next = new Map(kept)
    if (stays) next.set(keyOf(one), { memory: one.memory, number: one.number })
    else next.delete(keyOf(one))
    setKept(next)
  }
  const canGo = data !== undefined && (after !== '' || data.next !== null || data.entries.some((one) => !one.isHeld && !kept.has(keyOf(one))))
  return (
    <Page
      title={t('memories.unused.title')}
      known={known}
      actions={
        data && data.entries.length > 0 && mayDelete ? (
          <ReasonDialog
            label={t('memories.unused.delete')}
            confirmLook="danger"
            offBecause={canGo ? null : 'nothing-goes'}
            title={t('memories.unused.delete.title')}
            confirm={t('memories.unused.delete.now')}
            reasonLabel={t('memory.reason')}
            send={(reason) => client('memory.delete_unused', { params: { area }, body: { before: data.before, without: [...kept.values()], reason } }).then((answer) => (begun.current = answer))}
            failed={(failure) => <NotDone failure={failure} />}
            refresh={refresh}
            at={known.at}
            said={() => (begun.current ? begunText(texts, begun.current) : t('memories.unused.gone'))}
            onDone={() => {
              if (after !== '') leadOn(path, { replace: true })
              refresh()
            }}
            goesAway
          >
            <p className="text-label">{t('memories.unused.delete.more')}</p>
            {kept.size > 0 && <p className="text-label">{t('memories.unused.delete.without', { count: kept.size })}</p>}
            <p className="text-label">{t('memories.held.stays')}</p>
          </ReasonDialog>
        ) : undefined
      }
    >
      {growth.data?.deletions.map(({ id, entries, left }) => (
        <div key={id} className="mb-4 max-w-3xl">
          <Notice>{t('memories.deleting', { left: left.toLocaleString(language), all: entries.toLocaleString(language) })}</Notice>
        </div>
      ))}
      {data && (
        <div className="max-w-3xl">
          <p className="mb-4 max-w-prose text-secondary">{t('memories.unused.explained', { at: momentIn(language, Date.parse(data.before), data.timeZone) })}</p>
          {!canGo && data.entries.length > 0 && mayDelete && <p id="nothing-goes" className="mb-4 text-label">{t('memories.unused.allStay')}</p>}
          {data.entries.length === 0 ? (
            <Notice>{nothingOn(t, after, t('memories.unused.none'))}</Notice>
          ) : (
            <ul className="divide-y divide-subtle rounded-lg border bg-paper">
              {data.entries.map((one) => (
                <OneUnused key={keyOf(one)} area={area} entry={one} timeZone={data.timeZone} stays={kept.has(keyOf(one))} onKeep={mayDelete ? (stays) => keep(one, stays) : null} isFull={kept.size >= MOST_KEPT_BACK} />
              ))}
            </ul>
          )}
          <ListPages
            label={t('memory.pages')}
            back={after ? { text: t('memories.unused.first'), go: () => address.go(path) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => address.go(`${path}?${new URLSearchParams({ before: data.before, after: data.next! }).toString()}`) }}
          />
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

interface OneUnusedProps {
  area: string
  entry: Unused
  timeZone: string
  stays: boolean
  /** Null: this person may only look. */
  onKeep: ((stays: boolean) => void) | null
  /** So many are taken out that no more can be. */
  isFull: boolean
}

function OneUnused({ area, entry, timeZone, stays, onKeep, isFull }: OneUnusedProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const moment = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  return (
    <li className="px-4 py-3">
      <div id={id} className="text-label">
        <LongText text={entry.text} label={t('memory.text')} />
      </div>
      <p className="mt-1 text-label break-words text-secondary">
        <Link to={areaPath(area, 'memory', entry.memory)} aria-describedby={`${id}-whose`} className="underline underline-offset-2">
          <bdi>{aboutText(texts, entry.about, entry.agent === '')}</bdi>
        </Link>{' '}
        · <span id={`${id}-whose`}>{whoseText(texts, entry)}</span> · {entry.usedAt === null ? t('memories.unused.never', { at: moment(entry.at) }) : t('memories.unused.last', { at: moment(entry.usedAt) })}
      </p>
      {entry.isHeld ? (
        <p className="mt-2">
          <Pill tone="info">{t('memories.held')}</Pill>
        </p>
      ) : (
        onKeep && (
          <label className="mt-1 inline-flex min-h-9 items-center gap-2 text-label pointer-coarse:min-h-11">
            <input type="checkbox" checked={stays} disabled={isFull && !stays} aria-describedby={id} onChange={(event) => onKeep(event.target.checked)} />
            {t('memories.unused.keep')}
          </label>
        )
      )}
    </li>
  )
}
