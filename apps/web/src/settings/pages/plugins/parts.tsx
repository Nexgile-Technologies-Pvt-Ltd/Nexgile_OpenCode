/** Small parts of the page "Plugins" (CTL-14): what holds for one, everything that it may do, and a place that cannot be read. */
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import type { OrgPluginProblem, PluginBrings, PluginChanges } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../../format'
import { bringsGroups, PLACE_PROBLEM_KEYS, type Standing, STANDING_KEYS, STANDING_TONES } from './model'
import { useDrawnEachMinute } from '../../../shell/use-now'

const PILL = 'inline-block shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-caption font-medium'
/** A link, or a button that looks like one, that stands for itself: a thumb hits it. */
export const LINK = 'font-medium text-accent underline underline-offset-4 max-sm:inline-flex max-sm:min-h-10 max-sm:min-w-10 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-10 pointer-coarse:min-w-10 pointer-coarse:items-center'
/** A button in a row of a list. */
export const ROW_BUTTON = 'shrink-0 !px-3 max-sm:min-h-11 pointer-coarse:min-h-11'
/** So many entries of a group stand there; a press shows the others. */
const ROWS = 8

export function StandingPill({ standing }: { standing: Standing }) {
  const { t } = useTranslation()
  return <span className={`${PILL} ${STANDING_TONES[standing ?? 'waits']}`} data-plugin-standing={standing ?? 'waits'}>{t(standing ? STANDING_KEYS[standing].name : 'web.settings.plugins.standing.waits')}</span>
}

/** One line with a sign, for what is not as it should be. */
export function Trouble({ children, name }: { children: string; name: string }) {
  return (
    <span className="flex items-start gap-1.5 text-label-sm text-destructive wrap-anywhere" data-plugin-trouble={name}>
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span className="min-w-0">{children}</span>
    </span>
  )
}

/** Since when a place cannot be read, why, and what was said there. */
export function PlaceProblem({ problem }: { problem: OrgPluginProblem }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  return <Trouble name={problem.code}>{`${t(PLACE_PROBLEM_KEYS[problem.code], { when: formatRelative(problem.at) })}${problem.words ? ` ${t('web.settings.plugins.place.said', { words: problem.words })}` : ''}`}</Trouble>
}

/** Everything that it may do, read from its files: each group with its entries, as code. */
export function Brings({ brings, name }: { brings: PluginBrings; name: string }) {
  const { t } = useTranslation()
  const groups = bringsGroups(brings, t)
  if (groups.length === 0 && !brings.instructs) return <p className="text-label-sm text-secondary" data-brings={name}>{t('web.settings.plugins.brings.nothing')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3" data-brings={name}>
      {brings.instructs && <p className="text-label-sm">{t('web.settings.plugins.group.instructs')}</p>}
      {groups.map(({ key, title, rows }) => (
        <section key={key} className="flex min-w-0 flex-col gap-1" data-brings-group={key}>
          <h4 className="text-label-sm font-medium">{title} <span className="font-normal text-secondary">{formatNumber(rows.length)}</span></h4>
          <Rows rows={rows.slice(0, ROWS)} />
          {rows.length > ROWS && (
            <details className="min-w-0">
              <summary className="w-fit cursor-pointer rounded text-label-sm text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('web.settings.plugins.group.more', { count: rows.length - ROWS, number: formatNumber(rows.length - ROWS) })}</summary>
              <div className="pt-1"><Rows rows={rows.slice(ROWS)} /></div>
            </details>
          )}
        </section>
      ))}
      {brings.more > 0 && <p className="text-label-sm text-secondary">{t('web.settings.plugins.group.leftOut', { count: brings.more, number: formatNumber(brings.more) })}</p>}
    </div>
  )
}
function Rows({ rows }: { rows: ReadonlyArray<{ text: string; about?: string }> }) {
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-sunken">
      {rows.map(({ text, about }, i) => (
        <li key={i} className="flex min-w-0 flex-col px-3 py-1.5 text-label-sm">
          <code dir="ltr" className="font-mono text-caption wrap-anywhere">{text}</code>
          {about && <bdi className="text-caption text-secondary wrap-anywhere">{about}</bdi>}
        </li>
      ))}
    </ul>
  )
}

/** What one version has that the other has not, with all of it. */
export function Changes({ changes }: { changes: PluginChanges }) {
  const { t } = useTranslation()
  const hasGone = bringsGroups(changes.gone, t).length > 0 || changes.gone.instructs
  const hasNew = bringsGroups(changes.added, t).length > 0 || changes.added.instructs
  const { added, gone, changed } = changes.files
  return (
    <div className="flex min-w-0 flex-col gap-4" data-plugin-changes="">
      {hasNew && <div className="flex min-w-0 flex-col gap-2"><h3 className="text-label font-semibold">{t('web.settings.plugins.changes.newTitle')}</h3><Brings brings={changes.added} name="added" /></div>}
      {hasGone && <div className="flex min-w-0 flex-col gap-2"><h3 className="text-label font-semibold">{t('web.settings.plugins.changes.goneTitle')}</h3><Brings brings={changes.gone} name="gone" /></div>}
      {!hasNew && !hasGone && <p className="text-label-sm">{t('web.settings.plugins.changes.nothingElse')}</p>}
      <p className="text-label-sm text-secondary">{t('web.settings.plugins.changes.files', { added: formatNumber(added), gone: formatNumber(gone), changed: formatNumber(changed) })}</p>
    </div>
  )
}
