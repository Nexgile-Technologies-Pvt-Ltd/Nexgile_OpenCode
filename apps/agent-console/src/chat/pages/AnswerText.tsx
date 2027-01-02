/** The words of an agent, drawn from the parts that `@nexgile/agent-spec/answer-text` finds: nothing in them is a link, a picture or a program. The signs of the sources become marks. */
import { Fragment, memo, useEffect, useRef, type ReactNode } from 'react'
import type { Texts } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { InBrackets } from '@nexgile/ui/in-brackets'
import { type Block, blocksOf, headsOf, type Inline, type Item, soFar, TAGS, wayOf, wordsOf } from '@nexgile/agent-spec/answer-text'
import { markSentences, withWords } from '../../sentences/marks.ts'
import { noSourceKey, wordsBehind } from '../../sentences/words.ts'
import { heldOf, isUnsourced, leftOutOf, type Opened, type Sentence, sourcesOfSentence } from '../held.ts'
import { type AnswerMessage, type Part, partsOf, textOf } from '../talk.ts'
import { sourceTitle } from '../words.ts'
import type { ShowSource } from './use-source.ts'

type Source = Part<'source'>

export interface AnswerTextProps {
  text: string
  sources: readonly Source[]
  /** Which of its sentences have a source, once somebody has looked. */
  held?: Part<'held'> | null
  /** Where this text begins in the whole answer. */
  from?: number
  /** More of it is coming. */
  isWritten?: boolean
  /** Opens a source beside the conversation. */
  onSource: ShowSource
}

const CURSOR = <span key="cursor" aria-hidden className="ms-0.5 inline-block h-[1em] w-2 translate-y-0.5 bg-accent-solid motion-safe:animate-pulse" />

