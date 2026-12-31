/**
 * A `doc` artifact (ART-17, #250): GFM Markdown drawn as a paper page, the way Claude's
 * Docs open. A title, a byline with the date and who wrote it, then the body in a reading
 * column of 640 to 720 px, with Mermaid, KaTeX, `datatable` and the other inline visual
 * fences drawn inside. A contents list from the headings sits beside the page on a wide
 * view and folds into a menu on a narrow one; every heading has an anchor; it prints as a
 * clean document.
 *
 * The viewer (ART-16) owns Copy (the raw Markdown) and Download (`<name>.md`); this only
 * draws `content`.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { textDirection } from '@nexgile/shared/artifacts/text-direction'
import { usePlatform } from '../../../context/PlatformContext'
import { ShikiThemeProvider } from '../../../context/ShikiThemeContext'
import { cn } from '../../../lib/utils'
import { slideThere } from '../../../motion/reduced'
import { ensureArtifactFonts, useArtifactTheme } from '../artifact-theme'
import { DataInPictureContext } from '../../data-answer/actions'
import { Markdown } from '../../markdown/Markdown'
import { DOC_HEADING_PREFIX, contentsEntries, extractDocContents, type DocHeading } from './doc-contents'
import { scrollParent } from './scroll-parent'
import type { ArtifactRendererProps } from './types'
import './artifact-renderers.css'

/** The id of the doc's title, the first stop of the contents list. */
export const DOC_TITLE_ID = `${DOC_HEADING_PREFIX}title`

/** The version's date, written out ("19 November 2026"), and as ISO for `<time>`; empty when unreadable. */
function docDate(when: number | string, language: string): { text: string; iso: string } {
  const date = new Date(when)
  if (Number.isNaN(date.getTime())) return { text: '', iso: '' }
  return { text: new Intl.DateTimeFormat(language || undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(date), iso: date.toISOString() }
}

/** Scrolls to a heading of this doc and moves focus there, so a keyboard user lands on it too. */
function goToHeading(root: HTMLElement | null, id: string): boolean {
  const target = root?.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`)
  if (!target) return false
  target.scrollIntoView({ block: 'start', behavior: slideThere() })
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  target.focus({ preventScroll: true })
  return true
}

/** The last heading above the top fifth of the preview, or the final heading at the bottom. */
function useCurrentHeading(root: React.RefObject<HTMLElement | null>, ids: readonly string[]): string | undefined {
  const [current, setCurrent] = React.useState<string | undefined>(ids[0])
  React.useEffect(() => {
    const element = root.current
    if (!element || ids.length === 0) return
    const targets = ids.map(id => element.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`)).filter((el): el is HTMLElement => !!el)
    const parent = scrollParent(element)
    const scroller = parent ?? document.scrollingElement
    const scrollTarget = parent ?? window
    let frame: number | undefined
    const updateCurrent = () => {
      frame = undefined
      const atBottom = scroller && scroller.scrollTop > 0 && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2
      const threshold = (parent?.getBoundingClientRect().top ?? 0) + (parent?.clientHeight ?? window.innerHeight) * 0.2
      const last = atBottom ? ids[ids.length - 1] : [...targets].reverse().find(target => target.getBoundingClientRect().top <= threshold)?.id
      setCurrent(last ?? ids[0])
    }
    const scheduleUpdate = () => {
      if (frame === undefined) frame = requestAnimationFrame(updateCurrent)
    }
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(scheduleUpdate)
    observer?.observe(element)
    if (parent) observer?.observe(parent)
    scrollTarget.addEventListener('scroll', scheduleUpdate, { passive: true })
    window.addEventListener('resize', scheduleUpdate)
    updateCurrent()
    return () => {
      observer?.disconnect()
      scrollTarget.removeEventListener('scroll', scheduleUpdate)
      window.removeEventListener('resize', scheduleUpdate)
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [root, ids])
  return current
}

function ContentsList({ entries, current, onGo, className, labelId }: {
  entries: readonly DocHeading[]
  current?: string
  onGo: (id: string) => void
  className?: string
  labelId?: string
}) {
  const top = Math.min(...entries.map(entry => entry.depth))
  return (
    <ol className={cn('artifact-doc-contents-list', className)} aria-labelledby={labelId}>
      {entries.map(entry => (
        <li key={entry.id} data-depth={entry.depth - top}>
          <a
            href={`#${entry.id}`}
            aria-current={entry.id === current ? 'location' : undefined}
            onClick={event => {
              event.preventDefault()
              onGo(entry.id)
            }}
          >
            {entry.text}
          </a>
        </li>
      ))}
    </ol>
  )
}

