/** "Can be split by" on the page of a number (ACR-7): the fields by their table, and apart from them those that would give a line for each single one. */
import { expect, test } from 'bun:test'
import { groupsOf } from '../SplitBy'

const split = (by: string, title: string, isPrivate = false) => ({ by, title, isPrivate })

test('the fields stand together with their table, whose name is said once', () => {
  expect(groupsOf([split('customer.country', 'Country (Customer)'), split('customer.region', 'Region (Customer)'), split('order_.channel', 'Channel (Order)'), split('customer.name', 'Name (Customer)', true)])).toEqual({
    groups: [{ table: 'Customer', fields: ['Country', 'Region'] }, { table: 'Order', fields: ['Channel'] }], single: ['Name (Customer)'],
  })
})
test('a name with brackets of its own stays whole, and one without a table stands as it is', () => {
  expect(groupsOf([split('customer.size', 'Size (people) (Customer)'), split('customer.kind', 'Kind (Customer)')]).groups).toEqual([{ table: 'Customer', fields: ['Size (people)', 'Kind'] }])
  expect(groupsOf([split('customer.region', 'Region')]).groups).toEqual([{ table: 'customer', fields: ['Region'] }])
  expect(groupsOf([split('plant.land', 'Land (Plant (old))')]).groups).toEqual([{ table: 'plant', fields: ['Land (Plant (old))'] }])
  expect(groupsOf([])).toEqual({ groups: [], single: [] })
})
