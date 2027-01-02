/**
 * What is known of a drawing, in the four tabs beside it (KNW-5, PGE-3): what it draws under Connections, its versions with what
 * changed in each under History. Its comments stand beside the drawing with their marks: the tab Comments leads there.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DrawingDetail, DrawingVersion } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import { uncoverText } from '../editor/document-frame'
import { useVersionTimes } from '../versions/parts'
import { DRAWING_COMMENTS_ID } from './DrawingComments'
import { drawnOf, KIND_KEYS } from './model'

export function DrawingAbout({ drawing, textHref }: { drawing: DrawingDetail; textHref: string | null }) {
  const { t } = useTranslation()
  const drawn = drawnOf(drawing)
  return (
    <section aria-labelledby="about-drawing" className="flex min-w-0 flex-col gap-4 text-label-sm" data-drawing-about="">
      <h2 id="about-drawing" className="text-label font-semibold">{t('specs.drawings.about.title')}</h2>
      <dl className="flex min-w-0 flex-col gap-1">
        <Fact name={t('specs.drawings.about.kind')}>{t(KIND_KEYS[drawing.kind])}</Fact>
        {drawn !== null && <Fact name={t('specs.drawings.about.shows')}>{textHref === null ? <bdi>{drawn}</bdi> : <ShellLink href={textHref} className={SPECS_LINK}><bdi>{drawn}</bdi></ShellLink>}{drawing.requirementTitle && <>{', '}<bdi>{drawing.requirementTitle}</bdi></>}</Fact>}
      </dl>
    </section>
  )
}

export function DrawingVersions({ drawing, version, busy, onSee, onBringBack }: { drawing: DrawingDetail; version: DrawingVersion; busy: boolean; onSee(number: number): void; onBringBack: ((number: number) => void) | null }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="versions-of-drawing" className="flex min-w-0 flex-col gap-3 text-label-sm" data-drawing-versions={drawing.versions.length}>
      <h2 id="versions-of-drawing" className="text-label font-semibold">{t('specs.drawings.versions.title')}</h2>
      <ol className="flex min-w-0 flex-col gap-3">
        {drawing.versions.map((one, i) => <Version key={one.number} version={one} isShown={one.number === version.number} isNewest={i === 0} busy={busy} onSee={onSee} onBringBack={onBringBack} />)}
      </ol>
    </section>
  )
}

/** The tab Comments: they are read where their numbers are, and what lies over the drawing goes. */
export function CommentsAreBeside({ open }: { open: number }) {
  const { t } = useTranslation()
  const go = () => {
    uncoverText()
    focusSoon(() => document.getElementById(DRAWING_COMMENTS_ID))
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-drawing-comments-beside={open}>
      <p>{open === 0 ? t('specs.drawings.comments.besideNone') : t('specs.drawings.comments.beside', { count: open })}</p>
      <SecondaryButton onClick={go}>{t('specs.drawings.comments.go')}</SecondaryButton>
    </div>
  )
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-wrap gap-x-2">
    <dt className="text-foreground/70">{name}</dt>
    <dd className="min-w-0 wrap-anywhere">{children}</dd>
  </div>
)

function Version({ version, isShown, isNewest, busy, onSee, onBringBack }: { version: DrawingVersion; isShown: boolean; isNewest: boolean; busy: boolean; onSee(number: number): void; onBringBack: ((number: number) => void) | null }) {
  const { t, i18n } = useTranslation()
  const { dateTime } = useVersionTimes()
  const number = formatNumber(version.number, { locale: i18n.language || 'en' })
  const person = version.madeBy?.name ?? t('specs.drawings.nobody')
  return (
    <li className="flex min-w-0 flex-col gap-0.5" data-drawing-version-row={version.number}>
      <p className="font-medium">{t('specs.drawings.version', { version: number })}{version.keptAt === null && <span className="font-normal text-foreground/70">{', '}{t('specs.drawings.draft.short')}</span>}</p>
      <p className="text-foreground/70 wrap-anywhere">{t(version.isByAgent ? 'specs.drawings.versions.byAgent' : 'specs.drawings.versions.by', { person, when: dateTime(version.madeAt) })}</p>
      {version.note !== '' && <p className="wrap-anywhere"><bdi>{version.note}</bdi></p>}
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-2">
        {isShown ? <span className="text-foreground/70">{t('specs.drawings.versions.open')}</span> : <button type="button" className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} aria-label={t('specs.drawings.versions.seeOf', { version: number })} onClick={() => onSee(version.number)}>{t('specs.drawings.versions.see')}</button>}
        {onBringBack && !isNewest && version.keptAt !== null && <button type="button" className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} disabled={busy} aria-label={t('specs.drawings.versions.bringBackOf', { version: number })} onClick={() => onBringBack(version.number)}>{t('specs.drawings.versions.bringBack')}</button>}
      </p>
    </li>
  )
}
