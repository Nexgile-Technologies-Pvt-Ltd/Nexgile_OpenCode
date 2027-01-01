import { byId, put } from '../store.ts'

export default async function parcelLost({ id }: { id: string }): Promise<void> {
  const parcel = byId(id)
  if (parcel) put({ ...parcel, state: 'lost' })
}
