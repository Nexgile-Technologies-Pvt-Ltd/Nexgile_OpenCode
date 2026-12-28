/**
 * A source of an answer, beside the conversation: a document at the place that the agent has read, or what a system said. Whoever may not read it any more is told so,
 * and what it said is not shown from somewhere else.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { addressOf, ApiError } from '../../api/client.ts'
import { isHere } from '../../pages/index.ts'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { openDialog } from '../../ui/open-dialog.ts'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { firstPlace, inBase, onWeb } from '../source-place.ts'
import type { Part } from '../talk.ts'
import { sourceTitle } from '../words.ts'
import { BehindTool } from './BehindTool.tsx'
import type { TalkPlace } from './Card.tsx'

export interface SourcePanelProps {
  place: TalkPlace
  conversation: string
  source: Part<'source'>
  times: Times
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
  useEffect(() => heading.current?.focus({ preventScroll: true }), [rest.source])
  return (
    <aside
      aria-labelledby={id}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
      className="sticky top-16 flex max-h-[calc(100dvh-5rem)] min-w-0 flex-col self-start rounded-xl border border-subtle bg-paper"
    >
      <Head id={id} heading={heading} title={sourceTitle(texts, rest.source)} number={rest.source.number} onClose={onClose} />
      <Body {...rest} />
    </aside>
  )
}

function Over({ onClose, ...rest }: Omit<SourcePanelProps, 'isBeside'>) {
  const id = useId()
  const texts = useTexts()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => openDialog(dialog.current), [])
  return (
    <dialog ref={dialog} aria-labelledby={id} onClose={onClose} className="m-auto w-[calc(100%-1rem)] max-w-2xl overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <Head id={id} title={sourceTitle(texts, rest.source)} number={rest.source.number} onClose={() => dialog.current?.close()} />
        <Body {...rest} />
      </div>
    </dialog>
  )
}

function Head({ id, heading, title, number, onClose }: { id: string; heading?: React.RefObject<HTMLHeadingElement>; title: string; number: number; onClose(): void }) {
  const { t } = useTexts()
  return (
    <div className="flex shrink-0 items-start justify-between gap-2 border-b border-subtle px-4 py-3">
      <h2 id={id} ref={heading} tabIndex={-1} className="min-w-0 text-label-lg font-semibold break-words">
        <span className="text-label font-normal text-secondary">{t('chat.source.number', { number })}</span>
        <br />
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

function Body({ place, conversation, source, times }: Pick<SourcePanelProps, 'place' | 'conversation' | 'source' | 'times'>) {
  const { document } = source
  const base = document && isHere({ feature: 'knowledge' }, place.area) ? inBase(document) : null
  if (!document) return <Scrolls><BehindTool area={place.area.id} conversation={conversation} id={source.receipt} times={times} /></Scrolls>
  return base ? <OfBase area={place.area.id} {...base} places={document.places ?? []} times={times} changedAt={document.changedAt} /> : <Elsewhere area={place.area.id} conversation={conversation} source={source} document={document} times={times} />
}

interface Text {
  place: string
  text: string
}

/** The parts of a document. Those that the agent has read are marked, and the first of them stands at the top when it opens. */
function Texts({ texts, places, isExcerpt }: { texts: readonly Text[]; places: readonly string[]; /** Only what the agent has read of it. */ isExcerpt: boolean }) {
  const { t } = useTexts()
  const first = useRef<HTMLLIElement>(null)
  const at = firstPlace(texts, places)
  useEffect(() => {
    const line = first.current
    const box = line?.closest('.overflow-y-auto')
    // only the panel moves, and not the conversation beside it
    if (line && box && at > 0) box.scrollTop += line.getBoundingClientRect().top - box.getBoundingClientRect().top - 12
  }, [])
  const wasRead = new Set(places)
  return (
    <ul className="space-y-3">
      {texts.map(({ place, text }, index) => {
        const isMarked = !isExcerpt && wasRead.has(place)
        return (
          <li key={index} ref={index === at ? first : undefined} data-read={isMarked || undefined} className={isMarked ? 'rounded-e-lg border-s-4 border-accent bg-accent-tint py-2 ps-3 pe-2' : ''}>
            {isMarked && <p className="text-accent">{t('chat.source.read')}</p>}
            {place !== '' && <p className="font-medium break-words">{visible(place)}</p>}
            <p dir="auto" className="break-words whitespace-pre-wrap">{visible(text)}</p>
          </li>
        )
      })}
    </ul>
  )
}

function OfBase({ area, base, name, version, places, changedAt, times }: { area: string; base: string; name: string; version: number | null; places: readonly string[]; changedAt: string | null; times: Times }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const { data, error } = useAnswer('knowledge_bases.document', { params: { area, base }, query: { name, ...(version !== null && { version }) } })
  if (error) return <Scrolls>{error instanceof ApiError && (error.code === 'not_found' || error.status === 403) ? <Notice>{t('chat.source.gone')}</Notice> : <ErrorNotice error={error} />}</Scrolls>
  if (!data) return <Scrolls><Waiting /></Scrolls>
  // whoever changes documents of the base sees that it is there, and not what it says
  if (data.texts === null) return <Scrolls><Notice>{t('chat.source.gone')}</Notice></Scrolls>
  const web = data.address === null ? null : onWeb(data.address)
  return (
    <Scrolls>
      <p className="text-secondary">
        {t('chat.source.version', { version: data.inVersion })}
        {changedAt !== null && ` · ${t('chat.tool.changed', { at: times.moment(changedAt) })}`}
      </p>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {web && <ToWeb url={web} />}
        {data.hasFile && (
          <ButtonLink href={address.base + addressOf('knowledge_bases.document_file', { area, base }, { name, version: data.inVersion })} download>
            {t('chat.source.file')}
          </ButtonLink>
        )}
      </div>
      <Texts texts={data.texts} places={places} isExcerpt={false} />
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

/** A version that nobody has written, but a program has worked out from the text, says nothing to a person. */
const isForPeople = (version: string): boolean => !/^[0-9a-f]{12,}$/i.test(version)

/** A document in another system, or in the package of the agent. Whether the person may open it there, that system decides. */
function Elsewhere({ area, conversation, source, document, times }: { area: string; conversation: string; source: Part<'source'>; document: NonNullable<Part<'source'>['document']>; times: Times }) {
  const { t } = useTexts()
  const { data, error } = useAnswer('conversations.tool', { params: { area, conversation, tool: source.receipt } })
  const web = onWeb(document.address)
  const places = document.places ?? []
  const texts = data?.documents.find(({ address }) => address === document.address)?.texts ?? []
  return (
    <Scrolls>
      <p className="break-words text-secondary empty:hidden">
        {[isForPeople(document.version) && t('chat.source.version', { version: visible(document.version) }), document.changedAt !== null && t('chat.tool.changed', { at: times.moment(document.changedAt) })].filter((part) => part !== false).join(' · ')}
      </p>
      {web && (
        <>
          <ToWeb url={web} />
          <p>{t('chat.source.theirs', { host: web.host })}</p>
        </>
      )}
      {error && <ErrorNotice error={error} />}
      {!data && !error && <Waiting />}
      {texts.length > 0 ? (
        <section className="space-y-2">
          <h3 className="font-medium">{t('chat.source.excerpt')}</h3>
          <Texts texts={texts} places={places} isExcerpt />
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
            <Notice>{t(data.values === 'deleted' ? 'chat.tool.values.deleted' : web ? 'chat.source.onlyThere' : 'chat.source.gone')}</Notice>
          </>
        )
      )}
    </Scrolls>
  )
}