export const AnswerText = memo(function AnswerText({ text, sources, held = null, from = 0, isWritten = false, onSource }: AnswerTextProps) {
  const texts = useTexts()
  const { t } = texts
  const claims = held?.sentences.filter(({ is }) => is !== 'nothing') ?? []
  const marked = markSentences(text, claims, from)
  /** The one in whose words the drawing is, and how many have begun: the text is drawn from its beginning to its end. */
  let [now, begun]: [Sentence | null, number] = [null, 0]
  /** A sign stays the same one when the sentences around it are marked, and more parts stand before it. */
  let signsBefore = 0
  const signs = marked && new RegExp(`([${marked.begin}${marked.end}])`)
  /** The words, with what stands at the end of a sentence. `draw`: how they look. */
  const drawn = (words: string, draw: (words: string) => ReactNode): ReactNode =>
    !marked || !signs?.test(words) && now === null
      ? draw(words)
      : words.split(signs!).map((piece, index) => {
          if (piece === marked.begin) now = claims[marked.order[begun++]!]!
          else if (piece === marked.end) {
            const over = now
            now = null
            if (over && held) return <SentenceMarks key={index} held={held} sentence={over} text={text.slice(over.start - from, over.end - from)} cited={sources} onSource={onSource} />
          } else if (piece !== '') return now && isUnsourced(now) ? <span key={index} className={UNSOURCED}>{draw(piece)}</span> : <Fragment key={index}>{draw(piece)}</Fragment>
          return null
        })
  const inline = (parts: readonly Inline[]): ReactNode =>
    parts.map((part, index) => {
      if (part.kind === 'text') return <Fragment key={index}>{drawn(part.text, visible)}</Fragment>
      if (part.kind === 'code') return <Fragment key={index}>{drawn(part.text, (words) => <code className="rounded bg-fill-hover px-1 font-mono text-mono-ui">{visible(words)}</code>)}</Fragment>
      if (part.kind === 'source') {
        // within a sentence it opens what says this sentence, and not the whole of what the agent has read there
        const sentence = now
        const own = held && sentence ? () => sourcesOfSentence(texts, held, sentence, sources).map(({ opens }) => opens).find((one) => one?.kind === 'source' && one.number === part.number) : null
        return <SourceMark key={`sign ${signsBefore++}`} number={part.number} source={sources.find((one) => one.number === part.number)} own={own} onSource={onSource} />
      }
      const Tag = TAGS[part.kind]
      return <Tag key={index}>{inline(part.inside)}</Tag>
    })
  const items = (all: readonly Item[]): ReactNode => all.map((one, index) => <li key={index} className={`space-y-1 ps-1 ${one.hasBox ? '-ms-5 list-none [&>:not(:first-child)]:ms-5' : ''}`}>{one.blocks.map((block, at) => blockOf(block, at, null, true))}</li>)
  /** `isWithin`: it begins on the side of the list or the quote around it, and its letters go their own way. */
  const blockOf = (block: Block, key: number, end: ReactNode = null, isWithin = false): ReactNode => {
    const words = (parts: readonly Inline[]): ReactNode => (isWithin ? <bdi>{inline(parts)}</bdi> : inline(parts))
    const dir = isWithin ? undefined : 'auto'
    switch (block.kind) {
      case 'text': return <p key={key} dir={dir} className="whitespace-pre-wrap">{words(block.inside)}{end}</p>
      // it is one line of what somebody says, and no part of the page
      case 'heading': return <p key={key} dir={dir} className="pt-1 font-semibold whitespace-pre-wrap">{words(block.inside)}{end}</p>
      case 'quote': return <blockquote key={key} dir={wayOf(block)} className="border-s-4 border-subtle ps-3 space-y-1 text-secondary">{block.blocks.map((one, at) => blockOf(one, at, null, true))}</blockquote>
      case 'line': return <hr key={key} className="border-subtle" />
      case 'code':
        return (
          <pre key={key} dir="ltr" className="rounded-lg border border-subtle bg-sunken px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">
            <code>{drawn(block.text, visible)}</code>
          </pre>
        )
      case 'list': {
        const [first] = block.items
        return first && first.number !== null ? (
          <ol key={key} start={first.number} dir={wayOf(block)} className="list-decimal space-y-1 ps-6">{items(block.items)}</ol>
        ) : (
          <ul key={key} dir={wayOf(block)} className="list-disc space-y-1 ps-6">{items(block.items)}</ul>
        )
      }
      case 'table':
        return (
          // it scrolls to the side on a phone, so the keyboard has to reach it. A conversation has many, so each says of what it is
          <div key={key} role="group" aria-label={[t('chat.table'), visible(headsOf(block))].filter((words) => words !== '').join(': ')} tabIndex={0} dir={wayOf(block)} className="max-w-full overflow-x-auto rounded-lg border border-subtle">
            <table>
              <thead>
                <tr>{block.head.map((cell, index) => <th key={index} className={`whitespace-pre-wrap ${block.atEnd?.includes(index) ? 'text-end' : 'text-start'}`}><bdi>{inline(cell)}</bdi></th>)}</tr>
              </thead>
              <tbody>
                {block.rows.map((row, at) => <tr key={at}>{row.map((cell, index) => <td key={index} className={`whitespace-pre-wrap ${block.atEnd?.includes(index) ? 'text-end tabular-nums' : ''}`}><bdi>{inline(cell)}</bdi></td>)}</tr>)}
              </tbody>
            </table>
          </div>
        )
    }
  }
  const blocks = blocksOf(isWritten ? soFar(text) : (marked?.text ?? text))
  const isEndInside = blocks.at(-1)?.kind === 'text'
  return (
    <div className="min-w-0 space-y-2 wrap-anywhere">
      {blocks.map((block, index) => blockOf(block, index, isWritten && isEndInside && index === blocks.length - 1 ? CURSOR : null))}
      {isWritten && !isEndInside && CURSOR}
    </div>
  )
})

/** The text as it is read out: without the signs of its sources, and of its format. */
export const spoken = (text: string): string => wordsOf(text).replace(/ +([.,;:!?])/g, '$1').trim()

/** The text, with words behind each sentence that has no source, and below it what was asked and is not in it. */
export function inWords({ t }: Texts, answer: AnswerMessage): string {
  const held = heldOf(answer)
  const text = withWords(textOf(answer), held?.sentences.filter(isUnsourced) ?? [], (one) => t(wordsBehind(one)))
  const leftOut = leftOutOf(held)
  return leftOut.length === 0 ? text : `${text}\n\n${t('sentences.asked.words', { what: leftOut.join('; ') })}`
}

