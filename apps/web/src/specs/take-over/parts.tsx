/** Small pieces that the list and the reader of **Take over** share (BIG-2). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PagesToTake, PageToTake } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { useOnlyReadWords } from '../components/only-read'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { madePath, typeWords } from './model'
import type { Said } from './use-pages'

export interface PagePlace {
  orgSlug: string
  projectKey: string
}

/** "61 criteria", or what it is where a page has none. */
export function PageFacts({ page }: { page: PageToTake }) {
  const { t } = useTranslation()
  if (page.criteria === 0) return <span>{typeWords(page, t)}</span>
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
        ? [t('specs.takeOver.wasThere', { title: page.title })]
        : [
            t('specs.takeOver.done', { title: page.title }),
            ...(took.short > 0 ? [t('specs.takeOver.short', { count: took.short, n: formatNumber(took.short) })] : []),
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
