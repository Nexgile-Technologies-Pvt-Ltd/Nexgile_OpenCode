import type { Parcel } from './store.ts'

/** The three lines on a parcel. */
export function labelOf(parcel: Parcel): string {
  return [parcel.name, parcel.street, parcel.town].join('\n')
}

export function postcodeOf(town: string): string | null {
  return /^\d{4,5}/.exec(town)?.[0] ?? null
}

/** The label as it was printed on the old machines, 24 signs wide. */
export function narrowLabelOf(parcel: Parcel): string {
  const cut = (text: string): string => (text.length > 24 ? `${text.slice(0, 23)}.` : text)
  return [cut(parcel.name), cut(parcel.street), cut(parcel.town)].join('\r\n')
}
