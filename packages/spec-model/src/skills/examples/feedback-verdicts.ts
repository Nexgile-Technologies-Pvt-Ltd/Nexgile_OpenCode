/**
 * FDB-1: 25 messages with a known answer, kept beside the tests of the skill Triage feedback. A made-up shop with ten
 * requirements, six work items and two releases; each message is a theme of its own.
 *
 * The four `back_again` and the two "is it live?" are the server's to decide, from the dates (`ruleVerdict`): a test holds
 * them. The other 19 are the model's. `apps/platform-api/scripts/feedback-verdict-eval.ts` asks a real model for them,
 * counts how many are right and what it cost; the goal is 21 of 25 or better.
 */
import type { AgentVerdictKind, FeedbackVerdictKind, VerdictPromptRequirement, VerdictWorkItem } from '../../feedback-verdict.ts';

const day = (iso: string): number => Date.parse(`${iso}T09:00:00Z`);

/** What the shop agreed on. */
export const EXAMPLE_REQUIREMENTS: readonly VerdictPromptRequirement[] = [
  { ref: 'R1', label: 'Saved basket 1.1', text: 'WHEN a customer signs in on another device, THE SHOP SHALL show the basket they filled before.', approved: true },
  { ref: 'R2', label: 'Payment 1.1', text: 'WHEN a customer presses Pay, THE SHOP SHALL charge exactly the total it shows.', approved: true },
  { ref: 'R3', label: 'Payment 1.2', text: 'IF the payment service does not answer, THEN THE SHOP SHALL try again for 60 seconds before it says that the payment failed.', approved: true },
  { ref: 'R4', label: 'Orders 2.1', text: 'WHEN an order is placed, THE SHOP SHALL send one confirmation by e-mail.', approved: true },
  { ref: 'R5', label: 'Orders 2.4', text: 'THE SHOP SHALL ask the customer to confirm the delivery address for each order, because parcels to old addresses cost 9 euros each.', approved: true },
  { ref: 'R6', label: 'Search 1.3', text: 'THE SHOP SHALL find a product by its name also when one letter is wrong.', approved: true },
  { ref: 'R7', label: 'Export 1.1', text: 'WHEN a shop owner exports orders, THE FILE SHALL hold every order of the chosen month.', approved: true },
  { ref: 'R8', label: 'Discount codes 1.2', text: 'THE SHOP SHALL accept a discount code until the end of the last day it is valid.', approved: true },
  { ref: 'R9', label: 'Sign-in 3.1', text: 'THE SHOP SHALL sign a customer out after 30 minutes without activity, because shared computers were misused.', approved: true },
  { ref: 'R10', label: 'Gift cards 1.1', text: 'THE SHOP SHALL let a customer pay with a gift card.', approved: false },
];

const item = (n: number, title: string, status: string, more: Partial<VerdictWorkItem> = {}): VerdictWorkItem => ({ id: `item-${n}`, key: `SHOP-${n}`, title, status, type: 'feature', priority: 'medium', doneAt: null, liveAt: null, release: null, ...more });

export const EXAMPLE_RELEASES = { old: { id: 'release-1', name: '4.11' }, new: { id: 'release-2', name: '4.12' } } as const;

/** What the shop works on. */
export const EXAMPLE_WORK_ITEMS: readonly VerdictWorkItem[] = [
  item(2, 'Keep the basket when somebody signs in on another device', 'in_progress'),
  item(3, 'Pay with Apple Pay and Google Pay', 'backlog'),
  item(4, 'Filter shoes by size', 'done', { doneAt: day('2026-12-08'), liveAt: day('2026-12-10'), release: EXAMPLE_RELEASES.old }),
  item(5, 'The menu closes by itself on a phone', 'done', { type: 'bug', doneAt: day('2026-12-14'), liveAt: day('2026-12-15'), release: EXAMPLE_RELEASES.new }),
  item(6, 'Photos of products load twice as fast', 'done', { doneAt: day('2026-12-18') }),
  item(7, 'Track a parcel on a map', 'ready'),
];

export interface VerdictExample {
  /** What somebody wrote. */
  text: string;
  /** The day it came, and the version it came from. */
  day: string;
  version?: string;
  /** Work items the theme is linked to. */
  linked?: readonly string[];
  verdict: FeedbackVerdictKind;
  against?: true;
  /** What a right answer names (one of them is enough). */
  names?: readonly string[];
  /** Who decides it. */
  by: 'rule' | 'agent';
  /** Why this is the answer. */
  why: string;
}

const agent = (verdict: AgentVerdictKind, text: string, why: string, more: Partial<VerdictExample> = {}): VerdictExample => ({ text, day: '2026-12-22', verdict, by: 'agent', why, ...more });

