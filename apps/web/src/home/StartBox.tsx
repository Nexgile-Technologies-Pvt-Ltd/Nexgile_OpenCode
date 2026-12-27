/**
 * The one box of the first page: a person writes what they want to get done, and the button leads to the product that fits
 * the words (`suggest-product.ts`). Enter starts, Shift+Enter is a new line. The words travel in the tab's memory only
 * (`draft.ts`).
 */
import { useId, useLayoutEffect, useRef, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { navigateShell } from '../shell/router'
import { handOver } from './draft'
import { PRODUCTS, startPath } from './products'
import { isAboutCode, type HomeProduct } from './suggest-product'

/** What an agent takes as one message (`AGENT_CHAT_LIMITS.messageChars` is less than a spec's description may be). */
export const START_TEXT_MAX = 10_000

export function StartBox({ orgSlug, text, onText, product, slim, hasCode }: {
  orgSlug: string
  text: string
  onText(text: string): void
  /** The product that fits the words; null while there are none. */
  product: HomeProduct | null
  /** One line high, below the things that wait. */
  slim: boolean
  /** The organisation connected repositories: a task about code is asked where it is. */
  hasCode: boolean
}) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const words = product ? PRODUCTS[product] : null
  useLayoutEffect(() => {
    // the box is as high as its words, up to ten lines
    const area = box.current
    if (!area) return
    area.style.height = 'auto'
    area.style.height = `${area.scrollHeight}px`
  }, [text, slim])

  const start = () => {
    if (product === null) return box.current?.focus()
    handOver(product, orgSlug, { text, isWhereAsked: hasCode && isAboutCode(text) })
    navigateShell(startPath(orgSlug, product))
  }
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    start()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    start()
  }
  return (
    <form onSubmit={onSubmit} className="home-box" data-slim={slim || undefined} data-home-box="">
      <label htmlFor={id} className="sr-only">{t('web.home.box.label')}</label>
      <textarea
        ref={box} id={id} rows={1} value={text} maxLength={START_TEXT_MAX} dir="auto"
        placeholder={slim ? t('web.home.box.next') : t('web.home.box.placeholder')}
        aria-describedby={`${id}-reason`}
        onChange={event => onText(event.target.value)} onKeyDown={onKeyDown}
      />
      <div className="home-box-foot">
        <p id={`${id}-reason`} role="status" data-home-reason={product ?? ''}>{words ? t(words.reason) : slim ? '' : t('web.home.box.hint')}</p>
        <button type="submit" className="home-button" data-area={product ?? 'agents'} data-home-start="">
          {words ? t(words.start) : t('web.home.box.start')}
          <ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
        </button>
      </div>
    </form>
  )
}
