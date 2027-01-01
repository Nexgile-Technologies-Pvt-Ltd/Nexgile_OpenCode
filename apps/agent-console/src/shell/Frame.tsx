/** The frame around every page: the areas, the pages that the roles allow, the language and the way out. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { fillsFromAbove } from '@nexgile/ui/from-above'
import { LANGUAGE_NAMES, LANGUAGES, type Language, type TextKey } from '../i18n/index.ts'
import { hasWork, isInNavigation, PAGE_GROUPS, type PageGroup, PAGES, type AreaOfMe } from '../pages/index.ts'
import { areaPath, workPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { Icon } from '../ui/Icon.tsx'
import { Link } from '../ui/Link.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { PRODUCT } from '../ui/product.ts'
import { AfterRestore } from './AfterRestore.tsx'
import { Help } from './Help.tsx'
import { Notices } from './Notices.tsx'
import { useSignOut } from './use-sign-out.ts'

export const SELECT = 'min-h-9 pointer-coarse:min-h-11 max-w-full min-w-0 truncate rounded-lg border border-control bg-paper px-3 text-label-sm'

export function LanguageChoice() {
  const { texts, setLanguage } = useConsole()
  return (
    <select aria-label={texts.t('shell.language')} value={texts.language} onChange={(event) => setLanguage(event.target.value as Language)} className={SELECT}>
      {LANGUAGES.map((language) => (
        <option key={language} value={language} lang={language}>
          {LANGUAGE_NAMES[language]}
        </option>
      ))}
    </select>
  )
}

function AreaChoice({ areas, area, page }: { areas: readonly AreaOfMe[]; area: AreaOfMe | null; page: string }) {
  const { address } = useConsole()
  const { t } = useTexts()
  const id = useId()
  if (areas.length === 1 && area) return <p className="min-w-0 font-medium wrap-anywhere">{area.name}</p>
  return (
    <div className="flex min-w-0 items-center gap-2">
      <label htmlFor={id} className="text-label text-secondary">
        {t('shell.area')}
      </label>
      <select id={id} value={area?.id ?? ''} onChange={(event) => address.go(areaPath(event.target.value, ...(page ? [page] : [])))} className={SELECT}>
        {area === null && <option value="">{t('shell.chooseArea')}</option>}
        {areas.map(({ id: value, name }) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </div>
  )
}

const ENTRY = 'flex min-h-9 pointer-coarse:min-h-11 items-center rounded-lg px-3 py-2 text-label-sm font-medium text-secondary break-words hover:bg-fill-hover hover:text-foreground'

const GROUPS: Record<PageGroup, TextKey> = { work: 'shell.group.work', knowledge: 'shell.group.knowledge', setUp: 'shell.group.setUp' }

/** The pages of an area, in groups; whoever sees the pages of one group only needs no heading for it. A narrow window has them behind a button: there are more than twenty, and the page itself would begin below them. */
function PageList({ area, page }: { area: AreaOfMe; page: string }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  const pages = PAGES.filter((one) => isInNavigation(one, area))
  const groups = PAGE_GROUPS.filter((group) => pages.some((one) => one.group === group))
  const from = PAGES.find(({ path }) => path === page)?.isByLink
  const now = typeof from === 'string' ? from : page
  const here = pages.find(({ path }) => path === now)
  const close = () => setOpen(false)
  const list = useRef<HTMLDivElement>(null)
  // beside a wide page the list scrolls by itself, so the entry that is open can be out of sight
  useEffect(() => {
    const [room, entry] = [list.current, list.current?.querySelector('[aria-current=page]')]
    if (!room || !entry) return
    const [around, its] = [room.getBoundingClientRect(), entry.getBoundingClientRect()]
    if (its.top < around.top || its.bottom > around.bottom) room.scrollTop += its.top - around.top - (around.height - its.height) / 2
  }, [now])
  return (
    <nav aria-label={t('shell.pages')} className="border-b border-subtle bg-sunken p-2 print:hidden md:w-56 md:shrink-0 md:border-e md:border-b-0 md:p-3 md:py-5">
      <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)} className={`${ENTRY} w-full gap-2 md:hidden`}>
        {here && <span className="min-w-0 truncate text-foreground">{t(here.title)}</span>}
        <span className={here ? 'ms-auto shrink-0' : ''}>{t('shell.allPages')}</span>
        <Icon name="down" className={isOpen ? 'rotate-180' : ''} />
      </button>
      <div ref={list} id={id} className={`${isOpen ? 'mt-1 flex' : 'hidden'} flex-col gap-3 md:sticky md:top-5 md:-mx-3 md:mt-0 md:flex md:max-h-[calc(100dvh-6rem)] md:overflow-y-auto md:px-3 md:[scrollbar-width:thin]`}>
        {groups.map((group) => (
          <div key={group}>
            {groups.length > 1 && (
              <p id={`${id}-${group}`} className="px-3 pb-1 text-label-sm text-secondary">
                {t(GROUPS[group])}
              </p>
            )}
            <ul aria-labelledby={groups.length > 1 ? `${id}-${group}` : undefined} className="flex flex-wrap gap-1 md:flex-col md:flex-nowrap md:gap-0">
              {pages
                .filter((one) => one.group === group)
                .map(({ path, title }) => (
                  <li key={path}>
                    <Link to={areaPath(area.id, path)} aria-current={path === now ? 'page' : undefined} onClick={close} className={`${ENTRY} aria-[current=page]:bg-accent-tint aria-[current=page]:font-semibold aria-[current=page]:text-accent`}>
                      {t(title)}
                    </Link>
                  </li>
                ))}
            </ul>
          </div>
        ))}
        {hasWork(area) && (
          <div className="md:border-t md:border-subtle md:pt-3">
            <Link to={workPath(area.id)} className={ENTRY}>
              {t('shell.work')}
            </Link>
          </div>
        )}
      </div>
    </nav>
  )
}

