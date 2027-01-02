/**
 * A source of an answer, beside the conversation: a document at the place that the agent has read, or what a system said. Whoever may not read it any more is told so,
 * and what it said is not shown from somewhere else. Of a sentence for which there is no source (SAF-5), it says what is missing and what the sources say instead.
 */
import { Fragment, useEffect, useId, useMemo, useRef, type ReactNode } from 'react'
import { markOf, sentencesOf } from '@nexgile/agent-spec/claims'
import { addressOf, ApiError } from '../../api/client.ts'
import { isHere } from '../../pages/index.ts'
import type { Texts as Words } from '../../i18n/index.ts'
import { isOnPaper, wordsAsked } from '../../files/on-paper.ts'
import { OnPaper } from '../../files/OnPaper.tsx'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { openDialog } from '../../ui/open-dialog.ts'
import { noSourceKey } from '../../sentences/words.ts'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { firstPlace, inBase, isForPeople, onWeb } from '../source-place.ts'
import type { Opened } from '../held.ts'
import type { Part } from '../talk.ts'
import { sourceTitle } from '../words.ts'
import { BehindTool } from './BehindTool.tsx'
import type { TalkPlace } from './Card.tsx'
import type { OpenSource } from './use-source.ts'

type Source = Extract<Opened, { kind: 'source' }>

export interface SourcePanelProps {
  place: TalkPlace
  conversation: string
  source: Opened
  press: OpenSource['press']
  times: Times
  /** A source of the sentence that is open. */
  onOpen(source: Opened): void
  /** There is room for it beside the conversation. */
  isBeside: boolean
  onClose(): void
}

export function SourcePanel({ isBeside, ...rest }: SourcePanelProps) {
  return isBeside ? <Beside {...rest} /> : <Over {...rest} />
}

function Beside({ onClose, ...rest }: Omit<SourcePanelProps, 'isBeside'>) {
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const texts = useTexts()
  useEffect(() => heading.current?.focus({ preventScroll: true }), [rest.press])
  return (
    <aside
      aria-labelledby={id}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
      className="sticky top-16 flex max-h-[calc(100dvh-5rem)] min-w-0 flex-col self-start rounded-xl border border-subtle bg-paper"
    >
      <Head id={id} heading={heading} {...headOf(texts, rest.source)} onClose={onClose} />
      <Body key={rest.press} {...rest} />
    </aside>
  )
}

function Over({ onClose, ...rest }: Omit<SourcePanelProps, 'isBeside'>) {
  const id = useId()
  const texts = useTexts()
  const { voice } = useConsole()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => openDialog(dialog.current, voice), [])
  return (
    <dialog ref={dialog} aria-labelledby={id} onClose={onClose} className="m-auto w-[calc(100%-1rem)] max-w-2xl overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <div className="flex max-h-[calc(var(--seen,100dvh)-2rem)] flex-col">
        <Head id={id} {...headOf(texts, rest.source)} onClose={() => dialog.current?.close()} />
        <Body key={rest.press} {...rest} />
      </div>
    </dialog>
  )
}

const headOf = (texts: Words, source: Opened): { title: string; number: number | null } =>
  source.kind === 'source' ? { title: sourceTitle(texts, source), number: source.number } : { title: source.kind === 'words' ? source.title : texts.t(noSourceKey(source)), number: null }

function Head({ id, heading, title, number, onClose }: { id: string; heading?: React.RefObject<HTMLHeadingElement>; title: string; number: number | null; onClose(): void }) {
  const { t } = useTexts()
  return (
    <div className="flex shrink-0 items-start justify-between gap-2 border-b border-subtle px-4 py-3">
      <h2 id={id} ref={heading} tabIndex={-1} className="min-w-0 text-label-lg font-semibold break-words">
        {number !== null && (
          <>
            <span className="text-label font-normal text-secondary">{t('chat.source.number', { number })}</span>
            <br />
          </>
        )}
        <bdi>{title}</bdi>
      </h2>
      <Button title={t('chat.source.close')} aria-label={t('chat.source.close')} onClick={onClose} className="shrink-0 border-transparent bg-transparent px-2">
        <Icon name="cross" />
      </Button>
    </div>
  )
}

const Scrolls = ({ children }: { children: ReactNode }) => (
  <div tabIndex={0} role="group" className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 text-label">
    {children}
  </div>
)

function Body({ place, conversation, source, times, onOpen }: Pick<SourcePanelProps, 'place' | 'conversation' | 'source' | 'times' | 'onOpen'>) {
  if (source.kind === 'words')
    return (
      <Scrolls>
        {source.quotes.map((quote, index) => (
          <blockquote key={index} dir="auto" className="border-s-4 border-accent ps-3 break-words whitespace-pre-wrap">{visible(quote)}</blockquote>
        ))}
      </Scrolls>
    )
  if (source.kind === 'unsourced') return <Unsourced sentence={source} onOpen={onOpen} />
  return <OfSource place={place} conversation={conversation} source={source} times={times} />
}

