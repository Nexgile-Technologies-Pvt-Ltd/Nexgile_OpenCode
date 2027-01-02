import type { HTMLAttributes } from 'react'
import { LoaderCircle } from 'lucide-react'

/** Reserve space for list content, with one localised announcement for the whole list. The clear borders are what a contrast theme draws. */
export function LoadingRows({ label, rows = 3, ...props }: { label: string; rows?: number } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div role="status" data-answer-waits="" {...props}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="min-w-0 divide-y divide-border overflow-hidden rounded-lg border border-border bg-raised">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center gap-4 px-4 py-3 motion-safe:animate-pulse">
            <div className="flex min-w-0 max-w-3xl flex-1 flex-col gap-2">
              <div className={`h-2.5 rounded-full border border-transparent bg-foreground/10 ${['w-2/3', 'w-1/2', 'w-3/5'][index % 3]}`} />
              <div className="h-2 w-1/3 max-w-48 rounded-full border border-transparent bg-foreground/[0.06]" />
            </div>
            <div className="ms-auto h-2 w-1/5 max-w-20 rounded-full border border-transparent bg-foreground/[0.08]" />
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * Keep the specific action visible when only a part of the page is waiting. What works for minutes, such as the reading of a file, says so with
 * `data-answer-waits={undefined}`: what stands below it is seen at once.
 */
export function LoadingStatus({ children, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p role="status" data-answer-waits="" className="flex min-w-0 items-center gap-2 py-2 text-label-sm text-muted-foreground wrap-anywhere" {...props}>
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />
      {children}
    </p>
  )
}

/**
 * In a line, before what would move to the side when an answer brings something beside it: a button, or the number of a chip. What stands after it in the line is not
 * seen until the answer is there, for two seconds at most (`@nexgile/ui/from-above`).
 */
export function WaitsBeside() {
  return <span aria-hidden="true" className="absolute size-0" data-answer-waits="beside" />
}

/** In the place of a button whose code is on its way. With it the line may get a second row, so what stands below the line waits as well as what stands after it. */
export function ButtonWaits() {
  return <><WaitsBeside /><span aria-hidden="true" className="absolute size-0" data-answer-waits="" /></>
}
