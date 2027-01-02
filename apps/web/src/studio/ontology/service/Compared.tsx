/** A newer file of a service that the map knows (CNX-12): what is new, what changed and what is gone, taken over one by one or all at once. */
import { useId, useMemo, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioMapCompared, StudioMapKey } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { MoreButton } from '../../changes/parts'
import { CARD, SECTION_TITLE } from '../../layout'
import { changeLines, withSide } from '../entry-changes'
import { entryName, KIND_ICON, kindWord } from '../entry-name'
import { Changes, LINK } from '../parts'
import { keyText } from '../place'
import type { Known } from './service-store'
import { useKeptMost } from '../../kept-place'

type One = StudioMapCompared['entries'][number]
/** So many entries are drawn at first, and with each press more: each can hold a long list of changes. */
const ROWS = 30

export const changedIn = ({ entries }: StudioMapCompared): One[] => entries.filter(({ becomes }) => becomes === 'updated' || becomes === 'proposed')
export const newIn = ({ entries }: StudioMapCompared): One[] => entries.filter(({ becomes }) => becomes === 'added')

export interface ComparedProps {
  compared: StudioMapCompared
  finds: readonly { content: Readonly<Record<string, unknown>> }[]
  gone: readonly Known[]
  heading: Ref<HTMLHeadingElement>
  hrefOf(key: StudioMapKey): string
  busy: boolean
  /** The place of the entry that is being taken over by itself. */
  takingOne: number | null
  onTake(entry: One | null): void
  /** What nothing being different is called, when the finds do not come from a file. */
  nothing?: string
  /** One line about a find that is new: how many columns, or how a number is worked out. */
  aboutNew?(entry: One, content: Readonly<Record<string, unknown>>): string | null
}

export function Compared({ compared, finds, gone, heading, hrefOf, busy, takingOne, onTake, nothing, aboutNew }: ComparedProps) {
  const { t } = useTranslation()
  const id = useId()
  const [rows, setRows] = useKeptMost('compared', ROWS)
  const [changed, added] = useMemo(() => [changedIn(compared), newIn(compared)], [compared])
  const all = [...changed, ...added]
  const same = compared.entries.filter(({ becomes }) => becomes === 'unchanged').length
  const out = compared.entries.filter(({ becomes }) => becomes === 'stayRemoved').length
  const titleAt = useMemo(() => new Map(compared.entries.map(({ at, title }) => [at, title])), [compared])
  const shown = all.slice(0, rows)
  const lists = [
    { name: 'changed', count: changed.length, entries: shown.filter(({ becomes }) => becomes !== 'added') },
    { name: 'new', count: added.length, entries: shown.filter(({ becomes }) => becomes === 'added') },
  ] as const
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-service-compared={all.length}>
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('studio.map.service.compared.title')}</h2>
      {all.length === 0 && gone.length === 0 && <p className="flex items-start gap-2" data-service-same=""><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />{nothing ?? t('studio.map.service.compared.nothing')}</p>}
      {all.length > 0 && <p className="text-label">{t('studio.map.service.compared.about')}</p>}
      {lists.map(({ name, count, entries }) => count > 0 && entries.length > 0 && (
        <div key={name} className="flex min-w-0 flex-col gap-2" data-compared-list={name}>
          <h3 className="text-label font-semibold">{t(`studio.map.service.compared.${name}`, { count, number: formatNumber(count) })}</h3>
          <ul role="list" className="flex min-w-0 flex-col gap-2">
            {entries.map((entry) => <Line key={entry.at} entry={entry} content={finds[entry.at]?.content ?? {}} brings={entry.brings.flatMap((at) => titleAt.get(at) ?? [])} href={entry.state === null ? null : hrefOf(entry)} busy={busy} isTaking={takingOne === entry.at} onTake={() => onTake(entry)} about={(entry.becomes === 'added' && aboutNew?.(entry, finds[entry.at]?.content ?? {})) || null} />)}
          </ul>
        </div>
      ))}
      {all.length > rows && <MoreButton reading={false} onMore={() => setRows(rows + ROWS)} className="self-start" data-more-compared="">{t('studio.map.service.compared.more', { number: formatNumber(all.length - rows), count: all.length - rows })}</MoreButton>}
      {gone.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2" data-compared-list="gone">
          <h3 className="text-label font-semibold">{t('studio.map.service.compared.gone', { count: gone.length, number: formatNumber(gone.length) })}</h3>
          <p className="text-label-sm text-secondary">{t('studio.map.service.compared.goneAbout')}</p>
          <ul role="list" className="flex min-w-0 flex-col gap-1.5">
            {gone.map((one) => (
              <li key={keyText(one)} className="min-w-0 wrap-anywhere" data-gone={keyText(one)}>
                {kindWord(t, one.kind)} <ShellLink href={hrefOf(one)} className={LINK}><bdi>{entryName(one)}</bdi></ShellLink> <span dir="ltr" className="text-label-sm text-secondary">{one.place}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(same > 0 || out > 0) && (
        <p className="text-label-sm text-secondary" data-compared-same={same} data-compared-out={out}>
          {same > 0 && t('studio.map.service.compared.same', { count: same, number: formatNumber(same) })}{same > 0 && out > 0 && ' '}{out > 0 && t('studio.map.service.compared.stayRemoved', { count: out, number: formatNumber(out) })}
        </p>
      )}
      {all.length > 1 && <div><PrimaryButton disabled={busy} onClick={() => onTake(null)} data-take-all={all.length}>{t('studio.map.service.compared.takeAll', { count: all.length, number: formatNumber(all.length) })}</PrimaryButton></div>}
    </section>
  )
}

function Line({ entry, content, brings, href, busy, isTaking, onTake, about }: { entry: One; content: Readonly<Record<string, unknown>>; brings: readonly string[]; href: string | null; busy: boolean; isTaking: boolean; onTake(): void; about: string | null }) {
  const { t } = useTranslation()
  const { kind, becomes, changes, title } = entry
  const Icon = KIND_ICON[kind]
  const name = entryName(entry)
  const lines = useMemo(() => (changes.length === 0 ? [] : changeLines(t, kind, withSide(content, changes, 'before'), withSide(content, changes, 'after'))), [t, kind, content, changes])
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-3" data-compared={keyText(entry)} data-becomes={becomes}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 basis-56 wrap-anywhere">
          <Icon aria-hidden="true" className="me-1.5 inline size-4 align-[-0.1875rem] text-secondary" /><span className="text-label-sm text-secondary">{kindWord(t, kind)}</span>{' '}
          {href === null ? <bdi className="font-medium">{written(title)}</bdi> : <ShellLink href={href} className={LINK}><bdi>{name}</bdi></ShellLink>}
          {about !== null && <span dir="auto" className="mt-1 block text-label-sm text-secondary" data-about-new="">{about}</span>}
          {becomes === 'proposed' && <span className="mt-1 block text-label-sm text-secondary">{t('studio.map.service.compared.proposed')}</span>}
          {brings.length > 0 && <span className="mt-1 block text-label-sm text-secondary" data-brings={brings.length}>{t('studio.map.service.compared.brings', { names: brings.map((one) => written(one)).join(', ') })}</span>}
        </p>
        <SecondaryButton disabled={busy} onClick={onTake} aria-label={t('studio.map.service.compared.takeOne', { title: name })} data-take-over="">{t(isTaking ? 'studio.map.service.compared.taking' : 'studio.map.service.compared.take')}</SecondaryButton>
      </div>
      {becomes !== 'added' && lines.length > 0 && <div className="text-label-sm"><Changes lines={lines} /></div>}
    </li>
  )
}
