/**
 * The keys that a phone shows for a field with a number. Those of an iPhone for `decimal` and `numeric` have no minus (https://bugs.webkit.org/show_bug.cgi?id=193825), so nobody
 * could write a credit note of -250 there. Where a number may be below zero, an iPhone shows its letters, which have a minus behind "123". Every other device keeps the keys for numbers.
 * In Arabic and Hebrew a field without a direction of its own shows -250 as "250-".
 */
type Least = string | number | null | undefined

const hasNoMinus = (): boolean => typeof navigator !== 'undefined' && /\b(?:iPhone|iPod)\b/.test(navigator.userAgent)

/** `least`: the smallest number that the field takes. Without one it can be below zero. */
export function numberKeys({ isWhole = false, least }: { isWhole?: boolean; least?: Least } = {}): { inputMode: 'decimal' | 'numeric' | 'text'; dir: 'ltr'; 'data-takes-number': '' } {
  const isNeverBelow = least !== null && least !== undefined && least !== '' && Number(least) >= 0
  return { inputMode: !isNeverBelow && hasNoMinus() ? 'text' : isWhole ? 'numeric' : 'decimal', dir: 'ltr', 'data-takes-number': '' }
}
