/** The small parts of the pane: buttons, signs, and a list that opens. They are here because the Console and Studio have different ones, and the pane is one. */
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'

/** Before the browser paints. Where there is none, as in a test that only wants the words, nothing is measured. */
export const useBeforePaint = typeof document === 'undefined' ? useEffect : useLayoutEffect

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]'
const SHAPE = `inline-flex min-h-8 max-w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-label-sm font-medium wrap-anywhere disabled:cursor-default disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${FOCUS}`
export const BUTTON = `${SHAPE} border border-border bg-paper enabled:hover:bg-fill-hover aria-pressed:border-[var(--border-control)] aria-pressed:bg-sunken`
export const MAIN = `${SHAPE} bg-accent-solid text-on-accent enabled:hover:brightness-95`
export const QUIET = `${SHAPE} enabled:hover:bg-fill-hover`
export const LINK = `min-h-6 cursor-pointer rounded-sm font-medium text-accent underline-offset-2 hover:underline pointer-coarse:min-h-11 ${FOCUS}`
export const FIELD = `min-h-8 min-w-0 rounded-md border border-[var(--border-control)] bg-paper px-2 py-1 text-label pointer-coarse:min-h-11 pointer-coarse:text-[1rem] ${FOCUS}`

const SIGNS = {
  back: 'M15 5l-7 7 7 7', on: 'M9 5l7 7-7 7', cross: 'M6 6l12 12M18 6 6 18', filter: 'M4 6h16M7 12h10M10 18h4', down: 'M6 9l6 6 6-6', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', check: 'M4 12.5 9.5 18 20 7',
  large: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7', small: 'M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7', pen: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  page: 'M3 5h18v14H3zM3 9h18M6 7v.01M8.5 7v.01', chart: 'M4 4v16h16M8 16v-4M12 16V8M16 16v-6', table: 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14', document: 'M6 2h9l5 5v15H6zM14 2v6h6M9.5 13h7M9.5 17h5', diagram: 'M4 4h7v5H4zM13 15h7v5h-7zM7.5 9v8.5H13',
  picture: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7.4 10a1.6 1.6 0 1 0 3.2 0 1.6 1.6 0 1 0-3.2 0M4 19l6-6 4 4 3-3 4 4', code: 'M9 7l-5 5 5 5M15 7l5 5-5 5',
} as const
export type SignName = keyof typeof SIGNS
/** Each repeats what stands beside it in words. */
export const Sign = ({ name }: { name: SignName }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0"><path d={SIGNS[name]} /></svg>
)

/** A button with a few things to choose from. It closes when somebody goes on elsewhere, and with Escape. */
export function Choice({ label, isUp, isOff = false, children }: { label: ReactNode; /** It opens over the button: that stands at the end of the window. */ isUp: boolean; isOff?: boolean; children(close: () => void): ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null)
  const close = (): void => box.current?.removeAttribute('open')
  useEffect(() => {
    const away = ({ target }: Event): void => { if (!box.current?.contains(target as Node)) close() }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away) }
  }, [])
  return (
    <details ref={box} className="relative" data-sheet-save="" onKeyDown={(event) => {
      if (event.key !== 'Escape' || !box.current?.open) return
      event.stopPropagation()
      event.preventDefault()
      close()
      box.current.querySelector('summary')?.focus()
    }}>
      <summary aria-disabled={isOff || undefined} onClick={(event) => { if (isOff) event.preventDefault() }} className={`${BUTTON} list-none [&::-webkit-details-marker]:hidden aria-disabled:opacity-50`}>{label}<Sign name="down" /></summary>
      <div className={`absolute end-0 z-20 flex max-h-[60dvh] w-56 max-w-[calc(100vw-2rem)] flex-col gap-0.5 overflow-y-auto rounded-lg border border-border bg-floating p-1.5 shadow-elev-3 ${isUp ? 'bottom-full mb-1' : 'top-full mt-1'}`}>{children(close)}</div>
    </details>
  )
}
export const CHOICE = `flex min-h-8 w-full cursor-pointer items-center rounded-md px-2.5 py-1 text-start text-label hover:bg-fill-hover pointer-coarse:min-h-11 ${FOCUS}`
