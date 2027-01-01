import { mail } from '../mail.ts'
import { byId } from '../store.ts'

export default async function parcelLate({ id, minutes }: { id: string; minutes: number }): Promise<void> {
  const parcel = byId(id)
  if (parcel && minutes > 60) await mail('office@courier.example', `Parcel ${id} is late`, `${parcel.name} waits ${minutes} minutes longer.`)
}
