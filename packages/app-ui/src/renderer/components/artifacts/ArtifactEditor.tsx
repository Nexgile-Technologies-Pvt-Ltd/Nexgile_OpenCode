/**
 * The person edits an artifact in place (ART-39, #272), in the viewer and the side panel.
 *
 * - `doc`: the rich Markdown editor (tables, lists, code, links, images; a Mermaid fence stays a
 *   code block of its source). The editor writes Markdown in its own style, so the text saved
 *   keeps every block the person did not touch byte for byte (`preserveUntouchedBlocks`).
 * - `code`, `html`, `svg`, `mermaid`: the source in Monaco, and for the drawn types the type's own
 *   renderer beside it (below it in the panel), drawing the text a moment after it is typed.
 *
 * The editor only reports the text; the viewer keeps the draft, saves and handles conflicts.
 */
import * as React from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { useTranslation } from 'react-i18next'
import { preserveUntouchedBlocks, LoadingIndicator } from '@nexgile/ui'
import type { ArtifactRendererProps } from '@nexgile/ui/artifacts/registry'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { cn } from '@/lib/utils'
import { artifactEditorKind, sourceEditorHasPreview } from './artifact-edit-model'

const ArtifactSourceEditor = lazyPart(() => import('./ArtifactSourceEditor'))
// The rich editor and its stylesheet load when a document is first edited, not with the window (FND-02)
const TiptapMarkdownEditor = lazyPart(() =>
  import('@nexgile/ui/markdown/editor').then((m) => ({ default: m.TiptapMarkdownEditor })),
)

/** How long after the last keystroke the preview draws the source again. */
const PREVIEW_DELAY_MS = 400

export interface ArtifactEditorProps {
  workspaceId: string
  artifact: ArtifactConfig
  /** The base version, handed to the preview renderer */
  version: ArtifactVersion
  /**
   * The text the editor starts from, read once when it mounts (later values are ignored; the
   * viewer mounts it again, with a new key, to replace the text). Passing the edit's text now
   * lets the editor mount again anywhere (fullscreen) without losing what was typed.
   */
  start: string
  /** Read once when it mounts, too: the keyboard goes into the editor */
  takesKeyboard?: boolean
  theme: 'light' | 'dark'
  isDark: boolean
  surface: 'viewer' | 'panel'
  Renderer?: React.ComponentType<ArtifactRendererProps>
  onChange: (text: string) => void
}

export function ArtifactEditor(props: ArtifactEditorProps) {
  const [start] = React.useState(props.start)
  const kind = artifactEditorKind(props.artifact.type)
  if (kind === 'doc') return <DocEditor {...props} start={start} />
  if (kind === 'source') return <SourceEditor {...props} start={start} />
  return null
}

function DocEditor({ artifact, start, takesKeyboard, theme, onChange }: ArtifactEditorProps) {
  const { t } = useTranslation()
  // What the editor writes for `start` before any edit: blocks of the edited text equal to one of
  // these are the person's untouched blocks, written back from `start` as they were.
  const normalized = React.useRef<string | null>(null)
  const onReady = React.useCallback((markdown: string) => { normalized.current = markdown }, [])
  const onUpdate = React.useCallback((markdown: string) => {
    onChange(preserveUntouchedBlocks(start, normalized.current ?? markdown, markdown))
  }, [start, onChange])
  // A new document is one line high: a press on the empty paper below the text goes to its end, as on any page
  const onPaperPress = (event: React.MouseEvent<HTMLDivElement>) => {
    const text = event.currentTarget.querySelector<HTMLElement>('.tiptap[contenteditable="true"]')
    if (event.button !== 0 || !text || !(event.target as Node).contains(text)) return
    if (event.clientY <= text.getBoundingClientRect().bottom) return
    event.preventDefault()
    text.focus()
    const selection = window.getSelection()
    selection?.selectAllChildren(text)
    selection?.collapseToEnd()
  }
  return (
    <div className={cn('artifact-doc min-h-full cursor-text', theme === 'dark' && 'dark')} onMouseDown={onPaperPress} data-testid="artifact-doc-editor" aria-label={t('artifacts.edit.editorLabel', { name: artifact.name })} role="group">
      <div className="artifact-doc-layout">
        <article className="artifact-doc-paper">
          <div className="artifact-doc-body">
            <React.Suspense fallback={<div className="flex min-h-[320px] items-center justify-center"><LoadingIndicator label={t('common.loading')} /></div>}>
              <TiptapMarkdownEditor
                content={start}
                onUpdate={onUpdate}
                onReady={onReady}
                markdownEngine="official"
                tables
                autoFocus={takesKeyboard}
                placeholder={t('artifacts.edit.placeholder')}
                className="artifact-doc-editor min-h-[320px] focus:outline-none"
              />
            </React.Suspense>
          </div>
        </article>
      </div>
    </div>
  )
}

function SourceEditor({ workspaceId, artifact, version, start, takesKeyboard, theme, isDark, surface, Renderer, onChange }: ArtifactEditorProps) {
  const { t } = useTranslation()
  const [preview, setPreview] = React.useState(start)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const change = React.useCallback((text: string) => {
    onChange(text)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setPreview(text), PREVIEW_DELAY_MS)
  }, [onChange])
  const withPreview = sourceEditorHasPreview(artifact.type) && Renderer
  const stacked = surface === 'panel'

  const editor = (
    <div className="min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-background">
      <React.Suspense fallback={<div className="flex h-full items-center justify-center"><LoadingIndicator label={t('common.loading')} /></div>}>
        <ArtifactSourceEditor
          initial={start}
          type={artifact.type}
          language={artifact.language}
          isDark={isDark}
          label={t('artifacts.edit.sourceLabel', { name: artifact.name })}
          autoFocus={takesKeyboard}
          onChange={change}
        />
      </React.Suspense>
    </div>
  )
  if (!withPreview) return <div className="flex h-full min-h-0 flex-col" data-testid="artifact-code-editor">{editor}</div>
  return (
    <div className={cn('flex h-full min-h-0 gap-2', stacked ? 'flex-col' : 'flex-row')} data-testid="artifact-code-editor">
      {editor}
      <section
        aria-label={t('artifacts.edit.previewLabel')}
        className="artifact-paper min-h-0 min-w-0 flex-1 overflow-auto rounded-lg bg-[var(--art-paper)] text-[var(--art-ink)] shadow-elev-1"
        data-art-theme={theme}
        data-testid="artifact-edit-preview"
      >
        <Renderer
          workspaceId={workspaceId}
          artifact={artifact}
          version={version}
          content={preview}
          theme={theme}
          zoom="fit"
          surface={surface}
          isLatest={false}
        />
      </section>
    </div>
  )
}
