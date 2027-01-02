/**
 * Support of Lumina Lamps: a MySQL. It knows clients, who may stand there twice, without a number, or with one that the CRM does not have, and what they wrote.
 * Each letter is a row, so a claim of somebody who wrote two times has two. Its times are in UTC, and nothing there says so.
 */
import { textOfTime } from './numbers.ts'
import { columns, type Table } from './tables.ts'
import { type Company, FIRST_ORDER_NO } from './truth.ts'

/** How somebody wrote the number of an order: as it is, as the ERP shows it, or with a sign in front. */
export const orderRef = (no: number, order: number): string => { const one = FIRST_ORDER_NO + order; return no % 10 < 6 ? String(one) : no % 10 < 8 ? `000${one}` : no % 10 === 8 ? `#${one}` : `A-${one}` }
/** Who names no order wrote nothing, or a number that no order has. */
const noOrder = (no: number): string | null => (no % 2 === 0 ? null : String(9_100_000 + (no % 89_999)))

export function supportTables({ clients, claims }: Company): Table[] {
  const schema = 'support'
  return [
    {
      schema, name: 'clients', key: ['id'], indexes: [['ref']],
      columns: columns({ id: 'int', ref: ['text:20', 'customer number'], 'name!': 'text:120', street: 'text:80', zip: 'text:10', town: 'text:40', country: 'char:2', phone: 'text:40', email: 'text:120' }),
      rows(put) { for (const { id, written: { ref, name, street, code, town, country, phone, mail } } of clients) put(id, ref, name, street, code, town, country, phone, mail) },
    },
    {
      schema, name: 'claims', note: 'What clients wrote to us.', key: ['id'], indexes: [['client_id'], ['claim_no']],
      columns: columns({ id: 'int', 'claim_no!': 'int', 'client_id!': 'int', order_ref: 'text:20', item: 'text:20', 'reason!': 'text:20', 'written_at!': 'moment', closed_at: 'moment', stars: ['int', '1 to 5, from the client, when it was over'] }),
      links: [{ columns: ['client_id'], to: 'clients', toColumns: ['id'] }],
      rows(put) {
        const letters = claims.flatMap(({ letters }, at) => letters.map((written) => [written, at] as const)).sort((a, b) => a[0] - b[0] || a[1] - b[1])
        for (const [n, [written, at]] of letters.entries()) {
          const { no, client, order, product, reason, closed, stars } = claims[at]!
          put(200_001 + n, no, clients[client]!.id, order === null ? noOrder(no) : orderRef(no, order), product === null ? null : `L-${product + 1}`, reason, textOfTime(written), closed === null ? null : textOfTime(closed), stars)
        }
      },
    },
  ]
}
