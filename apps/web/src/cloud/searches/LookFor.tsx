/** What a repository is searched for: each kind with its switch, what is open of it, when it begins by itself, and a button for now. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeSearchKind, RepositoryCodeSearches } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, LINK } from '../looks'
import { KIND_NOT_READY_KEYS } from './problems'
import { isAtWork, type OneKind } from './use-searches'
import { foundWords, isPlanned, KIND_KEYS, plannedWords } from './words'

function Kind({ kind, of, busy, findingsHref, searchHref, onPlanned, onSettings, onStart }: { kind: OneKind; of: RepositoryCodeSearches; busy: boolean; findingsHref: string; searchHref: string | null; onPlanned(isOn: boolean): void; onSettings(): void; onStart(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { settings, latest, notReady } = kind
  const isOn = isPlanned(settings)
  const works = latest !== null && isAtWork(latest)
  const found = foundWords(t, kind)
  const why = notReady && t(KIND_NOT_READY_KEYS[notReady])
  return (
    <li className="flex min-w-0 items-start gap-3 border-b border-border py-2.5" data-kind={kind.search}>
      <span className="mt-0.5 flex"><SettingsSwitch checked={isOn} disabled={busy || !of.mayManage || (notReady !== null && !isOn)} aria-labelledby={`${id}-name`} aria-describedby={`${id}-planned`} onChange={({ target }) => onPlanned(target.checked)} data-planned="" /></span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
        <span id={`${id}-name`} className="text-label font-medium">{t(KIND_KEYS[kind.search].name)}</span>
        {found !== null && (kind.open!.findings > 0
          ? <ShellLink href={findingsHref} aria-describedby={`${id}-name`} className={`${LINK} inline-flex min-h-6 items-center wrap-anywhere`} data-found={kind.open!.findings}>{found}</ShellLink>
          : <span className="text-label-sm text-secondary wrap-anywhere" data-found="0">{found}</span>)}
        <span id={`${id}-planned`} className="text-label-sm text-secondary wrap-anywhere">{plannedWords(t, settings, kind.search)}{settings.nextAt && <span className="block" data-next-at={settings.nextAt}>{t('web.searches.planned.next', { when: formatDateTime(settings.nextAt) })}</span>}</span>
        {works && (searchHref
          ? <ShellLink href={searchHref} aria-describedby={`${id}-name`} className={`${LINK} inline-flex min-h-6 items-center`} data-works-now="">{t('web.searches.planned.works')}</ShellLink>
          : <span className="text-label-sm text-secondary" data-works-now="">{t('web.searches.planned.works')}</span>)}
        {why && <span id={`${id}-why`} className="text-label-sm text-secondary wrap-anywhere" data-not-ready={notReady}>{why}</span>}
        {of.mayManage && <button type="button" onClick={onSettings} disabled={busy} aria-haspopup="dialog" aria-label={t('web.searches.settings.of', { kind: t(KIND_KEYS[kind.search].name) })} className={`${LINK} min-h-6`} data-search-settings="">{t('web.searches.settings.button')}</button>}
      </div>
      {of.mayStart && <SecondaryButton onClick={onStart} disabled={busy || works || of.notReady !== null || notReady !== null} aria-haspopup="dialog" aria-label={t('web.searches.start.of', { kind: t(KIND_KEYS[kind.search].name) })} aria-describedby={why ? `${id}-why` : undefined} data-start="">{t('web.searches.start.short')}</SecondaryButton>}
    </li>
  )
}

export function LookFor({ of, busy, isOther, shownId, findingsHrefOf, searchHrefOf, onPlanned, onSettings, onStart, children }: {
  of: RepositoryCodeSearches
  busy: boolean
  isOther: boolean
  /** The search that stands beside it: no link leads to it. */
  shownId: string | null
  findingsHrefOf(search: CodeSearchKind): string
  searchHrefOf(searchId: string): string
  onPlanned(kind: OneKind, isOn: boolean): void
  onSettings(kind: OneKind): void
  onStart(kind: OneKind): void
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="look-for" className={`${CARD} flex flex-col p-4 ${isOther ? 'opacity-60' : ''}`} data-look-for="">
      <h2 id="look-for" className="mb-1 text-label-lg font-semibold">{t('web.searches.lookFor')}</h2>
      <ul role="list" className="flex flex-col">
        {of.searches.map((kind) => (
          <Kind
            key={kind.search} kind={kind} of={of} busy={busy || isOther} findingsHref={findingsHrefOf(kind.search)} searchHref={kind.latest && kind.latest.id !== shownId ? searchHrefOf(kind.latest.id) : null}
            onPlanned={(isOn) => onPlanned(kind, isOn)} onSettings={() => onSettings(kind)} onStart={() => onStart(kind)}
          />
        ))}
      </ul>
      {children}
    </section>
  )
}
