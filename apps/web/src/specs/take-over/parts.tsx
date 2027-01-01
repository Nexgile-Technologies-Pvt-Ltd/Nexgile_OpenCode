/** Small pieces that the list and the reader of **Take over** share (BIG-2). */
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PagesToTake, PageToTake } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { Notice } from '../../pages/page-parts'
import { useOnlyReadWords } from '../components/only-read'
import { ShellLink } from '../components/parts'
import { SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import { changeWords, isSentHere, isWithAnother, madePath, pageKey, typeWords } from './model'
import type { Said } from './use-pages'
import type { Sent } from './use-send'

export interface PagePlace {
  orgSlug: string
  projectKey: string
}

/** "61 criteria", or what it is where a page has none: a system design, or a change of a page that exists. */
export function PageFacts({ page }: { page: PageToTake }) {
  const { t } = useTranslation()
  if (page.criteria === 0) return <span>{changeWords(page, t) ?? typeWords(page, t)}</span>
  return <span>{t('specs.takeOver.criteria', { count: page.criteria, n: formatNumber(page.criteria) })}</span>
}

/** What the last press did. It stands there for a screen reader before there is anything to say. */
export function SaidLine({ said, place }: { said: Said | null; place: PagePlace }) {
  const { t } = useTranslation()
  let words: ReactNode = null
  if (said) {
    const { page, took } = said
    const href = madePath(place.orgSlug, place.projectKey, page)
    const sentences =
      took.is === 'there'
        ? [t(page.change ? 'specs.takeOver.change.wasThere' : 'specs.takeOver.wasThere', { title: page.title })]
        : [
            t(page.change ? 'specs.takeOver.change.done' : 'specs.takeOver.done', { title: page.title }),
            ...(took.short > 0 ? [t(page.change ? 'specs.takeOver.change.short' : 'specs.takeOver.short', { count: took.short, n: formatNumber(took.short) })] : []),
            ...(took.sourcesLeft > 0 ? [t('specs.takeOver.sourcesLeft', { count: took.sourcesLeft, n: formatNumber(took.sourcesLeft) })] : []),
          ]
    words = (
      <p className="sticky top-2 z-10 min-w-0 rounded-lg border border-border bg-raised px-3 py-2 text-label-sm wrap-anywhere shadow-thin" data-take-over-said={took.is}>
        {sentences.join(' ')}{' '}
        {href && <ShellLink href={href} className={`${SPECS_LINK} text-accent`} aria-label={t('specs.takeOver.openOf', { title: page.title })}>{t('specs.takeOver.open')}</ShellLink>}
      </p>
    )
  }
  return <div role="status" className="contents">{words}</div>
}

/** BIG-3: with whom pages are after they were sent, or that they are back. The keyboard goes on here when the button that was pressed is gone. */
export function SentLine({ said }: { said: Sent | null }) {
  const { t } = useTranslation()
  const box = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (said && isFocusLost()) box.current?.focus()
  }, [said])
  const n = said && { count: said.count, n: formatNumber(said.count) }
  return (
    <div role="status" data-press-result="" className="contents">
      {said && <p ref={box} tabIndex={-1} className="min-w-0 rounded-lg border border-border bg-raised px-3 py-2 text-label-sm wrap-anywhere outline-none" data-take-over-sent={said.count}>{said.to === null ? t('specs.takeOver.send.back', n!) : t('specs.takeOver.send.done', { ...n!, name: said.to })}</p>}
    </div>
  )
}

/** BIG-3: from whom a page came, or whom it was sent to, with the way back. Nothing for one that was not sent. */
export function SentWords({ page, isBusy, onTakeBack }: { page: PageToTake; isBusy: boolean; onTakeBack: ((page: PageToTake) => void) | null }) {
  const { t } = useTranslation()
  if (isSentHere(page)) return <p className="text-label-sm wrap-anywhere text-foreground/70" data-page-sent="here">{page.sent!.by ? t('specs.takeOver.send.fromBy', { name: page.sent!.by.name }) : t('specs.takeOver.send.fromSomebody')}</p>
  if (!isWithAnother(page)) return null
  return (
    <p className="text-label-sm wrap-anywhere text-foreground/70" data-page-sent="away">
      {t('specs.takeOver.send.sentTo', { name: page.sent!.to.name })}{' '}
      {onTakeBack && (
        <button type="button" className={`${SPECS_LINK_ACTION} text-accent pointer-coarse:min-h-11`} disabled={isBusy} aria-label={isBusy ? undefined : t('specs.takeOver.send.takeItBackOf', { title: page.title })} onClick={() => onTakeBack(page)} data-page-take-back={pageKey(page)}>
          {t(isBusy ? 'specs.takeOver.send.takingBack' : 'specs.takeOver.send.takeItBack')}
        </button>
      )}
    </p>
  )
}

/** Why there is no button, and who can press it. */
export function WhoMay({ pages }: { pages: Pick<PagesToTake, 'mayTake' | 'whoMay'> }) {
  const { t, i18n } = useTranslation()
  const onlyRead = useOnlyReadWords()
  if (pages.mayTake) return null
  const names = formatList(pages.whoMay, { locale: i18n.language || 'en', type: 'disjunction' })
  return (
    <div data-take-over-who={pages.whoMay.length}>
      <Notice tone="info">{onlyRead ?? (pages.whoMay.length > 0 ? t('specs.takeOver.whoMay', { people: names }) : t('specs.takeOver.mayNot'))}</Notice>
    </div>
  )
}
