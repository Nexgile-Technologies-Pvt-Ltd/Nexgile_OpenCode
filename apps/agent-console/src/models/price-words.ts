/** What a form says about prices that it does not take. */
import type { TextKey } from '../i18n/index.ts'
import type { WrongPrices } from './price.ts'

export const OF_PRICES = { wrong: 'models.price.wrong', unclear: 'unsure.number' } as const satisfies Record<WrongPrices['why'], TextKey>