export interface FrameProps {
  me: { id: string; name: string; areas: readonly AreaOfMe[] }
  area: AreaOfMe | null
  /** The page that is open, or an empty text. */
  page: string
  children: ReactNode
}

export function Frame({ me, area, page, children }: FrameProps) {
  const { t } = useTexts()
  const main = useRef<HTMLElement>(null)
  useLayoutEffect(() => fillsFromAbove(main.current!), [])
  const known = useAnswer('me.get')
  const { signOut, isLeaving, lost } = useSignOut()
  return (
    <div className="flex min-h-dvh flex-col">
      <button type="button" onClick={() => main.current?.focus()} className="sr-only focus:not-sr-only focus:absolute focus:z-floating-menu focus:m-2 focus:rounded-md focus:bg-floating focus:px-3 focus:py-2">
        {t('shell.skip')}
      </button>
      <header className="flex min-h-12 w-full flex-wrap items-center gap-x-4 gap-y-2 border-b border-subtle bg-paper px-2 py-2 sm:min-h-14 sm:px-8 print:hidden">
        <Link to="" className="rounded-md py-0.5 text-label-lg font-semibold hover:text-accent">
          {PRODUCT}
        </Link>
        {me.areas.length > 0 && <AreaChoice areas={me.areas} area={area} page={page} />}
        <div className="ms-auto flex min-w-0 flex-wrap items-center gap-2">
          <span title={me.name} className="min-w-0 truncate text-label text-secondary">{me.name}</span>
          {area && <Help key={area.id} area={area} me={me.id} isAtWork={false} />}
          <LanguageChoice />
          <Button disabled={isLeaving} onClick={signOut}>{t('shell.signOut')}</Button>
        </div>
      </header>
      <div className="print:hidden">
        <Notices>{lost && <NoAnswer text="shell.signOut.unsure" at={known.at} lost={lost} />}</Notices>
      </div>
      {area && <AfterRestore key={area.id} area={area} />}
      <div className="flex flex-1 flex-col md:flex-row">
        {area && <PageList key={area.id} area={area} page={page} />}
        <main ref={main} tabIndex={-1} data-tour-room="" className="min-w-0 max-w-full flex-1 bg-paper px-4 pt-3 pb-4 sm:px-8 sm:pt-6 sm:pb-10">
          {children}
        </main>
      </div>
    </div>
  )
}
