/** The index in which a knowledge base is searched now: which one, how far the Runtime is with one of its own, and the way back to the database of the Runtime. */
import { useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { Proposal, Setting } from '../../settings/words.ts'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { onePath } from '../../connections/address.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import type { IndexNow } from '../index-names.ts'
import { nameOfIndex } from '../name-of-index.ts'
import { Refused } from './Refused.tsx'

interface UsedNowProps {
  area: string
  base: string
  me: string
  now: IndexNow
  /** Of its connection. */
  setting: Setting | undefined
  waits: Proposal | undefined
  at: number | null
  /** Only where a page has connected it. */
  mayTakeAway: boolean
  refresh(): void
}

export function UsedNow({ area, base, me, now, waits, setting, at, mayTakeAway, refresh }: UsedNowProps) {
  const { t } = useTexts()
  const held = now.now!
  const { store, use, index = null, texts } = held.settings as { store: string; use: 'read' | 'write'; index?: string; texts?: object }
  const title = now.stores.find((one) => one.store === store)?.title ?? store
  return (
    <section aria-labelledby="used-now" className="flex max-w-6xl flex-wrap items-start justify-between gap-3 rounded-lg border bg-paper p-4">
      <div className="min-w-0 space-y-1">
        <h2 id="used-now" className="flex flex-wrap items-center gap-2 text-label-lg font-semibold">
          <span className="min-w-0 wrap-anywhere">{nameOfIndex({ title, index: use === 'write' ? (now.own?.name ?? null) : index })}</span>
          <Pill tone="good">{t('bases.place.used')}</Pill>
        </h2>
        <p className="text-label text-secondary">{t(use === 'read' ? 'bases.index.used.read' : texts === undefined ? 'bases.index.used.write' : 'bases.index.used.texts')}</p>
        {now.own && <OwnIndex own={now.own} timeZone={held.timeZone} />}
        <p className="text-label">
          <Link to={onePath(area, now.connection)} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t('bases.index.connection')}
          </Link>
        </p>
      </div>
      {mayTakeAway && <TakeAway {...{ area, base, me, waits, setting, at, refresh }} replaces={held.change} isOurs={use === 'write'} />}
    </section>
  )
}

/** How far the index is that the Runtime keeps for this base. */
function OwnIndex({ own, timeZone }: { own: NonNullable<IndexNow['own']>; timeZone: string }) {
  const { t, language } = useTexts()
  const number = (count: number): string => new Intl.NumberFormat(language).format(count)
  return (
    <>
      <Said when={own.state} className="text-label font-medium">
        {own.state === 'ready' ? t('bases.index.own.ready', { documents: number(own.documents), parts: number(own.parts), count: own.documents }) : t(`bases.index.own.${own.state}`, { waiting: number(own.waiting), count: own.waiting })}
        {own.state === 'ready' && own.waiting > 0 && ` ${t('bases.index.own.waiting', { waiting: number(own.waiting), count: own.waiting })}`}
      </Said>
      {own.problem !== null && (
        <Notice kind="bad" title={t('bases.index.own.problem')}>
          <p lang="en" className="wrap-anywhere">
            {own.problem}
          </p>
          {own.since !== null && <p>{t('bases.index.own.since', { at: momentIn(language, Date.parse(own.since), timeZone) })}</p>}
        </Notice>
      )}
    </>
  )
}

interface TakeAwayProps extends Pick<UsedNowProps, 'area' | 'base' | 'me' | 'waits' | 'setting' | 'at' | 'refresh'> {
  replaces: number | null
  /** The Runtime has made the index, and deletes it. */
  isOurs: boolean
}

/** The base is searched in the database of the Runtime again. When the store is away, a person can say that what the Runtime made there stays. */
function TakeAway({ area, base, me, waits, setting, at, refresh, replaces, isOurs }: TakeAwayProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [leave, setLeave] = useState(false)
  const done = useRef<'changed' | 'waits' | null>(null)
  const { open, send } = useSaw(replaces)
  const isAway = (error: Failure['error']): boolean => error instanceof ApiError && error.reason === 'index_away'
  return (
    <ReasonDialog
      label={t('bases.index.takeAway')}
      offBecause={waits ? waitsId(waits.name) : null}
      title={t('bases.index.takeAway.title')}
      confirm={t('bases.index.takeAway.now')}
      confirmLook="danger"
      reasonLabel={t('changes.reason')}
      onOpen={() => {
        open()
        done.current = null
        setLeave(false)
      }}
      send={async (reason) => void (done.current = (await send((seen) => client('knowledge_bases.take_index_away', { params: { area, base }, body: { replaces: seen, reason, leave } }, { timeoutMs: 90_000 }))).state)}
      failed={(failure) => (
        <div className="space-y-2">
          {isAway(failure.error) ? <Notice kind="bad">{t('bases.index.takeAway.away')}</Notice> : <Refused failure={failure} />}
          {isAway(failure.error) && <Tick field="leave" label={t('bases.index.takeAway.leave')} hint={t('bases.index.takeAway.leave.more')} error={null} isOn={leave} set={setLeave} />}
        </div>
      )}
      refresh={refresh}
      at={at}
      hasArrived={({ reason }) => (waits?.by.id === me && waits.reason === reason) || (setting?.value === null && setting.change?.by.id === me && setting.change.reason === reason)}
      said={() => t(done.current === 'waits' || waits ? 'changes.said.waits' : 'bases.index.takeAway.said')}
      onDone={refresh}
      goesAway
    >
      <p className="text-label">{t(isOurs ? 'bases.index.takeAway.ours' : 'bases.index.takeAway.theirs')}</p>
    </ReasonDialog>
  )
}
