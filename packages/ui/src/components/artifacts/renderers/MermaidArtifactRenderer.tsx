/**
 * A `mermaid` artifact (ART-18, #251): the diagram, with a Source switch. The diagram takes
 * its colours from the theme's tokens, so it follows the viewer's light or dark theme. A
 * version whose source does not parse (one stored before the check, or imported) shows the
 * parser's message and the source, never a blank block.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ShikiThemeProvider } from '../../../context/ShikiThemeContext'
import { cn } from '../../../lib/utils'
import { useArtifactTheme } from '../artifact-theme'
import { CodeBlock } from '../../markdown/CodeBlock'
import { MarkdownMermaidBlock } from '../../markdown/LazyMarkdownMermaidBlock'
import type { ArtifactRendererProps } from './types'
import './artifact-renderers.css'

export function MermaidArtifactRenderer({ content, theme, surface }: ArtifactRendererProps) {
  const { t } = useTranslation()
  useArtifactTheme()
  const [view, setView] = React.useState<'diagram' | 'source'>('diagram')
  const showBar = surface !== 'card'

  return (
    <div className={cn('artifact-visual', theme === 'dark' && 'dark')} data-artifact-mermaid="" data-art-theme={theme} data-theme={theme} data-view={view}>
      {showBar && (
        <div className="artifact-visual-bar" role="group" aria-label={t('artifacts.mermaid.view')}>
          <button type="button" aria-pressed={view === 'diagram'} onClick={() => setView('diagram')}>{t('artifacts.mermaid.diagram')}</button>
          <button type="button" aria-pressed={view === 'source'} onClick={() => setView('source')}>{t('artifacts.mermaid.source')}</button>
        </div>
      )}
      {view === 'diagram' ? (
        <div className="artifact-visual-diagram">
          <MarkdownMermaidBlock code={content} showError showExpandButton={false} tapToOpen={false} />
        </div>
      ) : (
        <div className="artifact-visual-source">
          <ShikiThemeProvider shikiTheme={theme === 'dark' ? 'github-dark' : 'github-light'}>
            <CodeBlock code={content} language="mermaid" mode="full" />
          </ShikiThemeProvider>
        </div>
      )}
    </div>
  )
}
