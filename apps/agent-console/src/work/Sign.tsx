import { visible } from '../ui/outside.ts'

/** The picture of a company, or its letters. The name stands beside it. */
export function Sign({ sign, name }: { sign: string | null; name: string }) {
  return sign?.startsWith('data:') ? (
    <img src={sign} alt="" className="size-8 shrink-0 rounded-lg object-contain" />
  ) : (
    <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-solid text-label font-semibold text-on-accent">
      {visible(sign ?? [...name][0] ?? '')}
    </span>
  )
}
