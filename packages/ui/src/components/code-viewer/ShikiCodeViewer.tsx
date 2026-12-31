/**
 * ShikiCodeViewer - Read-only code viewer using Shiki syntax highlighting
 *
 * Platform-agnostic component for displaying code with:
 * - Line numbers
 * - Syntax highlighting via Shiki
 * - Light/dark theme support
 * - Scrollable with custom scrollbar styling
 *
 * A long file is drawn in blocks by `LongCode`.
 */

import * as React from 'react'
import { useState, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { codeToHtml, bundledLanguages, type BundledLanguage } from 'shiki'
import { readableCodeColors } from '../../lib/code-colors'
import { codeSurfaces, useCodeLook } from '../../lib/code-surface'
import { cn } from '../../lib/utils'
import { getLanguageFromPath } from './language-map'
import { LongCode, MAX_SHOWN_LINE, MAX_SHOWN_LINES, isLongCode, shownLines } from './LongCode'

export interface ShikiCodeViewerProps {
  /** The code content to display */
  code: string
  /** Language for syntax highlighting (auto-detected from filePath if not provided) */
  language?: string
  /** File path - used for language detection if language not specified */
  filePath?: string
  /** Starting line number (default: 1) */
  startLine?: number
  /** The line to open at, marked and scrolled into view; with `focusEndLine`, up to that one */
  focusLine?: number
  focusEndLine?: number
  /** Theme mode */
  theme?: 'light' | 'dark'
  /** Shiki theme name (e.g., 'github-dark', 'dracula'). Defaults to github-dark/github-light based on theme mode */
  shikiTheme?: string
  /** Callback when ready */
  onReady?: () => void
  /** Additional class names */
  className?: string
}

// Map common extensions to Shiki language names
const LANGUAGE_ALIASES: Record<string, BundledLanguage> = {
  'js': 'javascript',
  'ts': 'typescript',
  'py': 'python',
  'sh': 'bash',
  'zsh': 'bash',
  'yml': 'yaml',
  'rb': 'ruby',
  'rs': 'rust',
  'kt': 'kotlin',
  'objective-c': 'objc',
  'objc': 'objc',
}

function isValidLanguage(lang: string): lang is BundledLanguage {
  const normalized = LANGUAGE_ALIASES[lang] || lang
  return normalized in bundledLanguages
}

/**
 * ShikiCodeViewer - Syntax highlighted code viewer with line numbers
 */
export function ShikiCodeViewer({
  code,
  language,
  filePath,
  startLine = 1,
  focusLine,
  focusEndLine,
  theme = 'light',
  shikiTheme,
  onReady,
  className,
}: ShikiCodeViewerProps) {
  const { t, i18n } = useTranslation()
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const hasCalledReady = useRef(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const markRef = useRef<HTMLDivElement>(null)
  const look = useCodeLook()

  // Resolve language from props or file path
  const resolvedLang = useMemo(() => {
    const lang = language || (filePath ? getLanguageFromPath(filePath) : 'text')
    const lowered = lang.toLowerCase()
    return LANGUAGE_ALIASES[lowered] || lowered
  }, [language, filePath])

  // Split code into lines for line numbers
  const lines = useMemo(() => code.split('\n'), [code])
  const long = isLongCode(code, lines.length)
  const drawn = useMemo(() => shownLines(long ? lines : []), [long, lines])

  // The lines a link points at: marked across the gutter and the code, and in view once the code is there. A line past
  // the end of the file is nowhere
  const focusFrom = focusLine !== undefined && focusLine >= startLine && focusLine - startLine < (long ? drawn.lines : lines).length ? focusLine - startLine : -1
  const focusTo = focusFrom < 0 ? -1 : Math.min(Math.max((focusEndLine ?? 0) - startLine, focusFrom), (long ? drawn.lines : lines).length - 1)
  const marked = focusFrom >= 0

  // Highlight code with Shiki
  useEffect(() => {
    if (long) return
    let cancelled = false

    async function highlight() {
      // Use provided shikiTheme or fall back to github theme based on mode
      const resolvedShikiTheme = shikiTheme || (theme === 'dark' ? 'github-dark' : 'github-light')
      const lang = isValidLanguage(resolvedLang) ? resolvedLang : 'text'
      // Not before the next turn: when the theme was switched, the page has its new colours only then
      await Promise.resolve()
      if (cancelled) return

      try {
        const html = await codeToHtml(code, {
          lang,
          theme: resolvedShikiTheme,
          colorReplacements: await readableCodeColors(resolvedShikiTheme, codeSurfaces([rootRef.current, markRef.current])),
        })

        if (!cancelled) {
          setHighlighted(html)
          setIsLoading(false)

          // Call onReady once
          if (!hasCalledReady.current && onReady) {
            hasCalledReady.current = true
            requestAnimationFrame(() => onReady())
          }
        }
      } catch (error) {
        console.warn(`Shiki highlighting failed for language "${resolvedLang}":`, error)
        if (!cancelled) {
          setHighlighted(null)
          setIsLoading(false)

          if (!hasCalledReady.current && onReady) {
            hasCalledReady.current = true
            requestAnimationFrame(() => onReady())
          }
        }
      }
    }

    highlight()

    return () => {
      cancelled = true
    }
  }, [code, long, resolvedLang, theme, shikiTheme, look, marked, onReady])

  const focusRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focusFrom >= 0) focusRef.current?.scrollIntoView({ block: focusTo > focusFrom ? 'start' : 'center' })
  }, [focusFrom, focusTo, code, isLoading])

  // Use CSS variables so custom themes are respected
  const backgroundColor = 'var(--background)'
  const lineNumberColor = 'var(--text-tertiary)'
  const borderColor = theme === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)'

  if (long) {
    const count = new Intl.NumberFormat(i18n.language)
    return (
      <div className={cn('h-full w-full overflow-auto', className)} style={{ backgroundColor }}>
        <LongCode
          lines={drawn.lines}
          startLine={startLine}
          focusFrom={focusFrom}
          focusTo={focusTo}
          lang={isValidLanguage(resolvedLang) ? resolvedLang : 'text'}
          shikiTheme={shikiTheme || (theme === 'dark' ? 'github-dark' : 'github-light')}
          lineNumberColor={lineNumberColor}
          borderColor={borderColor}
          backgroundColor={backgroundColor}
          onReady={onReady}
          note={(drawn.cutLines || drawn.cutLine) && (
            <p className="pt-4 text-sm text-foreground/70">
              {drawn.cutLines && `${t('overlay.codeCutLines', { shown: count.format(MAX_SHOWN_LINES), all: count.format(lines.length) })} `}
              {drawn.cutLine && t('overlay.codeCutLine', { limit: count.format(MAX_SHOWN_LINE) })}
            </p>
          )}
        />
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      className={cn('h-full w-full overflow-auto', className)}
      style={{ backgroundColor }}
    >
      <div className="min-h-full flex">
        {/* Line numbers gutter */}
        <div
          className="sticky left-0 shrink-0 select-none text-right pr-4 pt-4 pb-4"
          style={{
            backgroundColor,
            borderRight: `1px solid ${borderColor}`,
            minWidth: '60px',
          }}
        >
          {lines.map((_, index) => (
            <div
              key={index}
              ref={index === focusFrom ? focusRef : undefined}
              aria-current={index === focusFrom ? 'location' : undefined}
              data-focus-line={index >= focusFrom && index <= focusTo ? startLine + index : undefined}
              className={cn('font-mono text-[0.8125rem] leading-[1.6] px-2', index >= focusFrom && index <= focusTo && 'bg-accent/15 font-semibold')}
              style={{ color: index >= focusFrom && index <= focusTo ? 'var(--text-primary)' : lineNumberColor }}
            >
              {startLine + index}
            </div>
          ))}
        </div>

        {/* Code content */}
        <div className="relative flex-1 min-w-0 p-4 overflow-x-auto">
          {focusFrom >= 0 && (
            <div
              ref={markRef}
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bg-accent/15 font-mono text-[0.8125rem]"
              style={{ top: `calc(1rem + ${focusFrom} * 1.6em)`, height: `${(focusTo - focusFrom + 1) * 1.6}em` }}
            />
          )}
          {isLoading || !highlighted ? (
            <pre className="relative font-mono text-[0.8125rem] leading-[1.6] whitespace-pre">
              <code>{code}</code>
            </pre>
          ) : (
            <div
              className={cn(
                'relative font-mono text-[0.8125rem] leading-[1.6]',
                '[&_pre]:!bg-transparent [&_pre]:!m-0 [&_pre]:!p-0 [&_pre]:whitespace-pre',
                '[&_code]:!bg-transparent'
              )}
              style={{ fontFamily: '"JetBrains Mono", monospace' }}
              dangerouslySetInnerHTML={{ __html: highlighted }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