/** What is missing, what the sources say instead, and a way to each of them. */
function Unsourced({ sentence: { text, deed, missing, says, sources }, onOpen }: { sentence: Extract<Opened, { kind: 'unsourced' }>; onOpen(source: Opened): void }) {
  const { t, language } = useTexts()
  return (
    <Scrolls>
      <blockquote dir="auto" className="border-s-4 border-control ps-3 break-words whitespace-pre-wrap">{visible(text)}</blockquote>
      {missing.length > 0 && <p className="break-words">{t(deed ? 'sentences.work.missing' : 'sentences.missing', { missing: new Intl.ListFormat(language, { type: 'conjunction' }).format(missing.map(visible)) })}</p>}
      {says !== '' && <p className="break-words">{t(deed ? 'sentences.work.says' : 'sentences.says', { says: visible(says) })}</p>}
      {sources.length === 0 ? (
        missing.length === 0 && says === '' && <p className="text-secondary">{t(deed ? 'sentences.work.nothingAbout' : 'sentences.nothingAbout')}</p>
      ) : (
        <div>
          <p className="font-medium">{t(deed ? 'sentences.work.about' : 'sentences.about')}</p>
          <ul className="mt-1 space-y-1">
            {sources.map(({ name, opens }, index) => (
              <li key={index} className="break-words">
                {opens ? (
                  <button type="button" onClick={() => onOpen(opens)} className="min-h-6 text-start underline underline-offset-2 pointer-coarse:min-h-11">
                    {name}
                  </button>
                ) : (
                  name
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Scrolls>
  )
}

function OfSource({ place, conversation, source, times }: Pick<SourcePanelProps, 'place' | 'conversation' | 'times'> & { source: Source }) {
  const { document, marks = [] } = source
  const base = document && isHere({ feature: 'knowledge' }, place.area) ? inBase(document) : null
  if (!document) return <Scrolls><BehindTool area={place.area.id} conversation={conversation} id={source.receipt} times={times} /></Scrolls>
  return base ? <OfBase area={place.area.id} {...base} hasPages={isHere({ feature: 'files' }, place.area)} places={document.places ?? []} marks={marks} times={times} changedAt={document.changedAt} /> : <Elsewhere area={place.area.id} conversation={conversation} source={source} document={document} times={times} />
}

interface Text {
  place: string
  text: string
}

/** The parts of a document. Those that the agent has read are marked, and the first of them stands at the top when it opens. `below`: more about one of them. */
function Texts({ texts, places, marks, isExcerpt, below }: { below?(part: { index: number; passages: ReadonlyArray<{ start: number; end: number }>; isFirst: boolean }): ReactNode; texts: readonly Text[]; places: readonly string[]; /** Of the passages that say a sentence of the answer. */ marks: readonly string[]; /** Only what the agent has read of it. */ isExcerpt: boolean }) {
  const { t } = useTexts()
  const found = useMemo(() => texts.map(({ place, text }) => (places.length === 0 || places.includes(place) ? passagesIn(text, marks) : [])), [texts, places, marks])
  const first = useRef<HTMLLIElement>(null)
  // where the passage stands, else where the agent has read
  const passage = found.findIndex((all) => all.length > 0)
  const at = passage >= 0 ? passage : firstPlace(texts, places)
  /** Where the panel stood after it has moved by itself. */
  const stood = useRef<number | null>(null)
  useEffect(() => {
    const line = first.current?.querySelector('mark') ?? first.current
    const box = line?.closest('.overflow-y-auto')
    // what says the sentence can come later than the source (`useSource`). Whoever has begun to read stays where they are
    if (!line || !box || (stood.current !== null && box.scrollTop !== stood.current)) return
    // only the panel moves, and not the conversation beside it
    if (at > 0 || passage >= 0) box.scrollTop += line.getBoundingClientRect().top - box.getBoundingClientRect().top - 12
    stood.current = box.scrollTop
  }, [passage >= 0])
  const wasRead = new Set(places)
  return (
    <ul className="space-y-3">
      {texts.map(({ place, text }, index) => {
        const isMarked = !isExcerpt && wasRead.has(place)
        return (
          <li key={index} ref={index === at ? first : undefined} data-read={isMarked || undefined} className={isMarked ? 'rounded-e-lg border-s-4 border-accent bg-accent-tint py-2 ps-3 pe-2' : ''}>
            {isMarked && <p className="text-accent">{t('chat.source.read')}</p>}
            {place !== '' && <p className="font-medium break-words">{visible(place)}</p>}
            <p dir="auto" className="break-words whitespace-pre-wrap"><WithPassages text={text} passages={found[index]!} /></p>
            {isMarked && below?.({ index, passages: found[index]!, isFirst: index === at })}
          </li>
        )
      })}
    </ul>
  )
}

/** The passages with these marks. A text that says something else by now has none of them. */
function passagesIn(text: string, marks: readonly string[]): Array<{ start: number; end: number }> {
  if (marks.length === 0) return []
  const wanted = new Set(marks)
  return sentencesOf(text).filter(({ start, end, row }) => wanted.has(markOf(row ?? text.slice(start, end))))
}

function WithPassages({ text, passages }: { text: string; passages: ReadonlyArray<{ start: number; end: number }> }) {
  let at = 0
  return (
    <>
      {passages.map(({ start, end }, index) => {
        const before = text.slice(at, start)
        at = end
        return (
          <Fragment key={index}>
            {visible(before)}
            <mark className="rounded-sm bg-success-tint box-decoration-clone font-medium text-foreground">{visible(text.slice(start, end))}</mark>
          </Fragment>
        )
      })}
      {visible(text.slice(at))}
    </>
  )
}

function OfBase({ area, base, name, version, hasPages, places, marks, changedAt, times }: { area: string; /** Pages that are pictures are shown here. */ hasPages: boolean; base: string; name: string; version: number | null; places: readonly string[]; marks: readonly string[]; changedAt: string | null; times: Times }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const { data, error, isLost } = useAnswer('knowledge_bases.document', { params: { area, base }, query: { name, ...(version !== null && { version }) } })
  if (error) return <Scrolls>{error instanceof ApiError && (error.code === 'not_found' || error.status === 403) ? <Notice>{t('chat.source.gone')}</Notice> : <ErrorNotice error={error} />}</Scrolls>
  if (!data) return <Scrolls><Waiting isLost={isLost} /></Scrolls>
  // whoever changes documents of the base sees that it is there, and not what it says
  const { texts, title, recognised } = data
  if (texts === null) return <Scrolls><Notice>{t('chat.source.gone')}</Notice></Scrolls>
  const web = data.address === null ? null : onWeb(data.address)
  return (
    <Scrolls>
      <p className="text-secondary empty:hidden">
        {/* an index of the company has no versions of ours */}
        {[data.inVersion > 0 && t('chat.source.version', { version: data.inVersion }), changedAt !== null && t('chat.tool.changed', { at: times.asOf(changedAt) })].filter((part) => part !== false).join(' · ')}
      </p>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {web && <ToWeb url={web} />}
        {data.hasFile && (
          <ButtonLink href={address.base + addressOf('knowledge_bases.document_file', { area, base }, { name, version: data.inVersion })} download>
            {t('chat.source.file')}
          </ButtonLink>
        )}
      </div>
      <Texts
        texts={texts}
        places={places}
        marks={marks}
        isExcerpt={false}
        // what was read from a picture can be wrong, so its place stands there at once
        below={({ index, passages, isFirst }) => hasPages && isOnPaper(recognised, texts[index]!.place) && <OnPaper area={area} base={base} document={{ name, title, version }} part={index + 1} words={wordsAsked(passages)} isOpenFirst={isFirst} />}
      />
    </Scrolls>
  )
}

/** The words say where the link leads. */
function ToWeb({ url }: { url: URL }) {
  const { t } = useTexts()
  return (
    <ButtonLink href={url.href} target="_blank" rel="noopener noreferrer">
      {t('chat.source.open', { host: url.host })}
    </ButtonLink>
  )
}

/** A document in another system, or in the package of the agent. Whether the person may open it there, that system decides. */
function Elsewhere({ area, conversation, source, document, times }: { area: string; conversation: string; source: Source; document: NonNullable<Part<'source'>['document']>; times: Times }) {
  const { t } = useTexts()
  const { data, error, isLost } = useAnswer('conversations.tool', { params: { area, conversation, tool: source.receipt } })
  const web = onWeb(document.address)
  const places = document.places ?? []
  const texts = data?.documents.find(({ address }) => address === document.address)?.texts ?? []
  return (
    <Scrolls>
      <p className="break-words text-secondary empty:hidden">
        {[isForPeople(document.version) && t('chat.source.version', { version: visible(document.version) }), document.changedAt !== null && t('chat.tool.changed', { at: times.asOf(document.changedAt) })].filter((part) => part !== false).join(' · ')}
      </p>
      {web && (
        <>
          <ToWeb url={web} />
          <p>{t('chat.source.theirs', { host: web.host })}</p>
        </>
      )}
      {error && <ErrorNotice error={error} />}
      {!data && !error && <Waiting isLost={isLost} />}
      {texts.length > 0 ? (
        <section className="space-y-2">
          <h3 className="font-medium">{t('chat.source.excerpt')}</h3>
          <Texts texts={texts} places={places} marks={source.marks ?? []} isExcerpt />
        </section>
      ) : (
        data && (
          <>
            {places.length > 0 && (
              <div>
                <p className="font-medium">{t('chat.source.places')}</p>
                <ul className="ms-4 list-disc">
                  {places.map((one) => (
                    <li key={one} className="break-words">{visible(one)}</li>
                  ))}
                </ul>
              </div>
            )}
            <Notice>{t(data.values === 'deleted' || data.values === 'left' ? `chat.tool.values.${data.values}` : web ? 'chat.source.onlyThere' : 'chat.source.gone')}</Notice>
          </>
        )
      )}
    </Scrolls>
  )
}
