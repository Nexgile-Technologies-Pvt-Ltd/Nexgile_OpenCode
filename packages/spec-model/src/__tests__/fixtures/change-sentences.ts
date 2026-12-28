/**
 * HLP-2: twelve sentences with which people begin a change: four features, three bugs, three small changes, and two about something
 * that has its page already. The word rules (`new-change.ts`), the skill **Get started** with the scripted model, and the same skill
 * with a real model (`apps/platform-api/test/skill-harness`) are held to them, so a later change of the skill is checked by them too.
 */
import type { ChangeKind } from '../../new-change.ts';

export interface ChangeSentence {
  text: string;
  kind: ChangeKind;
  /** The page of the shop that it is about: the agent offers to change that one. */
  page?: string;
  /** The folder where a new page belongs. */
  folder?: string;
}

/** The specs of the made-up shop, each in its folder. */
export const PAGES_OF_THE_SHOP: readonly { title: string; folder: string; says: string }[] = [
  { title: 'Gift cards', folder: 'Payment', says: 'A customer pays with a gift card, whole or in part.' },
  { title: 'Order history', folder: 'Account', says: 'A customer finds each earlier order, the newest first.' },
  { title: 'Delivery dates', folder: 'Checkout', says: 'A customer chooses the day on which the order comes.' },
];

export const CHANGE_SENTENCES: readonly ChangeSentence[] = [
  { text: 'Customers should find their basket again on every device. It is kept for 30 days.', kind: 'feature', folder: 'Checkout' },
  { text: 'Let people pay an order by invoice when they buy for a company.', kind: 'feature', folder: 'Payment' },
  { text: 'We want customers to delete their account themselves, with all their data.', kind: 'feature', folder: 'Account' },
  { text: 'Somebody who has no card at hand pays in two parts, the second one after 30 days.', kind: 'feature', folder: 'Payment' },
  { text: 'The total in the basket is wrong when two discounts hold.', kind: 'bug', folder: 'Checkout' },
  { text: 'Since the update customers with an umlaut in their name cannot log in.', kind: 'bug', folder: 'Account' },
  { text: 'Checkout shows an error when the card has expired, and the order is there twice.', kind: 'bug', folder: 'Checkout' },
  { text: 'Rename the button Buy to Pay now.', kind: 'small', folder: 'Checkout' },
  { text: 'Make the text of the newsletter box shorter.', kind: 'small', folder: 'Account' },
  { text: 'Hide the field for the fax number.', kind: 'small', folder: 'Account' },
  { text: 'The order history should also show orders that were sent back.', kind: 'feature', page: 'Order history' },
  { text: 'A gift card can be used for several orders until it is empty.', kind: 'feature', page: 'Gift cards' },
];
