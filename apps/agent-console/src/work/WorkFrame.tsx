/** The frame of the pages for employees: the sign and the name of the company, the three pages, and the way out. */
import { useEffect, useId, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react'
import { fillsFromAbove } from '@nexgile/ui/from-above'
import { type AreaOfMe, isHere } from '../pages/index.ts'
import { AfterRestore } from '../shell/AfterRestore.tsx'
import { LanguageChoice, SELECT } from '../shell/Frame.tsx'
import { Help } from '../shell/Help.tsx'
import { Notices } from '../shell/Notices.tsx'
import { useSignOut } from '../shell/use-sign-out.ts'
import { workPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { Link } from '../ui/Link.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { visible } from '../ui/outside.ts'
import { Sign } from './Sign.tsx'
import { type Look, WORK_PAGES } from './work-pages.ts'

export interface WorkFrameProps {
  me: { id: string; name: string }
  /** Those with pages for employees. */
  areas: readonly AreaOfMe[]
  area: AreaOfMe | null
  page: string
  look: Look
  /** With a `Main` in it. */
  children: ReactNode
}

export function WorkFrame({ me, areas, area, page, look, children }: WorkFrameProps) {
  const { t } = useTexts()
  const known = useAnswer('me.get')
  const { signOut, isLeaving, lost } = useSignOut()
  const name = area && visible(look?.name ?? area.name)
  const waiting = useId()
  // what takes the focus must not lie under the bar that stays at the top (style.css)
  useEffect(() => {
    document.documentElement.classList.add('at-work')
    return () => document.documentElement.classList.remove('at-work')
  }, [])
  const frame = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => fillsFromAbove(frame.current!), [])
  return (
    <div ref={frame} className="flex min-h-dvh flex-col bg-paper">
      <button type="button" onClick={() => document.querySelector<HTMLElement>('main')?.focus()} className="sr-only focus:not-sr-only focus:absolute focus:z-floating-menu focus:m-2 focus:rounded-md focus:bg-floating focus:px-3 focus:py-2">
        {t('shell.skip')}
      </button>
      <header className="z-sticky flex min-h-14 w-full flex-wrap items-center gap-x-4 gap-y-2 border-b border-subtle bg-paper px-3 py-2 sm:px-5 md:sticky md:top-0 md:h-14 md:flex-nowrap print:hidden">
        {area && name !== null && (
          <Link to={workPath(area.id)} className="flex min-h-9 max-w-full min-w-0 items-center gap-2 rounded-md text-label-lg font-semibold hover:text-accent pointer-coarse:min-h-11 md:max-w-72">
            <Sign sign={look?.sign ?? null} name={name} />
            <span className="truncate" title={name}>{name}</span>
          </Link>
        )}
        {area && (
          <nav aria-label={t('shell.pages')} className="order-last w-full md:order-none md:w-auto">
            <ul className="flex flex-wrap gap-1">
              {WORK_PAGES.filter((one) => isHere(one, area)).map(({ path, title }) => (
                <li key={path}>
                  <Link
                    to={workPath(area.id, path)}
                    data-tour-at={path}
                    aria-current={path === page ? 'page' : undefined}
                    aria-describedby={path === 'cases' ? waiting : undefined}
                    className="flex min-h-9 items-center rounded-lg px-2 py-1.5 whitespace-nowrap sm:px-3 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground aria-[current=page]:bg-fill-selected aria-[current=page]:font-semibold aria-[current=page]:text-foreground pointer-coarse:min-h-11"
                  >
                    {t(title)}
                    {path === 'cases' && <Waiting area={area} id={waiting} />}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-2 md:flex-nowrap">
          {area && areas.length > 1 && <AreaChoice areas={areas} area={area} page={page} />}
          <span className="hidden min-w-0 truncate text-label text-secondary lg:inline">{visible(me.name)}</span>
          {area && <Help key={area.id} area={area} me={me.id} isAtWork />}
          <LanguageChoice />
          <Button className="shrink-0" disabled={isLeaving} onClick={signOut}>
            {t('shell.signOut')}
          </Button>
        </div>
      </header>
      <div className="print:hidden">
        <Notices>{lost && <NoAnswer text="shell.signOut.unsure" at={known.at} lost={lost} />}</Notices>
      </div>
      {/* that the actions wait, and nothing of what an operator does about it */}
      {area && <AfterRestore area={{ id: area.id, roles: [] }} />}
      {children}
    </div>
  )
}

/** The content of a page. What stands beside it, such as the list of the conversations, is not in it. */
export function Main({ className = '', ...rest }: HTMLAttributes<HTMLElement>) {
  return <main tabIndex={-1} data-tour-room="" className={`min-w-0 max-w-full flex-1 bg-paper px-4 pt-4 pb-6 sm:px-8 sm:pt-6 ${className}`} {...rest} />
}

/** As often as the page of the cases asks (inbox/often.ts), so that a number does not stay where nothing waits any more. */
const WAITING_MS = 5000
const MOST_WAITING = 99

/** How much waits for the person, beside the name of the page where it stands. */
function Waiting({ area, id }: { area: AreaOfMe; id: string }) {
  const { t } = useTexts()
  const count = useAnswer('inbox.count', { params: { area: area.id } }, { every: WAITING_MS }).data?.yours ?? 0
  return (
    <>
      {count > 0 && (
        <span aria-hidden="true" className="ms-1.5 min-w-5 rounded-full bg-accent-solid px-1.5 text-center text-label font-semibold text-on-accent tabular-nums forced-colors:border">
          {count > MOST_WAITING ? `${MOST_WAITING}+` : count}
        </span>
      )}
      <span id={id} hidden>
        {count > 0 && t('work.cases.waiting', { count })}
      </span>
    </>
  )
}

function AreaChoice({ areas, area, page }: { areas: readonly AreaOfMe[]; area: AreaOfMe; page: string }) {
  const { address } = useConsole()
  const { t } = useTexts()
  const id = useId()
  return (
    <>
      <label htmlFor={id} className="sr-only">
        {t('shell.area')}
      </label>
      <select id={id} value={area.id} onChange={(event) => address.go(workPath(event.target.value, ...(page ? [page] : [])))} className={`${SELECT} max-w-40 sm:max-w-60`}>
        {areas.map(({ id: value, name }) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </>
  )
}
