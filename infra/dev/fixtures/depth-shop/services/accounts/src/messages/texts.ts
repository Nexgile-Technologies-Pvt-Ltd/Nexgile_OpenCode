import { shown, type Cents } from '../../../../packages/common/src/money.ts'

export interface Text {
  subject: string
  text: string
}

export const placedMessage = (order: string): Text => ({ subject: `Your order ${order}`, text: `Thank you. We have your order ${order}. You will hear from us when it is on its way.` })

export const cancelledMessage = (order: string, reason: string): Text => ({ subject: `Order ${order} is cancelled`, text: `Your order ${order} is cancelled. The reason: ${reason}. You do not pay anything.` })

export const refusedMessage = (order: string, reason: string): Text => ({ subject: `Please pay for order ${order}`, text: `Your card was not charged. The reason: ${reason}. We keep the order for 24 hours: open it in the shop and choose "Pay again".` })

export const shippedMessage = (order: string): Text => ({ subject: `Order ${order} is on its way`, text: `Your parcel with order ${order} left our hall today.` })

export const refundedMessage = (amount: Cents): Text => ({ subject: 'Your money is on its way', text: `Your parcel is back with us. We sent ${shown(amount)} to your card.` })

export const resetMessage = (token: string): Text => ({ subject: 'A new password', text: `Open /password/new?token=${token} to choose a new password. The link works for one hour. If you did not ask for it, you do not have to do anything.` })

export const growerMessage = (grower: string, order: string): Text => ({ subject: `${grower} was not told about ${order}`, text: `We tried three times. Please call ${grower}.` })
