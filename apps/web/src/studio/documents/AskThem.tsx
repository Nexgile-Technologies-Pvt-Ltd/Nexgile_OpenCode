/** A question to the documents, without a model and without a Runtime: the parts that an agent would get, the best first. */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import type { PackageDocument } from '@nexgile/agent-spec/schema'
import { formatNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { Reading, SaidHere } from '../changes/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { marked, Shelf, type FoundParts } from './asking'
import { PARTS } from './shelf'

const LONGEST_QUESTION = 1_000

export function AskThem({ documents, hrefOf }: { documents: readonly PackageDocument[]; hrefOf(id: string): string }) {
  const { t } = useTranslation()
  const id = useId()
  const shelf = useMemo(() => new Shelf(), [])
  const [question, setQuestion] = useState('')
  const [asked, setAsked] = useState('')
  const [found, setFound] = useState<FoundParts | null>(null)
  const [isAsked, setIsAsked] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  // Asked again when a document has changed: an old answer would say what is not there any more
  useEffect(() => {
    if (asked === '') return setFound(null)
    const stop = new AbortController()
    setFound(null)
    shelf.ask(asked, documents, PARTS, stop.signal).then((answer) => { if (!stop.signal.aborted) setFound(answer) }, (error: unknown) => { if (!stop.signal.aborted) throw error })
    return () => stop.abort()
  }, [shelf, asked, documents])
  const ask = (event: FormEvent) => {
    event.preventDefault()
    setIsAsked(true)
    if (question.trim() === '') return box.current?.focus()
    setAsked(question)
  }
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-ask-documents="">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.documents.ask.title')}</h3>
        <p className="text-label-sm text-secondary">{t('studio.documents.ask.about')}</p>
      </div>
      <form onSubmit={ask} className="flex min-w-0 flex-col items-stretch gap-2 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <TextField ref={box} id={`${id}-question`} label={t('studio.documents.ask.question')} dir="auto" value={question} maxLength={LONGEST_QUESTION} autoComplete="off" onChange={({ target }) => setQuestion(target.value)} error={isAsked && question.trim() === '' ? t('studio.documents.ask.empty') : null} data-document-question="" />
        </div>
        <SecondaryButton type="submit" className="gap-1.5" data-ask=""><Search aria-hidden="true" className="size-4 shrink-0" />{t('studio.documents.ask.ask')}</SecondaryButton>
      </form>
      <SaidHere>
        {asked !== '' && (found === null ? <Reading text={t('studio.documents.ask.searching')} />
        : <p className="text-label-sm font-medium" data-found={found.chosen.length}>{found.chosen.length === 0 ? t(found.words.length === 0 ? 'studio.documents.ask.noWords' : 'studio.documents.ask.nothing') : `${t('studio.documents.ask.found', { count: found.chosen.length, number: formatNumber(found.chosen.length) })}${found.more ? ` ${t('studio.documents.ask.more')}` : ''}`}</p>)}
      </SaidHere>
      {found && found.chosen.length > 0 && (
        <ol role="list" className="flex min-w-0 flex-col gap-3">
          {found.chosen.map(({ of, place, text }, index) => (
            <li key={index} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-background p-3" data-found-part={of.id}>
              <p className="text-label-sm"><ShellLink href={hrefOf(of.id)} className="font-medium text-accent"><span dir="auto" className="wrap-anywhere">{of.title}</span></ShellLink>{place !== '' && <span dir="auto" className="text-secondary wrap-anywhere" data-found-place=""> · {place}</span>}</p>
              <p dir="auto" className="max-h-60 overflow-auto text-label-sm whitespace-pre-wrap wrap-anywhere">{marked(text, found.words).map((piece, at) => (piece.isFound ? <mark key={at} className="rounded-sm bg-accent-tint px-0.5 text-foreground">{piece.text}</mark> : piece.text))}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
