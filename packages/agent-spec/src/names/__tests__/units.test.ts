/** What the names of columns say about the unit of a number. */
import { expect, test } from 'bun:test'
import { isUnitColumn, looksLikeUnits, measuredIn, unitColumnOf, unitInName } from '../index.ts'

const which = (names: readonly string[], is: (name: string) => boolean): string[] => names.filter(is)

test('a column with the unit of each row, and one that only has the word in it', () => {
  const units = ['uom', 'MEINS', 'VRKME', 'unit', 'Unit of measure', 'Mengeneinheit', 'Einheit', 'order_unit', 'weight_unit', 'UnitCode', 'unidad']
  const others = ['unit_price', 'business_unit', 'org_unit', 'units_sold', 'housing_unit', 'cost_per_unit', 'quantity', 'unite_legale', 'community']
  expect([which(units, isUnitColumn), which(others, isUnitColumn)]).toEqual([units, []])
})
test('what a number measures: money, a share, an id and a number of days have no unit beside them', () => {
  expect(Object.fromEntries(['net_weight', 'quantity', 'OrderQty', 'KWMENG', 'LABST', 'weight', 'BRGEW', 'volume_l', 'Bestellmenge'].map((name) => [name, measuredIn(name)]))).toEqual({
    net_weight: 'weight', quantity: 'quantity', OrderQty: 'quantity', KWMENG: 'quantity', LABST: 'quantity', weight: 'weight', BRGEW: 'weight', volume_l: 'volume', Bestellmenge: 'quantity',
  })
  expect(which(['net_price', 'stock_value', 'quantity_per_box', 'lead_days', 'order_id', 'discount', 'uom', 'order_count'], (name) => measuredIn(name) !== null)).toEqual([])
})
test('the column beside a number that has its unit', () => {
  const sap = ['MATNR', 'KWMENG', 'VRKME', 'KLMENG', 'MEINS', 'BRGEW', 'GEWEI']
  expect(['KWMENG', 'KLMENG', 'BRGEW'].map((name) => unitColumnOf(name, sap))).toEqual(['VRKME', 'MEINS', 'GEWEI'])
  expect([unitColumnOf('quantity', ['quantity', 'uom', 'price']), unitColumnOf('weight', ['quantity', 'uom', 'weight']), unitColumnOf('price', ['price', 'uom'])]).toEqual(['uom', null, null])
  const two = ['order_qty', 'order_uom', 'base_qty', 'base_uom', 'received']
  expect([unitColumnOf('order_qty', two), unitColumnOf('base_qty', two), unitColumnOf('received', two)]).toEqual(['order_uom', 'base_uom', null])
})
test('a name that ends with the unit, and not that of a price for one of it', () => {
  const said = { weight_kg: 'kg', 'Gewicht (kg)': 'kg', weight_g: 'g', net_weight_t: 't', length_cm: 'cm', volume_m3: 'm³', lead_time_days: 'days', energy_kwh: 'kWh', sold_pieces: 'pcs', length_m: 'm' }
  expect(Object.fromEntries(Object.keys(said).map((name) => [name, unitInName(name)]))).toEqual(said)
  expect(which(['price_per_kg', 'freight_eur_kg', 'plan_g', 'size_m', 'pieces', 'on_hand', 'units_sold', 'kg', 'group_t'], (name) => unitInName(name) !== null)).toEqual([])
})
test('the values of a column tell units from the departments of a company', () => {
  expect([looksLikeUnits(['KG', 'ST']), looksLikeUnits(['box', 'Fass']), looksLikeUnits(['Sales', 'Service']), looksLikeUnits([])]).toEqual([true, true, false, false])
})
