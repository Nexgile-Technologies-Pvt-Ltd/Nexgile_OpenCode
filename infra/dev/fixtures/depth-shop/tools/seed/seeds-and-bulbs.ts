import { euros } from '../../packages/common/src/money.ts'
import type { Category, Light, Product } from '../../services/catalogue/src/product.ts'

const made = (category: Category) => (id: string, name: string, latinName: string, light: Light, plantingMonths: number[], price: number, text: string): Product =>
  ({ id, name, latinName, category, light, plantingMonths, price: euros(price), offer: null, bulky: false, text })
const seed = made('seeds')
const bulb = made('bulbs')

export const SEEDS: readonly Product[] = [
  seed('carrot', 'Carrot', 'Daucus carota', 'sun', [3, 4, 5, 6], 2.4, 'For about five metres. Sow thinly.'),
  seed('radish', 'Radish', 'Raphanus sativus', 'sun', [3, 4, 5, 6, 7, 8], 1.9, 'Ready after four weeks.'),
  seed('lambs-lettuce', "Lamb's lettuce", 'Valerianella locusta', 'half-shade', [8, 9], 2.1, 'For the winter.'),
  seed('kale', 'Kale', 'Brassica oleracea', 'sun', [5, 6], 2.6, 'Better after the first cold night.'),
  seed('poppy', 'Field poppy', 'Papaver rhoeas', 'sun', [3, 4, 9], 2.2, 'Sow it where it stays.'),
  seed('cornflower', 'Cornflower', 'Centaurea cyanus', 'sun', [3, 4, 5, 9], 2.2, 'Blue, for a meadow or a vase.'),
  seed('bean', 'Runner bean', 'Phaseolus coccineus', 'sun', [5, 6], 3.1, 'Climbs to three metres.'),
  seed('chard', 'Chard', 'Beta vulgaris', 'half-shade', [4, 5, 6], 2.5, 'Cut the outer leaves and it goes on.'),
]

export const BULBS: readonly Product[] = [
  bulb('snowdrop', 'Snowdrop', 'Galanthus nivalis', 'half-shade', [9, 10, 11], 3.8, 'Ten bulbs. The first flower of the year.'),
  bulb('crocus', 'Crocus', 'Crocus tommasinianus', 'sun', [9, 10, 11], 3.5, 'Ten bulbs. Spreads in a lawn.'),
  bulb('tulip', 'Wild tulip', 'Tulipa sylvestris', 'sun', [10, 11, 12], 4.6, 'Ten bulbs. Comes again each year.'),
  bulb('daffodil', 'Daffodil', 'Narcissus pseudonarcissus', 'half-shade', [9, 10, 11], 4.4, 'Ten bulbs. Mice leave it alone.'),
  bulb('garlic', 'Garlic', 'Allium sativum', 'sun', [10, 11, 2, 3], 5.2, 'Three bulbs, for thirty plants.'),
]
