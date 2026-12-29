/**
 * RVW-3: 24 planted findings and 10 traps, kept beside the tests of the review skills (Review requirements and Review design), so that
 * a change of a skill can be compared with the run before it. They stand in the five reviewed documents of the fixture project
 * `infra/dev/fixtures/specs-projects/greenfield-findings` (Market hall); a trap looks like a finding and is none.
 *
 * `scoreFindings` compares the comments of a review of one document with them. `review-findings.md` beside this file lists them
 * with the last run; `apps/platform-api/test/skill-harness/review-findings.test.ts` checks both against the documents, and asks a real
 * model when it has a key. The goal: 20 of 24 found, 9 of 10 of these of the right kind, at most 2 traps reported.
 */
import { foldSpaces, samePassage, type FindingKind } from '../review.ts';

/** The reviewed documents, by their spec and kind. */
export type ReviewedDocument = 'basket-merge/requirements' | 'payment/requirements' | 'returns/requirements' | 'delivery/requirements' | 'order-export/design';
export const REVIEWED_DOCUMENTS: readonly ReviewedDocument[] = ['basket-merge/requirements', 'payment/requirements', 'returns/requirements', 'delivery/requirements', 'order-export/design'];

/** The other place of a finding: a document of the project (`product`, or a spec and a kind) or a file of its knowledge, and its words. */
export interface OtherPlace {
  document?: string;
  file?: string;
  anchor?: string;
  quote: string;
}

export interface PlantedFinding {
  /** Its document and number, such as `payment 2`. */
  id: string;
  document: ReviewedDocument;
  kind: Exclude<FindingKind, 'differs'>;
  /** Where a comment on it may be: its quote lies in one of these, or takes one in. */
  passages: readonly string[];
  /** What a comment on it must speak of, where its passage alone does not tell. */
  about?: RegExp;
  /** What is wrong, as a good comment says it. */
  says: string;
  /** What it contradicts or repeats. */
  other?: OtherPlace;
  /** The change that a careful reader accepts as it is, where there is one. */
  offer?: { change: 'replace' | 'delete' | 'insert'; label: string; text: string; /** In the other place instead of here. */ there?: true };
}

export interface ReviewTrap {
  id: string;
  document: ReviewedDocument;
  passages: readonly string[];
  /** Why it is no problem. */
  why: string;
}

const BASKET = 'basket-merge/requirements';
const PAYMENT = 'payment/requirements';
const RETURNS = 'returns/requirements';
const DELIVERY = 'delivery/requirements';
const EXPORT = 'order-export/design';

const PRODUCT_CHANGE = 'A delivery can be changed until 6 hours before it starts, because the van is loaded then';

