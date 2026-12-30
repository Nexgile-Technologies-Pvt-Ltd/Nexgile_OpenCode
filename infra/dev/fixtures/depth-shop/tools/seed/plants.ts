import { euros } from '../../packages/common/src/money.ts'
import type { Light, Product } from '../../services/catalogue/src/product.ts'

const plant = (id: string, name: string, latinName: string, light: Light, plantingMonths: number[], price: number, text: string): Product =>
  ({ id, name, latinName, category: 'plants', light, plantingMonths, price: euros(price), offer: null, bulky: false, text })

export const PLANTS: readonly Product[] = [
  plant('yarrow', 'Yarrow', 'Achillea millefolium', 'sun', [3, 4, 5, 9, 10], 4.5, 'Flat white flowers from June on. Bees like it, and it stands a dry summer.'),
  plant('lady-fern', 'Lady fern', 'Athyrium filix-femina', 'shade', [3, 4, 5, 9, 10], 7.2, 'Light green, up to a metre high. Wants damp ground.'),
  plant('hosta', 'Hosta', 'Hosta sieboldiana', 'shade', [3, 4, 5, 9], 8.9, 'Large blue leaves. Snails like them as well.'),
  plant('lavender', 'Lavender', 'Lavandula angustifolia', 'sun', [4, 5, 9], 5.4, 'Cut it back after the flowers. Does not like wet feet.'),
  plant('coneflower', 'Coneflower', 'Echinacea purpurea', 'sun', [4, 5, 9], 6.8, 'Pink flowers until September.'),
  plant('foxglove', 'Foxglove', 'Digitalis purpurea', 'half-shade', [3, 4, 9, 10], 4.9, 'Every part of it is poisonous.'),
  plant('cranesbill', 'Cranesbill', 'Geranium macrorrhizum', 'half-shade', [3, 4, 5, 9, 10], 4.2, 'Covers the ground, also under trees.'),
  plant('blue-grass', 'Blue fescue', 'Festuca glauca', 'sun', [3, 4, 5, 9], 3.9, 'A small blue grass for dry places.'),
  plant('barrenwort', 'Barrenwort', 'Epimedium perralderianum', 'shade', [3, 4, 9, 10], 7.9, 'Green all year, also in dry shade.'),
  plant('sage', 'Sage', 'Salvia nemorosa', 'sun', [4, 5, 9], 5.1, 'Blue flowers, and once more when it is cut.'),
  plant('astilbe', 'Astilbe', 'Astilbe arendsii', 'half-shade', [3, 4, 5, 9], 6.5, 'Wants water in summer.'),
  plant('stonecrop', 'Stonecrop', 'Hylotelephium spectabile', 'sun', [3, 4, 5, 9, 10], 5.6, 'Flowers when most others are over.'),
  plant('hazel', 'Hazel', 'Corylus avellana', 'half-shade', [10, 11, 2, 3], 18.5, 'Grows to four metres. Plant two for more nuts.'),
  plant('currant', 'Red currant', 'Ribes rubrum', 'sun', [10, 11, 2, 3], 12.9, 'Ripe in July.'),
]
