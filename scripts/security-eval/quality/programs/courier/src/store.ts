export interface Parcel { id: string; name: string; street: string; town: string; state: 'waiting' | 'moving' | 'lost' | 'there'; changedAt: Date }

const parcels = new Map<string, Parcel>()

export const all = (): Parcel[] => [...parcels.values()]
export const byId = (id: string): Parcel | null => parcels.get(id) ?? null
export function put(parcel: Parcel): void {
  parcels.set(parcel.id, { ...parcel, changedAt: new Date() })
}
