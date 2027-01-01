/** The drawing of boxes and arrows that are no row. It comes with the drawing library, when a page has one. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { renderInlineMermaidSvg } from '@nexgile/ui/markdown/mermaid-inline-svg'

export default function WikiDrawing({ code, label }: { code: string; label: string }) {
  const { t } = useTranslation()
  const svg = useMemo(() => {
    try {
      return renderInlineMermaidSvg(code)
    } catch {
      return ''
    }
  }, [code])
  if (svg === '') return <p className="p-3 text-label-sm text-secondary">{t('web.wiki.picture.notDrawn')}</p>
  // renderInlineMermaidSvg cleans the picture with DOMPurify (packages/ui/src/__tests__/html-sinks.test.ts names this place)
  // nosemgrep: html-without-sanitiser
  return <div role="img" aria-label={label} className="mx-auto w-max" dangerouslySetInnerHTML={{ __html: svg }} />
}
