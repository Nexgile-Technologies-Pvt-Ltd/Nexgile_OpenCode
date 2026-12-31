/**
 * Quotes (FB-1): the words that matter in a feedback item, quoted in a theme.
 *
 * - `QuotedBody`: an item's text, plain text with its line breaks, the quoted parts underlined (a selection's
 *   highlight stays distinct from them);
 * - `useBodySelection`: the words a person selects inside that text, with where they are (UTF-16 offsets, as the server
 *   checks them);
 * - `QuoteForm`: **Quote in theme** for people who may triage: the selected words (or words typed, found in the text),
 *   a theme, and the button. It works by keyboard too: the words can be typed or pasted;
 * - `QuoteList`: the quotes of an item (with their themes) or of a theme (with their items), Remove for triagers.
 *
 * Every quote is text written by someone outside the organisation: React escapes it, it never becomes markup.
 */
import { useCallback, useEffect, useId, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { checkQuoteFields, FEEDBACK_QUOTE_LIMITS, type FeedbackQuote, type Theme } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { parseCommentMarkdown } from '../comments/read-markdown'
import { SPECS_AREA, SPECS_CONTROL, SPECS_LIST, SPECS_PANEL } from '../components/specs-styles'
import { Diagram } from '../design-docs/Diagram'
import { feedbackItemPath, themePath } from '../paths'
import { bodyParts, fieldProblem, quotePlace, type FeedbackProblem } from './model'
import { FeedbackProblemNotice, LabelledSelect } from './parts'
import { ThemeOptions } from './ThemeOptions'
import { useUnsentFields } from '../../studio/unsent'

/** The item's text with its quoted parts marked. */
export function QuotedBody({ body, quotes, bodyRef }: { body: string; quotes: readonly FeedbackQuote[]; bodyRef?: RefObject<HTMLParagraphElement> }) {
  const parts = bodyParts(body, quotes)
  return (
    <p ref={bodyRef} className={`${SPECS_PANEL} whitespace-pre-wrap break-words p-4 text-label sm:p-5`} data-feedback-body="">
      {parts.map((part) =>
        part.quoteIds.length > 0 ? (
          <mark key={part.start} className="rounded-sm bg-transparent text-foreground underline decoration-accent decoration-2 underline-offset-4" data-feedback-quote-mark={part.quoteIds.join(' ')}>
            {part.text}
          </mark>
        ) : (
          <span key={part.start}>{part.text}</span>
        ),
      )}
    </p>
  )
}

/**
 * The diagrams of an item's text (WRK-5), each drawn under it. The text itself stays as it was sent, because the quotes count its
 * letters.
 */
export function BodyDiagrams({ body }: { body: string }) {
  return parseCommentMarkdown(body).map((block, n) => (block.type === 'code' && block.isDiagram ? <Diagram key={n} source={block.text} withText={false} /> : null))
}

/** Where a DOM point is in `root`'s text, in UTF-16 code units (what `textContent` and the server count). */
function offsetIn(root: Node, node: Node, offset: number): number {
  const range = document.createRange()
  range.selectNodeContents(root)
  range.setEnd(node, offset)
  return range.toString().length
}

export interface Picked {
  text: string
  start: number
  end: number
}

/**
 * The words selected inside `root` (the part of a selection that falls in it), trimmed of spaces, or null. Updated on
 * every selection change; a selection that leaves the text keeps the last words picked, so pressing the form's button
 * (which moves the focus) does not lose them. `clear` forgets them (after they were quoted).
 *
 * While the browser translates the page, other words stand there than the item has: a place in them is none in the text, and would
 * quote words that nobody chose. `isTranslated` says so once somebody selects there.
 */
export function useBodySelection(root: RefObject<HTMLElement>, body: string): { picked: Picked | null; isTranslated: boolean; clear(): void } {
  const [picked, setPicked] = useState<Picked | null>(null)
  const [isTranslated, setTranslated] = useState(false)
  const clear = useCallback(() => setPicked(null), [])
  useEffect(() => {
    const read = () => {
      const el = root.current
      const selection = typeof document.getSelection === 'function' ? document.getSelection() : null
      if (!el || !selection || selection.rangeCount === 0 || selection.isCollapsed) return
      const range = selection.getRangeAt(0)
      if (!range.intersectsNode(el)) return
      const isOther = el.textContent !== body
      setTranslated(isOther)
      if (isOther) return setPicked(null)
      const start = el.contains(range.startContainer) ? offsetIn(el, range.startContainer, range.startOffset) : 0
      const end = el.contains(range.endContainer) ? offsetIn(el, range.endContainer, range.endOffset) : (el.textContent ?? '').length
      const place = quotePlace(body, body.slice(start, end), { start, end })
      if (place) setPicked(place)
    }
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [root, body])
  return { picked, isTranslated, clear }
}

export interface QuoteFormProps {
  itemId: string
  body: string
  themes: readonly Theme[]
  picked: Picked | null
  /** Somebody selected words of a translation of the text (`useBodySelection`). */
  isTranslated?: boolean
  busy: boolean
  problem: FeedbackProblem | null
  onQuote(input: { themeId: string; text: string; start: number; end: number }): void
}

/** Where the words of a quote stay that somebody began and did not send. */
export const unsentQuote = (itemId: string): string => `feedback.${itemId}.quote`

/** **Quote in theme**: the words (selected in the text above, or typed), the theme they back, and the button. */
export function QuoteForm({ itemId, body, themes, picked, isTranslated = false, busy, problem, onQuote }: QuoteFormProps) {
  const { t } = useTranslation()
  const id = useId()
  // what was begun is there again when the person comes back to the message (EAS-3), or signs in again
  const { fields: { words, themeId }, type } = useUnsentFields(unsentQuote(itemId), { words: picked?.text ?? '', themeId: '' })
  const setWords = useCallback((next: string) => type('words', next), [type])
  const setThemeId = (next: string) => type('themeId', next)
  const [local, setLocal] = useState<FeedbackProblem | null>(null)
  // new words selected in the text replace what the field holds
  useEffect(() => {
    if (picked) {
      setWords(picked.text)
      setLocal(null)
    }
  }, [picked, setWords])
  const open = themes.filter((th) => th.status !== 'archived')
  const shown = local ?? problem
  const wordsError = shown?.field === 'text' ? t(shown.key, shown.values) : null
  const themeError = shown?.key === 'specs.feedback.quotes.errors.noTheme' ? t(shown.key) : null
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      aria-busy={busy}
      data-quote-form=""
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        const place = quotePlace(body, words, picked)
        if (!words.trim()) return setLocal(fieldProblem({ field: 'body.text', rule: 'required' }))
        if (!place) return setLocal(fieldProblem({ field: 'body.text', rule: 'not_in_item' }))
        const found = checkQuoteFields(place, body)
        if (found) return setLocal(fieldProblem(found))
        if (!themeId) return setLocal({ key: 'specs.feedback.quotes.errors.noTheme' })
        setLocal(null)
        onQuote({ themeId, ...place })
      }}
    >
      <p className="text-label-sm text-foreground/70" id={`${id}-help`}>{t('specs.feedback.quotes.help')}</p>
      <p role="status" className="text-label-sm empty:sr-only" data-quote-translated="">{isTranslated && t('specs.feedback.quotes.translated')}</p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-words`} className="text-label-sm font-medium">{t('specs.feedback.quotes.words')}</label>
        <textarea
          id={`${id}-words`}
          name="words"
          rows={2}
          maxLength={FEEDBACK_QUOTE_LIMITS.textChars * 2}
          value={words}
          aria-invalid={wordsError ? true : undefined}
          aria-describedby={wordsError ? `${id}-words-error` : `${id}-help`}
          onChange={(event) => setWords(event.target.value)}
          className={SPECS_AREA}
          data-quote-words=""
        />
        {wordsError && <p id={`${id}-words-error`} className="text-label-sm text-destructive">{wordsError}</p>}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <LabelledSelect
          inPanel
          id={`${id}-theme`}
          label={t('specs.feedback.quotes.theme')}
          value={themeId}
          onChange={(event) => setThemeId(event.target.value)}
          aria-invalid={themeError ? true : undefined}
          aria-describedby={themeError ? `${id}-theme-error` : undefined}
          disabled={busy}
          data-quote-theme=""
        >
          <option value="">{t('specs.feedback.quotes.pickTheme')}</option>
          <ThemeOptions themes={open} />
        </LabelledSelect>
        <PrimaryButton type="submit" className={`${SPECS_CONTROL} shrink-0 text-label-sm`} disabled={busy || open.length === 0} data-quote-submit="">
          {busy ? t('specs.feedback.quotes.quoting') : t('specs.feedback.quotes.submit')}
        </PrimaryButton>
      </div>
      {themeError && <p id={`${id}-theme-error`} className="text-label-sm text-destructive">{themeError}</p>}
      {open.length === 0 && <p className="text-label-sm text-foreground/70" data-quote-no-themes="">{t('specs.feedback.quotes.noThemes')}</p>}
      <FeedbackProblemNotice problem={shown && !shown.field && !themeError ? shown : null} />
    </form>
  )
}

export interface QuoteListProps {
  orgSlug: string
  projectKey: string
  quotes: readonly FeedbackQuote[]
  /** On an item, each quote names its theme; on a theme, its item. */
  of: 'item' | 'theme'
  canTriage: boolean
  busy?: string | null
  onRemove(quoteId: string): void
}

export function QuoteList({ orgSlug, projectKey, quotes, of, canTriage, busy, onRemove }: QuoteListProps) {
  const { t } = useTranslation()
  return (
    <ul className={SPECS_LIST} data-quotes-list={of}>
      {quotes.map((quote) => {
        const source = of === 'item' ? quote.theme : quote.item
        const href = of === 'item' ? themePath(orgSlug, projectKey, quote.theme.key) : feedbackItemPath(orgSlug, projectKey, quote.item.key)
        return (
          <li key={quote.id} className="flex flex-col gap-1.5 px-3 py-2.5 text-label-sm" data-quote={quote.id}>
            <blockquote className="whitespace-pre-wrap break-words border-l-2 border-accent/60 pl-3 text-label" data-quote-text="">{quote.text}</blockquote>
            <div className="flex flex-wrap items-center gap-2 pl-3">
              <ShellLink href={href} className="min-w-0 break-words underline-offset-2 hover:underline" data-quote-source={source.key}>
                <span className="font-mono">{source.key}</span> {source.title}
              </ShellLink>
              {canTriage && (
                <SecondaryButton onClick={() => onRemove(quote.id)} disabled={Boolean(busy)} aria-label={t('specs.feedback.quotes.removeLabel', { key: source.key })} data-quote-remove="">
                  {busy === quote.id ? t('specs.feedback.quotes.removing') : t('specs.feedback.quotes.remove')}
                </SecondaryButton>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