export function DocArtifactRenderer({ artifact, version, content, theme, surface }: ArtifactRendererProps) {
  const { t, i18n } = useTranslation()
  useArtifactTheme()
  // The kit faces the tokens name (Fraunces, IBM Plex Sans and Mono); the system fallbacks elsewhere
  React.useEffect(() => ensureArtifactFonts(), [])
  const { onOpenUrl, onOpenFile } = usePlatform()
  const rootRef = React.useRef<HTMLDivElement>(null)
  const doc = React.useMemo(() => extractDocContents(content), [content])
  // An Arabic or Hebrew document reads from the right: its sentences, lists, tables and contents
  const dir = React.useMemo(() => textDirection(content), [content])
  const entries = React.useMemo(() => contentsEntries(doc.headings), [doc.headings])
  const ids = React.useMemo(() => entries.map(entry => entry.id), [entries])
  const current = useCurrentHeading(rootRef, ids)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const showContents = surface !== 'card' && entries.length >= 2

  const go = React.useCallback((id: string) => {
    setMenuOpen(false)
    goToHeading(rootRef.current, id)
  }, [])

  // `[see the risks](#risks)` written in the doc: the heading's id carries the doc prefix.
  const onClickCapture = React.useCallback((event: React.MouseEvent) => {
    const anchor = (event.target as HTMLElement).closest?.('a')
    const href = anchor?.getAttribute('href')
    if (!anchor || !href?.startsWith('#') || anchor.closest('.artifact-doc-contents-list')) return
    const slug = decodeURIComponent(href.slice(1))
    event.preventDefault()
    event.stopPropagation()
    if (!goToHeading(rootRef.current, slug.startsWith(DOC_HEADING_PREFIX) ? slug : `${DOC_HEADING_PREFIX}${slug}`)) goToHeading(rootRef.current, slug)
  }, [])

  const title = doc.title ?? artifact.name
  const date = docDate(version.createdAt, i18n.language)
  const author = version.author === 'user' ? (version.person ? t('artifacts.doc.byName', { name: version.person.name }) : t('artifacts.doc.byYou')) : t('artifacts.doc.byAgent')

  return (
    <div
      ref={rootRef}
      className={cn('artifact-doc', theme === 'dark' && 'dark')}
      data-artifact-doc=""
      data-art-theme={theme}
      data-surface={surface}
      data-theme={theme}
      dir={dir}
    >
      <div className={cn('artifact-doc-layout', showContents && 'has-contents')}>
        <article className="artifact-doc-paper" aria-labelledby={DOC_TITLE_ID} onClickCapture={onClickCapture}>
          <header className="artifact-doc-header">
            <h1 id={DOC_TITLE_ID} tabIndex={-1}>{title}</h1>
            <p className="artifact-doc-byline">
              {date.text && <time dateTime={date.iso}>{date.text}</time>}
              {date.text && <span aria-hidden="true"> · </span>}
              <span>{author}</span>
              {version.n > 1 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>{t('artifacts.doc.version', { n: version.n })}</span>
                </>
              )}
            </p>
          </header>

          {showContents && (
            <nav className="artifact-doc-contents-menu" aria-label={t('artifacts.doc.contents')}>
              <button
                type="button"
                aria-expanded={menuOpen}
                aria-controls="artifact-doc-contents-menu-list"
                onClick={() => setMenuOpen(open => !open)}
              >
                {t('artifacts.doc.contents')}
              </button>
              <div id="artifact-doc-contents-menu-list" hidden={!menuOpen}>
                <ContentsList entries={entries} current={current} onGo={go} />
              </div>
            </nav>
          )}

          <div className="artifact-doc-body">
            {/* Code blocks in the artifact's theme, not the app's */}
            <ShikiThemeProvider shikiTheme={theme === 'dark' ? 'github-dark' : 'github-light'}>
              <DataInPictureContext.Provider value={surface === 'card'}>
                <Markdown
                  mode="full"
                  headingIdPrefix={DOC_HEADING_PREFIX}
                  showMermaidErrors
                  hideFirstMermaidExpand={false}
                  onUrlClick={onOpenUrl}
                  onFileClick={onOpenFile}
                >
                  {doc.body}
                </Markdown>
              </DataInPictureContext.Provider>
            </ShikiThemeProvider>
          </div>
        </article>

        {showContents && (
          <nav className="artifact-doc-contents" aria-labelledby="artifact-doc-contents-label">
            <p id="artifact-doc-contents-label" className="artifact-doc-contents-label">{t('artifacts.doc.contents')}</p>
            <ContentsList entries={entries} current={current} onGo={go} labelId="artifact-doc-contents-label" />
          </nav>
        )}
      </div>
    </div>
  )
}
