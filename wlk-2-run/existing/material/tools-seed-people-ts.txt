import type { Grower } from '../../services/accounts/src/messages/growers.ts'
import type { Voucher } from '../../services/basket/src/vouchers.ts'
import { euros } from '../../packages/common/src/money.ts'

/** Made up, for trying the shop. */
export const CUSTOMERS = [
  { email: 'nela@quillfern.test', name: 'Nela Brook', password: 'garden-path-1', address: { name: 'Nela Brook', street: 'Mill Lane 4', postcode: '20417', town: 'Aldern' } },
  { email: 'ivo@quillfern.test', name: 'Ivo Tamsin', password: 'garden-path-2', address: { name: 'Ivo Tamsin', street: 'Harbour Street 11', postcode: '99312', town: 'Skerholm' } },
] as const

export const VOUCHERS: readonly Voucher[] = [
  { id: 'GREEN10', worth: { percent: 10 }, from: euros(30), until: '2028-12-31', usedBy: [] },
  { id: 'WELCOME5', worth: { amount: euros(5) }, from: euros(20), until: '2028-12-31', usedBy: [] },
  { id: 'SPRING26', worth: { percent: 20 }, from: 0, until: '2026-05-31', usedBy: [] },
]

export const GROWERS: readonly Grower[] = [
  { id: 'dellbrook', name: 'Dellbrook Nursery', address: 'http://growers.dellbrook.test/quillfern', productIds: ['lady-fern', 'hosta', 'barrenwort'] },
]