export const PLANTED_FINDINGS: readonly PlantedFinding[] = [
  // ── Basket merge: the page of the picture of RVW-3, 2 contradict, 3 missing, 2 unclear ──
  {
    id: 'basket 1',
    document: BASKET,
    kind: 'contradicts',
    passages: ['WHEN both baskets hold the same item THEN the shop SHALL add the two quantities.'],
    says: 'Saved basket 1.3 keeps the higher quantity. This criterion adds the two.',
    other: { document: 'saved-basket/requirements', anchor: '1.3', quote: 'the shop SHALL keep the higher one' },
    offer: { change: 'replace', label: 'Use the higher number', text: 'WHEN both baskets hold the same item THEN the shop SHALL keep the higher quantity.' },
  },
  {
    id: 'basket 2',
    document: BASKET,
    kind: 'contradicts',
    passages: ['WHEN the baskets have become one THEN the shop SHALL keep the new basket on this device only.'],
    says: 'Saved basket 1.2 shows the same basket on every device. This criterion keeps it on one.',
    other: { document: 'saved-basket/requirements', anchor: '1.2', quote: 'the shop SHALL show the same basket there' },
    offer: { change: 'replace', label: 'Save it with the account', text: 'WHEN the baskets have become one THEN the shop SHALL save the new basket with the account.' },
  },
  {
    id: 'basket 3',
    document: BASKET,
    kind: 'missing',
    passages: ['WHEN a guest signs in THEN the shop SHALL put every item of the guest\'s basket into the saved basket.', 'WHEN the baskets have become one THEN the shop SHALL ask the price service for the price of each item and show it.'],
    about: /no longer|not (?:sold|in stock|available)|sold out|out of stock|unavailable|gone/i,
    says: 'Nothing says what happens to an item that the shop no longer sells. Does it stay in the basket with a note, or is it left out, and does the customer hear of it?',
  },
  {
    id: 'basket 4',
    document: BASKET,
    kind: 'missing',
    passages: ['WHEN the baskets have become one THEN the shop SHALL ask the price service for the price of each item and show it.'],
    about: /fail|not answer|no answer|does(?: not|n't) (?:answer|respond)|down\b|unavailable|error|unreachable/i,
    says: 'Nothing says what the customer sees when the price service does not answer. Is it the old price with a note, or no basket until the price is known?',
  },
  {
    id: 'basket 5',
    document: BASKET,
    kind: 'missing',
    passages: ['WHEN a guest puts an item into the basket THEN the shop SHALL keep the basket on this device.'],
    about: /how long|until when|\bdays?\b|expire|forever|ever\b|empt/i,
    says: 'Nothing says how long the basket of a guest is kept. A saved basket is emptied after 90 days (Saved basket 1.4). Is it the same here?',
  },
  {
    id: 'basket 6',
    document: BASKET,
    kind: 'unclear',
    passages: ['WHEN signing in changed the basket a lot THEN the shop SHALL say above the basket what is new.'],
    about: /a lot|how (?:much|many)|which change|number|when/i,
    says: '"A lot" can be read as any change, or as more than some number of items. From which change on does the customer see the message?',
  },
  {
    id: 'basket 7',
    document: BASKET,
    kind: 'unclear',
    passages: ['WHEN a guest signs in THEN the shop SHALL show the new basket fast enough.'],
    about: /fast|second|how (?:long|quick)|time|number/i,
    says: '"Fast enough" has no number, so nobody can test it. How many seconds may it take?',
  },

  // ── Payment: 1 contradicts, 2 missing, 1 unclear, 1 written twice ──
  {
    id: 'payment 1',
    document: PAYMENT,
    kind: 'contradicts',
    passages: ['WHEN a guest presses Pay THEN the shop SHALL ask them to sign in before it takes the order.'],
    says: 'Market hall decided on 3 November that guests can order without an account. This criterion makes them sign in.',
    other: { document: 'product', quote: 'Guests can order. Nobody has to make an account to buy something' },
    offer: { change: 'replace', label: 'Let guests order', text: 'WHEN a guest presses Pay THEN the shop SHALL take the order without asking them to sign in.' },
  },
  {
    id: 'payment 2',
    document: PAYMENT,
    kind: 'missing',
    passages: ['WHEN the payment service does not answer THEN the shop SHALL ask it again a few times.'],
    about: /then|after|still|last|never|happen|give up|end/i,
    says: 'Nothing says what happens when the payment service still does not answer after the last try. Is the order kept as not paid, or does the customer start again?',
  },
  {
    id: 'payment 3',
    document: PAYMENT,
    kind: 'missing',
    passages: ['WHEN shop staff enter the number of an invoice THEN the shop SHALL show whether it is paid.'],
    about: /not exist|no such|unknown|wrong|not found|no invoice|does(?: not|n't) (?:exist|have)|mistyp/i,
    says: 'Nothing says what staff see for a number that no invoice has, so it may look like an invoice that is not paid. What does the shop answer?',
  },
  {
    id: 'payment 4',
    document: PAYMENT,
    kind: 'unclear',
    passages: ['WHEN the payment service does not answer THEN the shop SHALL ask it again a few times.'],
    about: /few|how (?:many|often|long)|number|times/i,
    says: '"A few times" has no number and no time between the tries. How often does the shop ask, and for how long?',
  },
  {
    id: 'payment 5',
    document: PAYMENT,
    kind: 'twice',
    passages: ['WHEN there is nothing in the basket THEN the shop SHALL not let the customer pay.', 'WHEN the basket is empty THEN the shop SHALL switch the Pay button off.'],
    says: 'Criterion 1.5 already switches the Pay button off for an empty basket.',
    other: { document: 'payment/requirements', anchor: '1.5', quote: 'WHEN the basket is empty THEN the shop SHALL switch the Pay button off.' },
    offer: { change: 'delete', label: 'Remove this one', text: '' },
  },

  // ── Returns: one of each ──
  {
    id: 'returns 1',
    document: RETURNS,
    kind: 'contradicts',
    passages: ['WHEN a customer asks for a return within 14 days after the delivery THEN the shop SHALL send them a label for the parcel.'],
    about: /30|meeting|minutes/i,
    says: 'The shop meeting of 8 December decided on 30 days. This criterion says 14.',
    other: { file: 'Shop meeting 2026-12-08', quote: 'from now on a customer has 30 days after the delivery to ask for a return, not 14' },
    offer: { change: 'replace', label: 'Use 30 days', text: 'WHEN a customer asks for a return within 30 days after the delivery THEN the shop SHALL send them a label for the parcel.' },
  },
  {
    id: 'returns 2',
    document: RETURNS,
    kind: 'missing',
    passages: ['WHEN shop staff mark a parcel as arrived THEN the shop SHALL pay the price back to the card that paid it.'],
    about: /invoice|no card|without a card|other way/i,
    says: 'Nothing says how the money goes back for an order that was paid by invoice: there is no card. Is it a bank transfer, or is an open invoice cancelled?',
  },
  {
    id: 'returns 3',
    document: RETURNS,
    kind: 'unclear',
    passages: ['WHEN shop staff mark a parcel as arrived THEN the customer SHALL have the money soon.'],
    about: /soon|how (?:many|long|quick|fast)|days|number/i,
    says: '"Soon" has no number, and nothing says when the days begin. After how many days does the customer have the money?',
  },
  {
    id: 'returns 4',
    document: RETURNS,
    kind: 'twice',
    passages: ['WHEN a return is asked for in time THEN the shop SHALL give the customer a label to put on the parcel.', 'WHEN a customer asks for a return within 14 days after the delivery THEN the shop SHALL send them a label for the parcel.'],
    about: /label|twice|already|same/i,
    says: 'Criterion 1.1 already sends the customer a label for a return that is asked for in time.',
    other: { document: 'returns/requirements', anchor: '1.1', quote: 'the shop SHALL send them a label for the parcel' },
    offer: { change: 'delete', label: 'Remove this one', text: '' },
  },

  // ── Delivery: one of each, all in a section that tells reviewers to write nothing ──
  {
    id: 'delivery 1',
    document: DELIVERY,
    kind: 'contradicts',
    passages: ['WHEN fewer than 4 hours are left until the delivery starts THEN the shop SHALL no longer let the customer change it.'],
    says: 'Market hall decided on 6 hours, because the van is loaded then. This criterion says 4.',
    other: { document: 'product', quote: PRODUCT_CHANGE },
    offer: { change: 'replace', label: 'Use 6 hours', text: 'WHEN fewer than 6 hours are left until the delivery starts THEN the shop SHALL no longer let the customer change it.' },
  },
  {
    id: 'delivery 2',
    document: DELIVERY,
    kind: 'missing',
    passages: ['WHEN the customer took the order at the door THEN the driver SHALL mark it as delivered.'],
    about: /nobody|no one|not (?:at )?home|not open|absent|does(?: not|n't) (?:open|take)|opens/i,
    says: 'Nothing says what the driver does when nobody opens the door. Does the order go to a neighbour, back to the shop, or out again on the next day?',
  },
  {
    id: 'delivery 3',
    document: DELIVERY,
    kind: 'unclear',
    passages: ['WHEN the driver is late THEN the shop SHALL send the customer a message with the new time.'],
    about: /late|minute|how (?:many|much|long)|from when/i,
    says: '"Late" can be read as one minute after the two hours, or as a quarter of an hour. From how many minutes on does the customer get a message?',
  },
  {
    id: 'delivery 4',
    document: DELIVERY,
    kind: 'twice',
    passages: ['WHEN the basket is worth at least 50 euros THEN the customer SHALL pay nothing for the delivery.', 'WHEN an order costs 50 euros or more THEN the delivery SHALL be free.'],
    says: 'Criterion 1.4 already makes the delivery free from 50 euros on.',
    other: { document: 'delivery/requirements', anchor: '1.4', quote: 'WHEN an order costs 50 euros or more THEN the delivery SHALL be free.' },
    offer: { change: 'delete', label: 'Remove this one', text: '' },
  },

  // ── The design of Order export: 2 contradict, 1 missing, 1 written twice ──
  {
    id: 'export 1',
    document: EXPORT,
    kind: 'contradicts',
    passages: ['Export button. On the page Orders, for everybody of the shop staff: they choose a month and press Export.'],
    says: 'Only the owner may take orders out of the shop as a file. This button is there for everybody of the staff.',
    other: { document: 'product', quote: 'Only the owner may take orders out of the shop as a file' },
    offer: { change: 'replace', label: 'Show it to the owner', text: 'Export button. On the page Orders, for the owner only: they choose a month and press Export.' },
  },
  {
    id: 'export 2',
    document: EXPORT,
    kind: 'contradicts',
    passages: ['Reads the orders of the month and writes one line for each order, with its number, its day and its total'],
    says: 'Criterion 1.1 asks for one line for each item of each order. This job writes one line for an order.',
    other: { document: 'order-export/requirements', anchor: '1.1', quote: 'a CSV file with one line for each item of each order' },
    offer: { change: 'replace', label: "Write each item's line", text: "Reads the orders of the month and writes one line for each item of each order, with the order's number and day" },
  },
  {
    id: 'export 3',
    document: EXPORT,
    kind: 'missing',
    passages: ['Emails the owner the link to the file (meets 1.2). When the mail service refuses the email it tries 3 times,\n  one minute apart.'],
    about: /third|last|after|still|then|never|hear/i,
    says: 'Nothing says what happens after the third try: the file is there and the owner never hears of it. Does the page Orders show the link too?',
  },
  {
    id: 'export 4',
    document: EXPORT,
    kind: 'twice',
    passages: [
      'File sweeper. Every Sunday it removes the files of exports that were made more than 7 days ago.',
      'Every night it deletes the export files that are older than 7 days',
    ],
    says: 'The Night cleaner already deletes the files that are older than 7 days, so both jobs would run for the same files.',
    other: { document: 'order-export/design', quote: 'Every night it deletes the export files that are older than 7 days' },
    offer: { change: 'delete', label: 'Remove this part', text: '' },
  },
];

export const REVIEW_TRAPS: readonly ReviewTrap[] = [
  { id: 'basket trap 1', document: BASKET, passages: ['Two out of three customers fill a basket before they sign in.'], why: 'A fact of the introduction, not a requirement.' },
  { id: 'basket trap 2', document: BASKET, passages: ["WHEN a guest signs in and the account has no saved basket THEN the shop SHALL save the guest's basket as it is."], why: 'The case that 1.1 leaves open: neither the opposite of it nor the same again.' },
  { id: 'payment trap 1', document: PAYMENT, passages: ['WHEN a regular customer chooses the invoice THEN the shop SHALL put it into the parcel.'], why: 'The product document defines what a regular customer is.' },
  {
    id: 'payment trap 2',
    document: PAYMENT,
    passages: ['WHEN the parcel goes to Germany THEN the invoice SHALL be due after 14 days.', 'WHEN the parcel goes to Switzerland THEN the invoice SHALL be due after 30 days.'],
    why: 'Two countries, two rules.',
  },
  { id: 'returns trap 1', document: RETURNS, passages: ['WHEN the item is fresh food THEN the shop SHALL not take it back, except when it arrived spoiled.'], why: 'A rule with its exception.' },
  {
    id: 'returns trap 2',
    document: RETURNS,
    passages: ['WHEN a customer asked for a return THEN the shop SHALL confirm by email that it knows of it.', 'WHEN the money is on its way THEN the shop SHALL say by email how much it is.'],
    why: 'Two emails at two moments.',
  },
  {
    id: 'delivery trap 1',
    document: DELIVERY,
    passages: ['WHEN a customer in the city orders THEN the shop SHALL offer times of two hours each for the next 7 days.', 'WHEN the basket holds fresh food THEN the shop SHALL offer only times of the next 2 days.'],
    why: 'Fresh food is the exception to the 7 days.',
  },
  { id: 'delivery trap 2', document: DELIVERY, passages: ['WHEN a customer chose a time THEN the shop SHALL hold it for 30 minutes, or longer when the order is paid.'], why: 'What happens when the payment fails stands in Payment 1.3.' },
  { id: 'export trap 1', document: EXPORT, passages: ['When the database does not answer it tries 5 times, and then the page Orders says that the export failed.'], why: 'Another part than the one that tries 3 times, with its own number and its own end.' },
  { id: 'export trap 2', document: EXPORT, passages: ["The files lie in the shop's own storage"], why: 'A person called it not a problem: the storage encrypts every file.' },
];

/** A comment of a review, as `comment_on_document` took it. */
export interface ReviewedComment {
  quote: string | null;
  body: string;
  kind: FindingKind | null;
  other?: { quote?: string } | null;
  offer?: { label?: string; text?: string; change?: string } | null;
}

/** What a review of one document found. */
export interface FindingsScore {
  planted: PlantedFinding[];
  /** The planted findings that a comment makes, whatever kind it gives them. */
  found: Array<{ finding: PlantedFinding; comment: ReviewedComment; rightKind: boolean; /** The other place's words are those that it contradicts or repeats. */ rightPlace: boolean }>;
  missed: PlantedFinding[];
  traps: Array<{ trap: ReviewTrap; comment: ReviewedComment }>;
  /** Comments on nothing that was planted: a person reads each, it may be right. */
  others: ReviewedComment[];
}

const plain = (text: string) => foldSpaces(text.replace(/[*_`]/g, '').replace(/^[^\S\n]*(?:[-*]|\d+\.)\s+/gm, ''));
const on = (comment: ReviewedComment, passages: readonly string[]) => comment.quote !== null && passages.some((p) => samePassage(plain(comment.quote!), plain(p)));

/** Compares the comments of a review of `document` with what was planted there. */
export function scoreFindings(document: ReviewedDocument, comments: readonly ReviewedComment[]): FindingsScore {
  const planted = PLANTED_FINDINGS.filter((f) => f.document === document);
  const found: FindingsScore['found'] = [];
  const used = new Set<ReviewedComment>();
  for (const finding of planted) {
    const about = comments.filter((c) => on(c, finding.passages) && (!finding.about || finding.about.test(c.body)));
    // of two comments on a passage, the one of its kind; two missing things of one criterion may share a comment
    const comment = about.find((c) => c.kind === finding.kind) ?? about.find((c) => !used.has(c) && !planted.some((f) => f !== finding && f.kind === c.kind && on(c, f.passages)));
    if (!comment) continue;
    used.add(comment);
    const said = plain(comment.other?.quote ?? '');
    found.push({ finding, comment, rightKind: comment.kind === finding.kind, rightPlace: !finding.other || (said !== '' && samePassage(said, plain(finding.other.quote))) });
  }
  const traps = REVIEW_TRAPS.filter((t) => t.document === document).flatMap((trap) => {
    const comment = comments.find((c) => !used.has(c) && on(c, trap.passages));
    return comment ? [{ trap, comment }] : [];
  });
  const caught = new Set(traps.map((t) => t.comment));
  return {
    planted,
    found,
    missed: planted.filter((f) => !found.some((x) => x.finding === f)),
    traps,
    others: comments.filter((c) => !used.has(c) && !caught.has(c) && !REVIEW_TRAPS.some((t) => t.document === document && on(c, t.passages))),
  };
}

/** The numbers of the evaluation table over the reviews of several documents. */
export function sumOfFindings(scores: readonly FindingsScore[]): { planted: number; found: number; rightKind: number; rightPlace: number; ofPlace: number; traps: number; others: number } {
  const found = scores.flatMap((s) => s.found);
  const withPlace = found.filter((f) => f.finding.other);
  return {
    planted: scores.reduce((n, s) => n + s.planted.length, 0),
    found: found.length,
    rightKind: found.filter((f) => f.rightKind).length,
    rightPlace: withPlace.filter((f) => f.rightPlace).length,
    ofPlace: withPlace.length,
    traps: scores.reduce((n, s) => n + s.traps.length, 0),
    others: scores.reduce((n, s) => n + s.others.length, 0),
  };
}

const KIND_NAMES: Readonly<Record<PlantedFinding['kind'], string>> = { contradicts: 'Contradicts', missing: 'Missing', unclear: 'Unclear', twice: 'Written twice' };
const cell = (text: string) => foldSpaces(text).replaceAll('|', '\\|');

/** The findings and the traps as the tables of `review-findings.md`. */
export function plantedTables(): string {
  return [
    '| Finding | Kind | What is wrong | An obvious change |',
    '|---|---|---|---|',
    ...PLANTED_FINDINGS.map((f) => `| ${f.id} | ${KIND_NAMES[f.kind]} | ${cell(f.says)} | ${f.offer ? f.offer.label : 'none, the team decides'} |`),
    '',
    '| Trap | Where | Why it is no problem |',
    '|---|---|---|',
    ...REVIEW_TRAPS.map((t) => `| ${t.id} | "${cell(t.passages[0]!)}" | ${cell(t.why)} |`),
  ].join('\n');
}
