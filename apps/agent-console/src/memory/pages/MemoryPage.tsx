/** What an agent remembers about one subject: each entry with what stood there before, and for operators the ways to put it right and to delete it. */
import { useEffect, useId, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { API_ROUTES } from '../../api/routes.ts'
import { LongText, OutsideBox } from '../../inbox/pages/Values.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { aboutText } from '../words.ts'

type Entry = Answer<'memory.get'>['entries'][number]
type Version = Entry['versions'][number]
const MOST_TEXT = 2000

/** What was to be deleted is gone, whoever did it. `onLost`: no answer came, and it is gone then, or still there. */
async function isGone(work: Promise<unknown>, onLost: () => void): Promise<void> {
  try {
    await work
  } catch (error) {
    if (error instanceof ApiError && error.code === 'not_found') return
    if (!(error instanceof ApiError)) onLost()
    throw error
  }
}

export function MemoryPage({ area: { id: area, roles }, id }: { area: AreaOfMe; id: string }) {
  const texts = useTexts()
  const { t } = texts
  const { client, address } = useConsole()
  const known = useAnswer('memory.get', { params: { area, memory: id } })
  const { data } = known
  const mayChange = (API_ROUTES['memory.correct'].roles as readonly string[]).some((role) => roles.includes(role))
  const refresh = (): void => void known.refresh()
  const toList = (): void => address.go(areaPath(area, 'memory'))
  const [isUnsure, setUnsure] = useState(false)
  const onLost = (): void => setUnsure(true)
  // the answer to a deletion got lost, and nothing is there any more: it was done
  const wasDeleted = isUnsure && known.error?.code === 'not_found'
  useEffect(() => {
    if (wasDeleted) toList()
  }, [wasDeleted])
  return (
    <Page
      title={data ? aboutText(texts, data.about) : t('memory.title')}
      known={known}
      actions={
        data && mayChange ? (
          <ReasonDialog
            label={t('memory.deleteAll')}
            confirmLook="danger"
            title={t('memory.deleteAll.title')}
            confirm={t('memory.deleteAll.now')}
            reasonLabel={t('memory.reason')}
            send={(reason) => isGone(client('memory.delete', { params: { area, memory: id }, body: { reason } }), onLost)}
            failed={(failure) => <NotDone failure={failure} />}
            refresh={refresh}
            at={known.at}
            said={() => t('memory.deleteAll.done')}
            onDone={toList}
            goesAway
          >
            <p className="text-label">{t('memory.deleteAll.more', { agent: data.agent })}</p>
          </ReasonDialog>
        ) : undefined
      }
    >
      {data && (
        <>
          <p className="mb-4 max-w-prose break-words text-secondary">{t('memory.of', { agent: data.agent, package: data.package })}</p>
          <ul className="max-w-3xl space-y-4">
            {data.entries.map((entry) => (
              <OneEntry key={entry.number} area={area} memory={id} entry={entry} at={known.at} mayChange={mayChange} refresh={refresh} onLost={onLost} onDeleted={data.entries.length === 1 ? toList : refresh} />
            ))}
          </ul>
        </>
      )}
      <p className="mt-6">
        <Link to={areaPath(area, 'memory')} className="underline underline-offset-2">
          {t('memory.toList')}
        </Link>
      </p>
    </Page>
  )
}

interface OneEntryProps {
  area: string
  memory: string
  entry: Entry
  /** When the page heard last. */
  at: number | null
  mayChange: boolean
  refresh(): void
  /** No answer came to a deletion. */
  onLost(): void
  onDeleted(): void
}

/**
 * The version that a person has before them, from when they opened a dialog about it. A newer one does not take its place while they write: the Runtime
 * refuses what they send then, and they read the entry again.
 */
function useSeen(now: Version): [seen: Version, look: () => void] {
  const [seen, setSeen] = useState(now)
  return [seen, () => setSeen(now)]
}

function OneEntry({ area, memory, entry: { number, versions }, at, mayChange, refresh, onLost, onDeleted }: OneEntryProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [now, ...before] = versions as [Version, ...Version[]]
  const params = { area, memory, number: String(number) }
  const [seen, look] = useSeen(now)
  return (
    <li aria-labelledby={id} className="rounded-lg border bg-paper px-4 py-3">
      <h2 id={id} className="mb-1 text-label font-semibold">
        {t('memory.entry', { entry: `${number}.${now.version}` })}
      </h2>
      <OneVersion area={area} version={now} isNow />
      <p className="mt-1 text-label text-secondary">{t('memory.until', { at: momentIn(language, Date.parse(now.until)) })}</p>
      {before.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-label underline-offset-2 hover:underline">{t('memory.before', { count: before.length })}</summary>
          <ul className="mt-2 space-y-3">
            {before.map((version) => (
              <li key={version.version}>
                <OneVersion area={area} version={version} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {mayChange && (
        <div className="mt-3 flex flex-wrap gap-3">
          <Correct params={params} now={now} at={at} refresh={refresh} />
          <ReasonDialog
            label={t('memory.delete')}
            confirmLook="danger"
            title={t('memory.delete.title', { entry: `${number}.${seen.version}` })}
            confirm={t('memory.delete.now')}
            reasonLabel={t('memory.reason')}
            onOpen={look}
            send={(reason) => isGone(client('memory.delete_entry', { params, body: { version: seen.version, reason } }), onLost)}
            failed={(failure) => <NotDone failure={failure} />}
            refresh={refresh}
            at={at}
            said={() => t('memory.delete.done')}
            onDone={onDeleted}
            goesAway
          >
            <p className="text-label">{t('memory.delete.more')}</p>
          </ReasonDialog>
        </div>
      )}
    </li>
  )
}

function Correct({ params, now, at, refresh }: { params: { area: string; memory: string; number: string }; now: Version; at: number | null; refresh(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [text, setText] = useState(now.text)
  const [seen, look] = useSeen(now)
  const open = (): void => {
    if (seen.version !== now.version) setText(now.text)
    look()
  }
  /** What was sent last. When only the answer got lost, the next version has this text. */
  const [sent, setSent] = useState<{ version: number; text: string } | null>(null)
  return (
    <ReasonDialog
      label={t('memory.correct')}
      title={t('memory.correct.title', { entry: `${params.number}.${seen.version}` })}
      confirm={t('memory.correct.now')}
      confirmLook="main"
      reasonLabel={t('memory.reason')}
      onOpen={open}
      send={(reason) => {
        setSent({ version: seen.version, text: text.trim() })
        return client('memory.correct', { params, body: { version: seen.version, text, reason } })
      }}
      failed={(failure) => <NotDone failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => sent !== null && now.version > sent.version && now.text === sent.text}
      said={() => t('memory.correct.done')}
      onDone={refresh}
    >
      <p className="text-label">{t('memory.correct.more')}</p>
      <label className="block text-label">
        <span className="mb-1 block font-medium">{t('memory.text')}</span>
        <textarea rows={4} required maxLength={MOST_TEXT} value={text} onChange={(event) => setText(event.target.value)} className={FIELD} />
      </label>
    </ReasonDialog>
  )
}

/** A model or a person wrote the text: it is only text, in a box that says so. */
function OneVersion({ area, version: { version, text, at, run, by, reason }, isNow = false }: { area: string; version: Version; isNow?: boolean }) {
  const { t, language } = useTexts()
  const moment = momentIn(language, Date.parse(at))
  const who = by === null ? t('memory.byAgent', { at: moment }) : t('memory.byPerson', { who: by.name === null ? t('undo.somebody') : visible(by.name), at: moment })
  return (
    <>
      <OutsideBox source={isNow ? who : `${version}: ${who}`}>
        <LongText text={text} label={t('memory.text')} />
      </OutsideBox>
      {reason !== null && <p className="mt-1 text-label break-words">{t('memory.why', { reason: visible(reason) })}</p>}
      {run !== null && (
        <p className="mt-1 text-label">
          <Link to={areaPath(area, 'runs', run)} className="underline underline-offset-2">
            {t('memory.run')}
          </Link>
        </p>
      )}
    </>
  )
}

function NotDone({ failure: { error, isHeard } }: { failure: Pick<Failure, 'error' | 'isHeard'> }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad" title={t(isHeard ? 'shell.notDone' : 'documents.unsure')} />
  if (error.reason === 'changed' || error.reason === 'hidden') return <Notice kind="bad" title={t(`memory.refused.${error.reason}`)} />
  return <ErrorWords error={error} />
}
