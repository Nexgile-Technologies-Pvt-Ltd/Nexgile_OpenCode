import { cn } from '@/lib/utils'

/** About so much of a name's end always shows: a number, a kind (`.test`) and the ending */
const TAIL = 12
/** By so much more or less, to part it between two words: a screen reader reads the parts one after the other */
const GIVE = 6

/** Arabic and Hebrew letters join and run the other way: such a name is not taken apart */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/

/** A long name in two parts, of which the first gives way: `null` when it is short, or cannot be parted. */
export function partsOfName(name: string): { head: string; tail: string } | null {
  const letters = Array.from(name)
  if (letters.length < TAIL * 2 || RIGHT_TO_LEFT.test(name)) return null
  // A space at the edge of a part is not drawn
  const inSpace = (at: number) => /\s/.test(letters[at - 1]! + letters[at]!)
  const betweenWords = (at: number) => /[-_.]/.test(letters[at]!) || (/\p{Ll}/u.test(letters[at - 1]!) && /\p{Lu}/u.test(letters[at]!))
  const places = Array.from({ length: GIVE * 2 + 1 }, (_, n) => letters.length - TAIL + (n % 2 ? -1 : 1) * Math.ceil(n / 2)).filter(at => !inSpace(at))
  const at = places.find(betweenWords) ?? places[0]
  return at === undefined ? null : { head: letters.slice(0, at).join(''), tail: letters.slice(at).join('') }
}

/**
 * A file's name on one line, cut in its middle where there is no room. Files of one kind begin alike, and were all
 * `payment-service-integrat…` in a list: their number and their ending tell them apart.
 */
export function FileName({ name, className }: { name: string; className?: string }) {
  const parts = partsOfName(name)
  if (!parts) return <span className={cn('truncate', className)}>{name}</span>
  return (
    <span className={cn('flex min-w-0', className)}>
      <span className="min-w-0 truncate">{parts.head}</span>
      <span className="shrink-0 whitespace-nowrap">{parts.tail}</span>
    </span>
  )
}

/**
 * A file's path on one line that never hides the file's name: where there is no room, the folder is cut. Cut at its end, two files of
 * a Java service both read `ts-cancel-service/src/main/java/cancel/se…`.
 */
export function FilePath({ path, title = path, className }: { path: string; title?: string; className?: string }) {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
  return (
    <span className={cn('flex min-w-0', className)} title={title}>
      {at > 0 && <span className="min-w-0 truncate">{path.slice(0, at)}</span>}
      <FileName name={path.slice(at)} className={cn(at > 0 && 'max-w-full shrink-0')} />
    </span>
  )
}
