/**
 * What is kept here of a connected source's files (SRC-11), a line in the source's row: nothing is said of a source whose
 * files are copied, as most are. Of one that keeps the text only everyone reads that; who may know of all its files also
 * reads both sizes, the text's here and the files' there; until the older copies are deleted, how many bytes of them are left.
 *
 * Who manages the connection can change it. Both changes are asked about once more: to the text only the copies are deleted,
 * and back every file has to be read again.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeOriginals } from '@nexgile/platform-client'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { sizeWords } from './model'
import type { ConnectedSource } from './sources-model'

export interface SourceOriginalsProps {
  source: ConnectedSource
  locale: string
  /** What the document system is called. */
  system: string
  canChange: boolean
  /** `specs.knowledge_text_only` is on: without it a source can only go back to copies. */
  on: boolean
  busy: boolean
  onSet(originals: KnowledgeOriginals): void
}

export function SourceOriginals({ source, locale, system, canChange, on, busy, onSet }: SourceOriginalsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [asking, setAsking] = useState(false)
  const ask = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const wasAsking = useRef(false)
  // The safe answer has the focus while it is asked, and the button gets it back
  useEffect(() => {
    if (asking) cancel.current?.focus()
    else if (wasAsking.current) ask.current?.focus()
    wasAsking.current = asking
  }, [asking])
  const textOnly = source.originals === 'at_source'
  const mayChange = canChange && source.state === 'active' && (textOnly || on)
  if (!textOnly && !mayChange) return null
  const { size } = source
  const words = (bytes: number) => sizeWords(bytes, locale)
  const next = textOnly ? 'copied' : 'at_source'
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-knowledge-originals={source.originals}>
      {textOnly && (
        <p className="break-words">
          {t('specs.knowledge.originals.row.textOnly', { system })}
          {size && (
            <span className="text-foreground/70" data-knowledge-originals-size="">
              {' '}
              {size.stored > 0 ? t('specs.knowledge.originals.row.stored', { size: words(size.stored) }) : t('specs.knowledge.originals.row.size', { text: words(size.text), originals: words(size.originals), system })}
            </span>
          )}
        </p>
      )}
      {mayChange && !asking && (
        <div>
          <SecondaryButton
            ref={ask}
            className="min-h-8 !px-3 text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={busy || undefined}
            aria-label={t(textOnly ? 'specs.knowledge.originals.row.copyOf' : 'specs.knowledge.originals.row.dropOf', { source: source.name })}
            onClick={() => {
              if (!busy) setAsking(true)
            }}
            data-knowledge-originals-change={next}
          >
            {t(textOnly ? 'specs.knowledge.originals.row.copy' : 'specs.knowledge.originals.row.drop')}
          </SecondaryButton>
        </div>
      )}
      {mayChange && asking && (
        <div role="group" aria-labelledby={`${id}-ask`} className={`flex min-w-0 flex-col gap-2 rounded-md border p-3 ${textOnly ? 'border-border bg-foreground/[0.03]' : 'border-destructive/40 bg-destructive/5'}`} data-knowledge-originals-ask={next}>
          <p id={`${id}-ask`} className="break-words">
            {textOnly
              ? `${t('specs.knowledge.originals.ask.copy', { source: source.name, system })}${size ? ` ${t('specs.knowledge.originals.ask.copySize', { size: words(size.originals) })}` : ''}`
              : t('specs.knowledge.originals.ask.drop', { source: source.name, system })}
          </p>
          <div className="flex flex-wrap gap-2">
            <SecondaryButton ref={cancel} onClick={() => setAsking(false)}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
            {textOnly ? (
              <SecondaryButton onClick={() => set('copied')} data-knowledge-originals-yes="">
                {t('specs.knowledge.originals.ask.copyYes')}
              </SecondaryButton>
            ) : (
              <DangerButton onClick={() => set('at_source')} data-knowledge-originals-yes="">
                {t('specs.knowledge.originals.ask.dropYes')}
              </DangerButton>
            )}
          </div>
        </div>
      )}
    </div>
  )

  function set(to: KnowledgeOriginals) {
    onSet(to)
    setAsking(false)
  }
}
