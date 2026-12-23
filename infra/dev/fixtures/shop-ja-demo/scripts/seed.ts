import { saveProduct } from '../src/catalog/products.ts'

// 開発環境用のサンプル商品。
saveProduct({ id: 'sencha', name: 'Sencha green tea', category: 'tea', priceCents: 850, stock: 40 })
saveProduct({ id: 'espresso', name: 'Espresso beans', category: 'coffee', priceCents: 1200, stock: 25 })
saveProduct({ id: 'mug', name: 'Stoneware mug', category: 'cups', priceCents: 1500, stock: 0 })
