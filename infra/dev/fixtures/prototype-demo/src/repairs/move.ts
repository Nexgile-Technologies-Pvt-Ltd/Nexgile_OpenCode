import { customers } from '../data/customers.ts'
import { sendMessage } from '../messages/sms.ts'
import { readyText } from '../messages/texts.ts'
import { currentPerson } from '../session.ts'
import { STATUSES, type Status } from './statuses.ts'
import { allRepairs, type Repair } from './store.ts'

/** Moves a repair to the column beside its own. The customer gets a message when it is ready. */
export async function moveRepair(id: number, to: Status): Promise<Repair> {
  const repair = allRepairs().find((r) => r.id === id)
  if (!repair) throw new Error('There is no such repair.')
  if (Math.abs(STATUSES.indexOf(to) - STATUSES.indexOf(repair.status)) !== 1) throw new Error('A repair moves one column at a time.')
  repair.status = to
  repair.movedBy = currentPerson.name
  if (to === 'Ready') {
    const customer = customers.find((c) => c.id === repair.customerId)!
    await sendMessage(customer.phone, readyText(customer.name, repair.bike, repair.code))
  }
  return repair
}
