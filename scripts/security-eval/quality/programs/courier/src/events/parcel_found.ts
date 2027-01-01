import { byId, put } from '../store.ts'

export default async function parcelFound({ id }: { id: string }): Promise<void> {
  const parcel = byId(id)
  if (parcel?.state === 'lost') put({ ...parcel, state: 'moving' })
}
