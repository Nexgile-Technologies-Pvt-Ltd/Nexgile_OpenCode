/**
 * The warehouse in the cloud of Lumina Lamps: parcels of 2026, what came back, targets, and sales by month. In the real world it is a Snowflake, and here the
 * made-up one (`../fake-warehouses/snowflake.ts`). Its times are in UTC. Somebody has added up the sales in their own way: with tests, with cancelled orders,
 * and with dollars as if they were euros.
 */
import { DAY_MINUTES, filled, money, textOfTime } from './numbers.ts'
import { columns, type Table } from './tables.ts'
import { type Company, type Customer, FIRST_ORDER_NO, monthIndex, ONLY_IN } from './truth.ts'

/** `DE0004711`. */
export const customerKey = ({ no, country }: Pick<Customer, 'no' | 'country'>): string => `${country}${filled(no, 7)}`
export const returnNo = (no: number): string => `RMA${filled(no, 7)}`

export function warehouseTables({ customers, orders, shipments, returns, targets }: Company): Table[] {
  const schema = 'LOGISTICS'
  const keyOf = (order: number): string => customerKey(customers[orders.customer[order]!]!)
  return [
    {
      schema, name: 'SHIPMENTS', note: 'One row for each parcel since January 2026.', key: ['SHIPMENT_ID'], pieces: shipments.length,
      columns: columns({ SHIPMENT_ID: 'int', 'ORDER_NO!': 'int', 'CUSTOMER_KEY!': 'text:12', 'CARRIER!': 'text:20', 'SITE!': ['text:3', 'HAM Hamburg, LYS Lyon, POZ Poznan'], 'SENT_AT!': 'moment', ARRIVED_AT: 'moment', 'COST_EUR!': 'money' }),
      rows(put, from, until) { for (let n = from; n < until; n++) { const { order, carrier, site, sent, arrived, cents } = shipments[n]!; put(500_001 + n, FIRST_ORDER_NO + order, keyOf(order), carrier, site, textOfTime(sent), arrived === null ? null : textOfTime(arrived), money(cents)) } },
    },
    {
      schema, name: 'RETURNS', note: 'What came back to one of our sites.', key: ['RETURN_NO'], columns: columns({ RETURN_NO: 'text:12', 'ORDER_NO!': 'int', 'CUSTOMER_KEY!': 'text:12', 'ARRIVED_AT!': 'moment', NOTE: 'text:60' }),
      rows(put) { for (const [at, { no, order, arrived }] of returns.entries()) put(returnNo(no), FIRST_ORDER_NO + order, keyOf(order), textOfTime(arrived), at === 3 ? `said by ${ONLY_IN.warehouse}` : at % 9 === 0 ? 'box was open' : null) },
    },
    {
      schema, name: 'TARGETS', note: 'Turnover that was planned.', key: ['MONTH', 'REGION'], columns: columns({ MONTH: 'date', REGION: 'text:10', 'TARGET_EUR!': 'money' }),
      rows(put) { for (const { month, region, euros } of targets) put(`${month}-01`, region.toUpperCase(), money(euros * 100)) },
    },
    {
      schema, name: 'SALES_MONTHLY', key: ['MONTH', 'REGION'], columns: columns({ MONTH: 'date', REGION: 'text:10', 'SALES!': 'money' }),
      rows(put) {
        const sums = new Map<string, number>()
        for (let n = 0; n < orders.length; n++) {
          const month = monthIndex(Math.floor(orders.at[n]! / DAY_MINUTES))
          const key = `${1970 + Math.floor(month / 12)}-${filled((month % 12) + 1, 2)}-01\t${customers[orders.customer[n]!]!.town.region.toUpperCase()}`
          sums.set(key, (sums.get(key) ?? 0) + orders.cents[n]!)
        }
        for (const [key, cents] of [...sums].sort(([a], [b]) => (a < b ? -1 : 1))) { const [month = '', region = ''] = key.split('\t'); put(month, region, money(cents)) }
      },
    },
  ]
}
