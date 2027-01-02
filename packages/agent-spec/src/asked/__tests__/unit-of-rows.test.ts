/** "2,486,077 orders" for the turnover of these orders (#2481): the map had no currency, and the model wrote what the rows are. */
import { expect, test } from 'bun:test'
import { parseExpression } from '../../expr/index.ts'
import { isNoUnit, isOfColumn, isSameName, namesRows } from '../index.ts'

const formula = (text: string) => { const read = parseExpression(text, { inRows: true, ofTables: true }); if (!read.ok) throw new Error(text); return read.expr }

test('the name of the rows is no unit of what a column of them adds up to', () => {
  for (const [unit, title] of [['orders', 'Order'], ['Order', 'Orders'], ['订单', '订单'], ['受注', '受注'], ['주문', '주문'], ['Bestellungen', 'Bestellung'], ['commandes', 'Commandes'], ['ORDERS', 'orders']] as const) {
    for (const added of ['sum(net)', 'average(net)', 'max(net)', 'sum(net * 2) / 100', 'sum(net) - sum(tax)', 'sum(line.price * line.pieces)']) expect([unit, added, namesRows(unit, formula(added), ['Customer', title])]).toEqual([unit, added, true])
    // whoever counts rows says what they are
    for (const counted of ['count()', 'count(state == "open")', 'count_different(no)', 'count() / count_different(customer)', 'sum(net) / count()']) expect([unit, counted, namesRows(unit, formula(counted), [title])]).toEqual([unit, counted, false])
  }
})
test('any other unit stays', () => {
  for (const unit of ['EUR', '€', '%', 'days', 'pieces', 'kg', '件', '円', 'order lines']) expect([unit, namesRows(unit, formula('sum(net)'), ['Order', '订单', 'Daily orders', ''])]).toEqual([unit, false])
  expect(isOfColumn(formula('1 + 1'))).toBe(false)
  expect([isSameName('', ''), isSameName('orders', 'orders of a day')]).toEqual([false, false])
})
test('"quantity" says nothing of what was counted, and a real unit does', () => {
  for (const unit of ['quantity', 'Qty', 'Menge', 'Mengen', 'total amount', 'Anzahl', 'quantité', '数量', '수량', '合计', 'Count', 'stock quantity', 'Delivery quantity', 'quantité livrée', '出荷数量', 'average']) expect([unit, isNoUnit(unit)]).toEqual([unit, true])
  for (const unit of ['EUR', 'pieces', 'units', 'kg', 'orders', 'points', '件', '個', '%', '€', '', 'order lines', 'average orders', '顧客']) expect([unit, isNoUnit(unit)]).toEqual([unit, false])
})
