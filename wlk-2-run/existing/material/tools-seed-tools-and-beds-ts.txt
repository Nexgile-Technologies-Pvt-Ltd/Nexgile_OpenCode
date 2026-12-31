import { euros } from '../../packages/common/src/money.ts'
import type { Product } from '../../services/catalogue/src/product.ts'

const tool = (id: string, name: string, price: number, text: string): Product =>
  ({ id, name, latinName: null, category: 'tools', light: null, plantingMonths: [], price: euros(price), offer: null, bulky: false, text })
const bed = (id: string, name: string, price: number, text: string): Product => ({ ...tool(id, name, price, text), category: 'raised-beds', bulky: true })

export const TOOLS: readonly Product[] = [
  tool('trowel', 'Hand trowel', 14.9, 'Steel, with a handle of ash.'),
  { ...tool('secateurs', 'Secateurs', 32, 'Cuts branches of up to two centimetres. The blade can be changed.'), offer: { price: euros(27.5), until: '2027-03-31' } },
  tool('watering-can', 'Watering can', 24.5, 'Nine litres, zinc.'),
  tool('gloves', 'Gloves', 9.8, 'Goat leather.'),
  tool('dibber', 'Bulb planter', 11.2, 'With marks for the depth.'),
  tool('rake', 'Rake', 28.4, 'Twelve teeth, handle of 1.50 metres.'),
  tool('twine', 'Garden twine', 3.6, 'Jute, 80 metres.'),
]

export const RAISED_BEDS: readonly Product[] = [
  bed('bed-small', 'Raised bed, small', 119, 'Larch, 100 by 60 centimetres. Made when you order it.'),
  bed('bed-large', 'Raised bed, large', 189, 'Larch, 200 by 100 centimetres. Made when you order it.'),
  bed('cold-frame', 'Cold frame', 96, 'Larch and glass, for early lettuce.'),
]
