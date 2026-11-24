/**
 * The document chrome every artifact view shares (ART-12, #245): type icon, title, byline (who made it and
 * when) and an optional one-line summary. Used by the viewer, the side panel, gallery previews and exports,
 * in light and dark, drawn with the `--art-*` tokens only.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import {
  AppWindow,
  BarChart3,
  Code,
  FileCode,
  FileText,
  LayoutDashboard,
  Palette,
  PenLine,
  PenTool,
  Presentation,
  Table,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import type { ArtifactType } from '@nexgile/core'
import type { ArtifactTheme } from '@nexgile/shared/artifacts/design-tokens'
import { useArtifactTheme } from './artifact-theme'

/** What the chrome can stand above: every artifact type, and today's Pages. */
export type ArtifactChromeType = ArtifactType | 'page'

export type ArtifactChromeAuthor = { kind: 'agent' } | { kind: 'person'; name: string }

export const ARTIFACT_TYPE_ICONS: Record<ArtifactChromeType, LucideIcon> = {
  doc: FileText,
  code: FileCode,
  html: Code,
  svg: PenTool,
  mermaid: Workflow,
  slides: Presentation,
  design: Palette,
  sheet: Table,
  data: BarChart3,
  whiteboard: PenLine,
  app: AppWindow,
  page: LayoutDashboard,
}

const TYPE_LABEL_KEYS: Record<ArtifactChromeType, string> = {
  doc: 'artifacts.type.doc',
  code: 'artifacts.type.code',
  html: 'artifacts.type.html',
  svg: 'artifacts.type.svg',
  mermaid: 'artifacts.type.mermaid',
  slides: 'artifacts.type.slides',
  design: 'artifacts.type.design',
  sheet: 'artifacts.type.sheet',
  data: 'artifacts.type.data',
  whiteboard: 'artifacts.type.whiteboard',
  app: 'artifacts.type.app',
  page: 'artifacts.type.page',
}

export interface ArtifactChromeProps {
  type: ArtifactChromeType
  title: string
  author: ArtifactChromeAuthor
  /** When it was made or last changed. */
  date: Date | number | string
  /** One line saying what it is. */
  summary?: string
  theme: ArtifactTheme
  /** Buttons at the end (theme toggle, export, …). */
  actions?: React.ReactNode
  headingLevel?: 1 | 2 | 3
  className?: string
}

/** The date as the reader's locale writes it, e.g. "19 Nov 2026". */
export function formatArtifactDate(date: Date | number | string, locale?: string): string {
  const value = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(value.getTime())) return ''
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(value)
}

export function ArtifactChrome({ type, title, author, date, summary, theme, actions, headingLevel = 2, className }: ArtifactChromeProps) {
  const { t, i18n } = useTranslation()
  useArtifactTheme()
  const Icon = ARTIFACT_TYPE_ICONS[type]
  const Heading = `h${headingLevel}` as 'h1' | 'h2' | 'h3'
  const who = author.kind === 'agent' ? t('artifacts.chrome.agentAuthor') : author.name
  const when = formatArtifactDate(date, i18n?.language)
  const iso = (() => {
    const value = date instanceof Date ? date : new Date(date)
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString()
  })()
  return (
    <header
      className={['art-chrome', 'art-fade-in', className].filter(Boolean).join(' ')}
      data-art-theme={theme}
      data-art-type={type}
      data-testid="artifact-chrome"
    >
      <span className="art-chrome-icon" role="img" aria-label={t(TYPE_LABEL_KEYS[type])}>
        <Icon aria-hidden />
      </span>
      <div className="art-chrome-text">
        <Heading className="art-chrome-title">{title}</Heading>
        <p className="art-chrome-byline">
          {who}
          {when && (
            <>
              {' · '}
              <time dateTime={iso}>{when}</time>
            </>
          )}
        </p>
        {summary && <p className="art-chrome-summary">{summary}</p>}
      </div>
      {actions && <div className="art-chrome-actions">{actions}</div>}
    </header>
  )
}
