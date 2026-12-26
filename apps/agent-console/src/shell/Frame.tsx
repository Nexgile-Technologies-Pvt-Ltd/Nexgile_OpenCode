/** The frame around every page: the areas, the pages that the roles allow, the language and the way out. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../api/client.ts'
import { LANGUAGE_NAMES, LANGUAGES, type Language } from '../i18n/index.ts'
import { isInNavigation, PAGES, type AreaOfMe } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConnection, useConsole, useTexts } from '../state/console.tsx'
import { Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { Link } from '../ui/Link.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { PRODUCT } from '../ui/product.ts'
import { AfterRestore } from './AfterRestore.tsx'
import { Notices } from './Notices.tsx'

const SELECT = 'min-h-8 pointer-coarse:min-h-11 max-w-full min-w-0 truncate rounded-md border border-control bg-paper px-2 text-label'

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
  if (areas.length === 1 && area) return <p className="min-w-0 truncate font-medium">{area.name}</p>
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

export interface FrameProps {
  me: { name: string; areas: readonly AreaOfMe[] }
  area: AreaOfMe | null
  /** The page that is open, or an empty text. */
  page: string
  children: ReactNode
}

export function Frame({ me, area, page, children }: FrameProps) {
  const { client, address } = useConsole()
  const { t } = useTexts()
  const main = useRef<HTMLElement>(null)
  const known = useAnswer('me.get')
  const { signedOut } = useConnection()
  const [leaving, setLeaving] = useState<'no' | 'sends' | Lost>('no')
  const toFirstPage = (): void => location.assign(address.base)
  const signOut = async () => {
    setLeaving('sends')
    try {
      await client('sign_in.end')
    } catch (error) {
      // whoever leaves a computer to others has to know that they are still signed in. A no says that they were not
      if (!(error instanceof ApiError)) return setLeaving(new Lost())
    }
    toFirstPage()
  }
  const isOut = leaving instanceof Lost && signedOut
  useEffect(() => {
    if (isOut) toFirstPage()
  }, [isOut])
  return (
    <div className="flex min-h-dvh flex-col">
      <button type="button" onClick={() => main.current?.focus()} className="sr-only focus:not-sr-only focus:absolute focus:z-floating-menu focus:m-2 focus:rounded-md focus:bg-floating focus:px-3 focus:py-2">
        {t('shell.skip')}
      </button>
      <header className="flex print:hidden flex-wrap items-center gap-x-4 gap-y-2 border-b border-subtle px-4 py-2">
        <Link to="" className="font-semibold">
          {PRODUCT}
        </Link>
        {me.areas.length > 0 && <AreaChoice areas={me.areas} area={area} page={page} />}
        <div className="ms-auto flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 truncate text-label text-secondary">{me.name}</span>
          <LanguageChoice />
          <Button disabled={leaving === 'sends'} onClick={() => void signOut()}>{t('shell.signOut')}</Button>
        </div>
      </header>
      <div className="print:hidden">
        <Notices>{leaving instanceof Lost && <NoAnswer text="shell.signOut.unsure" at={known.at} lost={leaving} />}</Notices>
      </div>
      {area && <AfterRestore key={area.id} area={area} />}
      <div className="flex flex-1 flex-col md:flex-row">
        {area && (
          <nav aria-label={t('shell.pages')} className="px-2 py-2 print:hidden md:w-52 md:shrink-0 md:py-4">
            <ul className="flex flex-wrap gap-1 md:flex-col">
              {PAGES.filter((one) => isInNavigation(one, area)).map(({ path, title }) => (
                <li key={path}>
                  <Link
                    to={areaPath(area.id, path)}
                    aria-current={path === page ? 'page' : undefined}
                    className="flex min-h-8 pointer-coarse:min-h-11 items-center rounded-md px-3 text-label hover:bg-fill-hover aria-[current=page]:bg-fill-selected aria-[current=page]:font-semibold"
                  >
                    {t(title)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <main ref={main} tabIndex={-1} className="min-w-0 flex-1 bg-paper px-4 py-6 md:rounded-ss-lg md:px-8">
          {children}
        </main>
      </div>
    </div>
  )
}
