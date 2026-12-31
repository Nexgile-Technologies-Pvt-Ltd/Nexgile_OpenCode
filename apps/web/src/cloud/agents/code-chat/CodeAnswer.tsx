/** WIS-2: an answer about code: its places to click on, what it rests on, what it could not look at, and the way on. */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Info } from 'lucide-react'
import type { CoworkCodeDepth, CoworkCodePlace, CoworkCodeSaid, CoworkCodeStep } from '@nexgile/platform-client'
import { activeLanguage, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { ShellLink } from '../../../shell/ShellLink'
import { AnswerMarkdown } from '../../../specs/agent/chat/AnswerMarkdown'
import { mayOpen, notesOf, restsOn, stepWords, withLinks, withPlacesMarked } from './code-chat'
import './code-chat.css'

/** The answer as rich text with its links, for a mail or a page; the words as Markdown go beside it. */
function richText(answer: Element, places: readonly CoworkCodePlace[]): string {
  const copy = answer.cloneNode(true) as Element
  for (const button of copy.querySelectorAll('[data-code-place]')) {
    const url = places.find((place) => place.at === button.getAttribute('data-code-place'))?.url
    const link = document.createElement(url ? 'a' : 'code')
    if (url) link.setAttribute('href', url)
    link.textContent = button.textContent
    button.replaceWith(link)
  }
  for (const one of [copy, ...copy.querySelectorAll('*')]) for (const { name } of [...one.attributes]) if (name !== 'href' && name !== 'dir' && name !== 'lang') one.removeAttribute(name)
  return copy.outerHTML
}

export function CodeAnswer({ text, code, depth, steps, isLast, isBusy, open, onOpen, onGoOn }: {
  text: string
  code: CoworkCodeSaid
  depth: CoworkCodeDepth
  steps: readonly CoworkCodeStep[]
  isLast: boolean
  isBusy: boolean
  /** The place that stands beside the chat now. */
  open: CoworkCodePlace | null
  onOpen(place: CoworkCodePlace): void
  onGoOn(): void
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<'done' | 'failed' | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const notes = notesOf(code, depth, serverNow(), t)
  const lost = new Set(code.lost)
  const copy = async () => {
    const plain = withLinks(text, code)
    const answer = root.current?.querySelector('[data-answer-body]')
    try {
      if (answer && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([plain], { type: 'text/plain' }), 'text/html': new Blob([richText(answer, code.places)], { type: 'text/html' }) })])
      } else await navigator.clipboard.writeText(plain)
      setCopied('done')
    } catch { setCopied('failed') }
    setTimeout(() => setCopied(null), 2_500)
  }
  return (
    <div ref={root} className="code-answer" data-code-answer="">
      <AnswerMarkdown text={withPlacesMarked(text, code)} citations={[]} place={null} opens={(href) => mayOpen(href, code)} code={(words) => {
        const place = code.places.find((one) => one.at === words)
        if (place) return <button type="button" className="code-link" data-code-place={place.at} aria-expanded={open?.at === place.at && open.commit === place.commit} onClick={() => onOpen(place)}>{words}</button>
        return lost.has(words) ? <span className="code-lost" data-code-lost="">{words} <i>{t('cloud.cowork.code.notFound')}</i></span> : null
      }} />
      {notes.length > 0 && <ul className="code-notes" data-code-notes="">{notes.map((note) => <li key={note}><Info aria-hidden="true" /><span>{note}</span></li>)}
        {code.problem === 'not_linked' && <li><ShellLink href="/account/git-accounts" className="font-medium text-accent underline underline-offset-2">{t('cloud.cowork.code.linkAccount')}</ShellLink></li>}
      </ul>}
      {steps.length > 0 && <details className="code-steps">
        <summary>{t('cloud.cowork.code.lookedAt', { count: steps.length, number: formatNumber(steps.length) })}</summary>
        <ol>{steps.map((step, i) => <li key={i}>{stepWords(step, t, true)}</li>)}</ol>
      </details>}
      <p className="text-label-sm text-secondary" data-code-rests="">{restsOn(code, activeLanguage(), t).join(' · ')}</p>
      <div className="flex flex-wrap items-center gap-2">
        {isLast && <button type="button" disabled={isBusy} onClick={onGoOn} className="rounded-lg bg-accent-solid px-3 py-1.5 text-label-sm font-medium text-on-accent disabled:opacity-50 pointer-coarse:min-h-11">{t('cloud.cowork.code.goOn')}</button>}
        <SecondaryButton onClick={() => void copy()} className="!min-h-0 !py-1.5 !text-label-sm pointer-coarse:!min-h-11">{copied === 'done' ? <><Check aria-hidden="true" className="me-1 inline size-4" />{t('common.copied')}</> : t('cloud.cowork.code.copy')}</SecondaryButton>
        <span role="status" className={copied === 'failed' ? 'text-label-sm text-destructive' : 'sr-only'}>{copied === 'failed' ? t('cloud.cowork.code.copyFailed') : copied === 'done' ? t('common.copied') : ''}</span>
      </div>
    </div>
  )
}

/** What it does now, while the answer is not there. **Thorough** shows what it has looked at too. */
export function LooksNow({ steps, depth }: { steps: readonly CoworkCodeStep[]; depth: CoworkCodeDepth }) {
  const { t } = useTranslation()
  const now = steps.at(-1)!
  const before = depth === 'thorough' ? steps.slice(-9, -1) : []
  return (
    <div className="code-now" data-code-steps={steps.length}>
      {before.length > 0 && <ol>{before.map((step, i) => <li key={steps.length - before.length + i}><Check aria-hidden="true" />{stepWords(step, t, true)}</li>)}</ol>}
      <p role="status" className="text-label text-secondary">{stepWords(now, t)} …</p>
    </div>
  )
}