/** The answer as somebody takes it along: with its sources below it, and in words which sentences have none. */
export function takenAlong(texts: Texts, answer: AnswerMessage): string {
  const sources = partsOf(answer, 'source')
  const text = inWords(texts, answer)
  const cited = sources.map((one) => `[${one.number}] ${sourceTitle(texts, one)}${one.document && /^https?:\/\//.test(one.document.address) ? ` (${one.document.address})` : ''}`)
  return [wordsOf(text, (number) => `[${number}]`), ...(cited.length > 0 ? [`${texts.t('chat.copy.sources')}\n${cited.join('\n')}`] : [])].join('\n\n')
}

/** Not a flexbox: what is copied out of one gets a new line at each of its parts, in the middle of the sentence. */
const MARK = 'mx-0.5 inline-block max-w-[min(15rem,calc(100%-0.25rem))] rounded-full bg-accent-tint px-2 align-baseline text-label leading-6 font-medium text-accent'

const UNSOURCED = 'rounded-sm bg-info-tint box-decoration-clone'
const NO_SOURCE = 'mx-0.5 inline-block rounded-full bg-info-tint px-2 align-baseline text-label leading-6 font-medium'
const HAS_SOURCE = 'mx-0.5 inline-block max-w-[min(15rem,calc(100%-0.25rem))] rounded-full bg-success-tint px-2 align-baseline text-label leading-6 font-medium'
const ONE_LINE = 'inline-block max-w-full truncate align-bottom'
const SIGN = /\[source \d{1,6}\]/

/** What stands behind a sentence. One whose sources the agent has named itself needs no second sign. */
function SentenceMarks({ held, sentence, text, cited, onSource }: Pick<AnswerTextProps, 'onSource'> & { held: Part<'held'>; sentence: Sentence; text: string; cited: readonly Source[] }) {
  const texts = useTexts()
  const { is, missing, says = '', deed } = sentence
  if (is === 'held' && SIGN.test(text)) return null
  const sources = sourcesOfSentence(texts, held, sentence, cited)
  if (is === 'none' || is === 'unknown') {
    const opened: Opened = { kind: 'unsourced', is, deed, text: spoken(text), missing, says, sources }
    return (
      <button type="button" data-sentence={is} onClick={({ currentTarget }) => onSource(opened, currentTarget)} className={`${NO_SOURCE} hover:underline pointer-coarse:leading-8`}>
        <InBrackets>{texts.t(noSourceKey(sentence))}</InBrackets>
      </button>
    )
  }
  return sources.map(({ name, opens }, index) => {
    const words = (
      <span className={ONE_LINE}>
        <span className="sr-only">{texts.t('chat.source')} </span>
        <InBrackets><bdi>{name}</bdi></InBrackets>
      </span>
    )
    if (!opens) return <span key={index} data-sentence={is} className={HAS_SOURCE}>{words}</span>
    return (
      <button key={index} type="button" data-sentence={is} title={name} onClick={({ currentTarget }) => onSource(opens, currentTarget)} className={`${HAS_SOURCE} hover:underline pointer-coarse:leading-8`}>
        {words}
      </button>
    )
  })
}

/** `own`: what it opens within a sentence, worked out only when somebody presses it. */
function SourceMark({ number, source, own, onSource }: Pick<AnswerTextProps, 'onSource'> & { number: number; source: Source | undefined; own: (() => Opened | null | undefined) | null }) {
  const texts = useTexts()
  /** What was opened here while the answer was being written: only when it is through, it is known which words of the source say the sentence. */
  const early = useRef<Opened | null>(null)
  useEffect(() => {
    const better = early.current && own?.()
    if (!better) return
    onSource(better, null, early.current!)
    early.current = null
  })
  const title = source ? sourceTitle(texts, source) : ''
  const words = (
    <span className={ONE_LINE}>
      <span className="sr-only">{texts.t('chat.source')} </span>
      <InBrackets>
        {number}
        {title !== '' && <> <bdi>{title}</bdi></>}
      </InBrackets>
    </span>
  )
  // its number has come, and what it stands for not yet
  if (!source) return <span className={MARK}>{words}</span>
  return (
    <button
      type="button" data-source={number} title={title || undefined}
      onClick={({ currentTarget }) => {
        const exact = own?.()
        early.current = exact ? null : source
        onSource(exact ?? source, currentTarget)
      }}
      className={`${MARK} hover:underline pointer-coarse:leading-8`}
    >
      {words}
    </button>
  )
}
