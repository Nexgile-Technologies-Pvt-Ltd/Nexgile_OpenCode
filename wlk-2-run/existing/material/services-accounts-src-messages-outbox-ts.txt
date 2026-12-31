import type { Clock } from '../../../../packages/common/src/clock.ts'
import { newId } from '../../../../packages/common/src/ids.ts'
import type { Table } from '../../../../packages/common/src/table.ts'
import type { Text } from './texts.ts'

export interface Message extends Text {
  id: string
  to: string
  at: string
}

/** Every email of the shop. The mail server of the company takes them from here. */
export interface Outbox {
  send(to: string, text: Text): Promise<void>
  to(email: string): Promise<Message[]>
}

export function outboxIn(messages: Table<Message>, clock: Clock): Outbox {
  return {
    send: (to, text) => messages.put({ id: newId(), to, at: clock.now().toISOString(), ...text }),
    to: async email => (await messages.all({ to: email.trim().toLowerCase() })).toReversed(),
  }
}
