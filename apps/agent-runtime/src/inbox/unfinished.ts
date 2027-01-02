import type { ApprovalRequest, UnfinishedText } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/**
 * Something in a text of the input that nobody has finished: "Dear [Customer Name]", "you find the label attached" with nothing attached, a telephone number that nobody has named,
 * "Herr Kim" where the case says "gender: female", "3 × 49.90 EUR, that is 139.70 EUR", the account of another customer, "as my colleague promised you", "31.20 EUR" out of the field "purchase_price", "84.03 euros" out of the field "net_amount", "04/03/2027" for 3 April in a letter to London.
 */
export const Unfinished = z.object({
  /** The way to the field in `input`: `["lines", "1", "note"]`. */
  path: z.array(z.string()),
  /** A gap that nobody has filled in; an attachment that the text speaks of and that is not there; words of the model for whoever works with it, and not for whoever gets the text; a telephone number, an account, an address or a link that stands in nothing that the agent has read; somebody addressed as Mr or Ms where nothing that it has read says so; a sum, a share or a total that is worked out wrongly; a text in another language than the one of whoever gets it, and `written` is how it begins; or a day of the week on which that day is not; something that belongs to somebody who does not get the text; or a sentence that says that we have promised something, where only somebody who wants it says so; something that is for colleagues, in a text for somebody outside; a question for something that they have written already; a name below it that stands in nothing that the agent has read, or that is the one of whoever gets it; or a sentence that says that a human being has written it; thanks for a photo or a receipt that did not come with the letter which says so; the wrong one of the two words for "you" that some languages have, such as "du" and "Sie"; or a link to a page that whoever gets it cannot open; or a day or a number that whoever gets the text takes for another one than the one that the agent has read, such as 04/03/2027 for 3 April, and `1.250 EUR` in English; or a time or a day by the clock of Greenwich, as the agent has read it in `2027-01-08T14:00:00Z`, where the clock of the workflow shows another one. Or an amount that is without the tax, in cents or in another currency where the agent has read it, and nothing here says so. */
  kind: z.enum(['gap', 'attachment', 'to_us', 'nowhere', 'salutation', 'sum', 'weekday', 'of_another', 'language', 'letters', 'promised', 'for_colleagues', 'known', 'signed', 'human', 'not_attached', 'form_of_you', 'wrong_amount', 'granted', 'closed_link', 'other_day', 'other_number', 'other_clock', 'marks', 'messages']) satisfies z.ZodType<UnfinishedText['kind']>,
  /** As it stands in the text. A long sentence is cut. */
  written: z.string(),
  /** For `wrong_amount`: the field in which the agent has read it. Null: it was read with the access of a person. For `salutation`: what the agent has read that says the other, such as "gender: female". Null: nothing says anything, and no person is asked because of it alone. For `of_another`: whose it is. For `for_colleagues`: the field in which the agent has read it, or what stood beside it. Null: it was read with the access of a person, and is for nobody else. For `known`: what whoever gets the text has written already. For `signed`: how the text greets whoever gets it, when it is signed by the same name. For `form_of_you`: what says the other word. For `closed_link`: the system whose page it is, such as "Jira". For `other_day`, `other_number` and `other_clock`: what the agent has read, such as `2027-04-03`, `1250.00` and `2027-01-08T14:00:00Z`. Null: nothing says which one is meant. */
  read: z.string().nullable(),
  /** For `sum` what comes out, as the text writes its numbers: `149.70`, `149,70`, `25 %`. For `wrong_amount` how much it is: `100.00 EUR`, or `100.00` where nothing says the currency. For `weekday` the number of the right one, from `1` for Monday to `7`. For `other_day` and `other_number` what whoever gets the text takes it for: `2027-03-04`, `1.25`. For `other_clock` what the clock of the workflow shows, with its place: `2027-01-08T15:00:00+01:00[Europe/Berlin]`, and of a day without a time `2027-04-03[Europe/Berlin]`. Null: nobody can say it, it can be read in two ways, or there is nothing to work out. */
  is: z.string().nullable(),
  /** Of `language`, the one of the text by its short name: `de`. Of `letters`, one that is written with these letters. */
  language: z.string().optional(),
  /** Of `language`: those in which the text belongs, because whoever gets it writes so, or because the package says so. */
  theirs: z.array(z.string()).optional(),
  /** Of `for_colleagues`: `read` is the name of a field, such as `purchase_price`. Otherwise it is what stood beside it, such as "do not tell customers". Of `form_of_you`: `read` stands in the same text. Otherwise the agent has read it. */
  inField: z.boolean().optional(),
  /** Of `messages`: so many text messages are paid for, and so many it would be without the signs in `written`. The same number twice: it is long, and `written` is how it begins. */
  messages: z.object({ are: z.number().int(), could: z.number().int() }).optional(),
  /** Of `wrong_amount`, what it is where it was read: without the tax, in cents, or in another currency than the text says. */
  amountIs: z.enum(['without_tax', 'in_cents', 'other_currency']).optional(),
})

export const unfinishedView = ({ unfinished = [] }: Pick<ApprovalRequest, 'unfinished'>): z.input<typeof Unfinished>[] =>
  unfinished.map(({ path, read = null, is = null, ...one }) => ({ ...one, read, is, path: path.split('/').slice(1) }))