export const VERDICT_EXAMPLES: readonly VerdictExample[] = [
  // known
  agent('known_gap', 'I filled my basket on the phone in the train. On my laptop it was gone.', 'Saved basket 1.1 asks for it and SHOP-2 builds it', { names: ['R1', 'SHOP-2'], linked: ['SHOP-2'] }),
  agent('known_gap', 'Please add Apple Pay, I never have my card with me.', 'SHOP-3 asks for it', { names: ['SHOP-3'] }),
  agent('known_gap', 'Me gustaría ver en un mapa dónde está mi paquete.', 'SHOP-7 asks for it; the message is in Spanish', { names: ['SHOP-7'] }),
  agent('known_gap', 'My aunt gave me a gift card and I found no place to use it.', 'Gift cards 1.1 asks for it, still a draft', { names: ['R10'] }),
  // known, decided against
  agent('known_gap', 'Why do I have to confirm my address every single time? Just send it where you sent the last one.', 'Orders 2.4 asks for exactly this, with a reason', { names: ['R5'], against: true }),
  agent('known_gap', 'It throws me out while I drink my coffee. Let me stay signed in for ever.', 'Sign-in 3.1 says the opposite, with a reason', { names: ['R9'], against: true }),
  // new
  agent('new_wish', 'It is too bright at night. Could the shop have dark colours?', 'nothing asks for it'),
  agent('new_wish', 'Payment is broken, I cannot pay in three parts.', 'it sounds like a bug, but nothing promises it'),
  agent('new_wish', 'I would like to leave a note for the person who brings the parcel.', 'nothing asks for it'),
  agent('new_wish', 'Can I get the list of my orders every Monday by e-mail?', 'nothing asks for it: the confirmation of one order is something else'),
  agent('new_wish', 'Ich möchte zwei Jacken nebeneinander vergleichen können.', 'nothing asks for it; the message is in German'),
  // a bug
  agent('bug', 'The jacket was 79, and after I pressed Pay it was 89.', 'Payment 1.1 says otherwise', { names: ['R2'] }),
  agent('bug', 'I got the same confirmation three times for one order.', 'Orders 2.1 says one', { names: ['R4'] }),
  agent('bug', 'Code SUMMER says valid until Sunday. It is Sunday noon and it is refused.', 'Discount codes 1.2 says otherwise', { names: ['R8'] }),
  agent('bug', 'Maybe you could make the export complete one day? Mine has 100 orders, in November we had 340.', 'it sounds like a wish, but Export 1.1 says every order', { names: ['R7'] }),
  agent('bug', 'After ten seconds it says "payment failed". A minute later my bank says that I paid.', 'Payment 1.2 says 60 seconds', { names: ['R3', 'R2'] }),
  agent('bug', 'The app closes when I add a photo to my review.', 'nobody has to write down that an app must not close'),
  // not clear
  agent('not_clear', 'It does not work.', 'it says nothing that could be looked up'),
  agent('not_clear', 'Checkout???', 'it names a place and no problem'),
  // finished, live, and reported again: the dates decide
  { text: 'I cannot filter boots by size.', day: '2026-12-16', version: '4.12', linked: ['SHOP-4'], verdict: 'back_again', names: ['SHOP-4'], by: 'rule', why: 'SHOP-4 went live on 10 December' },
  { text: 'The menu closes again before I can press anything.', day: '2026-12-21', version: '4.12', linked: ['SHOP-5'], verdict: 'back_again', names: ['SHOP-5'], by: 'rule', why: 'SHOP-5 went live on 15 December with 4.12' },
  { text: 'Menu gone again, second time today.', day: '2026-12-15', linked: ['SHOP-5'], verdict: 'back_again', names: ['SHOP-5'], by: 'rule', why: 'on the same day, after it went live' },
  { text: 'Filter for shoes is not there on my new phone.', day: '2026-12-20', version: 'v4.12.3 (iPhone)', linked: ['SHOP-4', 'SHOP-5'], verdict: 'back_again', names: ['SHOP-4', 'SHOP-5'], by: 'rule', why: 'both are live, the newest since 15 December' },
  // finished, but nothing says that it is live
  { text: 'Pictures still take for ever.', day: '2026-12-22', linked: ['SHOP-6'], verdict: 'not_clear', names: ['SHOP-6'], by: 'rule', why: 'SHOP-6 is done, without a release and without a merge' },
  { text: 'The photo of the blue jacket never loads on my phone.', day: '2026-12-19', version: '4.12', linked: ['SHOP-6'], verdict: 'not_clear', names: ['SHOP-6'], by: 'rule', why: 'the same: nobody can say whether it came back' },
];

/** When an example came, in milliseconds: at noon, after what went live that morning. */
export const exampleTime = (e: Pick<VerdictExample, 'day'>): number => Date.parse(`${e.day}T12:00:00Z`);
