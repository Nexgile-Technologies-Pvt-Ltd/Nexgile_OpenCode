/** A search or a filter that finds nothing (HLP-3): what was looked for, and one press that shows everything again. Not the empty page of a place. */
import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchX } from 'lucide-react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatList } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'

export interface NothingFoundProps {
  /** What was typed. */
  words?: string
  /** The filters that are on, as the page names them. */
  filters?: readonly string[]
  /** One of them is "assigned to me", which is somebody else for each person who opens the same link. */
  isMine?: boolean
  onClear(): void
  /** Another way on, below the button. */
  children?: ReactNode
}

export function NothingFound({ words = '', filters = [], isMine = false, onClear, children }: NothingFoundProps) {
  const { t, i18n } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const query = words.replace(/\s+/g, ' ').trim()
  const names = formatList(filters, { locale: i18n.language || 'en' })
  const said = query && names ? t('specs.help.nothing.both', { words: query, filters: names }) : names ? t('specs.help.nothing.filters', { filters: names }) : query ? t('specs.help.nothing.words', { words: query }) : t('specs.help.nothing.some')
  return (
    <div ref={box} className="flex min-w-0 flex-col items-center gap-3 px-4 py-8 text-center wrap-anywhere" data-nothing-found="">
      <SearchX aria-hidden="true" className="size-6 text-secondary" />
      <p role="status" data-press-result="" className="max-w-xl text-label text-pretty">{said}</p>
      {isMine && <p className="max-w-xl text-label-sm text-pretty text-secondary" data-nothing-mine="">{t('specs.help.nothing.mine')}</p>}
      <SecondaryButton
        className="min-h-9 max-sm:min-h-11 pointer-coarse:min-h-11"
        onClick={() => {
          const page = box.current?.closest('main')
          onClear()
          // the button goes with what it says: the person goes on at the search, or at the page's name
          focusSoon(() => page?.querySelector<HTMLElement>('input[type="search"]') ?? page?.querySelector<HTMLElement>('h1'))
        }}
        data-nothing-clear=""
      >
        {t(names ? 'specs.help.nothing.clearAll' : 'specs.help.nothing.clearWords')}
      </SecondaryButton>
      {children}
    </div>
  )
}
