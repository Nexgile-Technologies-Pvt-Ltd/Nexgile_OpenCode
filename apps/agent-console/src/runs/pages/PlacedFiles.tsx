/** Below the files of a run: into which systems they went, and the way to them. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useMemo } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { visible } from '../../ui/outside.ts'
import { type Placed, placedFiles } from '../placed.ts'
import type { Times } from '../times.ts'
import type { RunEventView } from '../types.ts'

/** Those that people know by their name. Of another one the name of its connection says more. */
const NAMES: Readonly<Record<string, string>> = { sharepoint: 'SharePoint', servicenow: 'ServiceNow' }
/** A person opens it in a new tab with their own account there, so nothing but a page of the web is a link. */
const isPage = (address: string | null): address is string => address !== null && URL.canParse(address) && new URL(address).protocol === 'https:'

export function PlacedFiles({ events, times }: { events: readonly RunEventView[]; times: Times }) {
  const { t } = useTexts()
  const all = useMemo(() => placedFiles(events), [events])
  if (all.length === 0) return null
  return (
    <section aria-label={t('paper.placed')} className="rounded-xl border bg-sunken px-4 py-3">
      <ul className="space-y-2">
        {all.map((one) => (
          <One key={one.key} one={one} times={times} />
        ))}
      </ul>
    </section>
  )
}

function One({ one, times }: { one: Placed; times: Times }) {
  const { t } = useTexts()
  const { connection, kind, name, address, isNew, goneAt, link } = one
  // a link that nobody has used is no file that is there
  const isThere = goneAt === null && link?.fetchedAt !== null
  const system = NAMES[kind ?? ''] ?? visible(connection)
  const when = (at: string): string => (times.day(at) === times.day(new Date(serverNow()).toISOString()) ? t('paper.placed.today', { at: times.time(at) }) : t('paper.placed.on', { at: times.moment(at) }))
  const more = [name && visible(name), system === connection ? '' : visible(connection), isNew ? '' : t('paper.placed.before')].filter(Boolean)
  return (
    <li className="flex items-start gap-2 text-label">
      {isThere ? <Icon name="check" className="mt-0.5 text-success" /> : <span aria-hidden className="w-5 shrink-0" />}
      <div className="min-w-0 flex-1">
        <p className="wrap-anywhere">
          <Sentence one={one} system={system} when={when(link?.fetchedAt ?? one.at)} />
        </p>
        {more.length > 0 && <p className="text-secondary wrap-anywhere">{more.map((words, place) => <span key={place}>{place > 0 && ' · '}<bdi>{words}</bdi></span>)}</p>}
        {goneAt !== null && <p>{t('paper.placed.gone', { when: when(goneAt) })}</p>}
      </div>
      {goneAt === null && isPage(address) && (
        <a href={address} target="_blank" rel="noreferrer" aria-label={t('paper.placed.open.of', { name: visible(name), system })} className="-my-3 flex min-h-11 min-w-11 shrink-0 items-center justify-end font-medium text-accent hover:underline">
          {t('paper.placed.open')}
        </a>
      )}
    </li>
  )
}

/** The part of it that says which system or which record stands out. */
function Sentence({ one: { kind, folder, table, record, link }, system, when }: { one: Placed; system: string; when: string }) {
  const { t } = useTexts()
  const mark = '\uE000'
  const [bold, text] = record !== null && table !== null
    ? [visible(record), t(table === 'incident' ? 'paper.placed.ticket' : 'paper.placed.record', { record: mark, table: visible(table), system, when })]
    : [system, kind === null ? t(link === undefined ? 'paper.placed.sent' : link.fetchedAt !== null ? 'paper.placed.fetched' : Date.parse(link.until) > serverNow() ? 'paper.placed.link' : 'paper.placed.link.over', { system: mark, when }) : folder === null || folder === '/' ? t('paper.placed.top', { system: mark, when }) : t('paper.placed.folder', { system: mark, folder: visible(folder), when })]
  const [before, after] = text.split(mark)
  return (
    <>
      {before}
      <strong className="font-semibold"><bdi>{bold}</bdi></strong>
      {after}
    </>
  )
}
