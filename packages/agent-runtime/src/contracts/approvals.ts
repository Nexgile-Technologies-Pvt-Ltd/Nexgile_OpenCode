import type { PackageKind } from './benches.ts'
import type { CheckFinding, FoundInFile } from './content.ts'
import type { ComputerPicture } from './events.ts'
import type { SeenBy } from './gateway.ts'
import type { Decimal, Json, JsonObject, Time } from './json.ts'
import type { LimitUse, PartsBefore, PlacesBefore } from './ledger.ts'
import type { Problem, RunScope } from './scope.ts'
import type { AskReason, KeptHow, ShownBefore } from './tools.ts'

/** Who is asked, and until when. */
export interface AskedPeople {
  /** The role whose people may decide, or `person:<id>` for one person. */
  role: string
  /** This person was asked alone because it is their own request (`own.only`). The role that the package names, and that they have. */
  ofRole?: string
  /** Asked at the deadline, when nobody of `role` has answered. */
  standInRole: string | null
  /** When the stand-in is asked. */
  deadline: Time
  /** When it is over without an answer. That is a no. */
  end: Time
  /** Which part of the time counts, as the package says it. Both times above go by it already, and so do the reminders. Without it, every hour counts. */
  clock?: AnswerClock
  /**
   * The Runtime asks this by itself, and no package has said for how long. Its two times are lengths of every hour then. Once the area has said when its people
   * work, they become as many working days.
   */
  ours?: true
  /**
   * Who must not decide (`never_by`), by their email addresses, or by the signs of those that the area hides. They are not asked, nothing lifts it, and for everybody else
   * it stands beside the request.
   */
  never?: string[]
}

/** Which part of the time counts for an answer: the words of a package (docs/agents/approvals.md#only-while-people-work). */
export type AnswerClock = 'working_days' | 'working_hours'

/** How the time of an answer runs in an area. Whoever asks works out with it when the time is over. */
export interface RunsTime {
  /**
   * Without it, as where nobody has said when people work.
   *
   * - Repeat: only reads.
   * - Restart: the same answer, as long as nobody has changed the hours in between.
   * - Cancel: does not concern it.
   */
  times?(areaId: string, clock: AnswerClock | undefined): { later(from: Date, ms: number): Date; between(from: Date, to: Date): number; middle(from: Date, to: Date): Date }
}

/** As in the format of a package (`MAIL_KINDS`, `MAIL_LANGUAGES`): the kinds of values that an area has to allow, and the languages around the words. */
type MailKind = 'amount' | 'person' | 'text'
type MailLanguage = 'en' | 'de'

/** The email that says it waits, in the words of the package and with the values of this case (FLW-9). People of the area get it. */
export interface AskedMail {
  subject: string
  /** With the lines that say what it is about. */
  text: string
  /** Which kinds of values the package lets stand in it. Where the area does not allow one of them, the email says only that something waits. */
  kinds: MailKind[]
  /** The design of the organization that the package names, by its name (STP-3). */
  design?: string
  /** What looks like an address of the web in the values of the text: the email makes no link of it. */
  foreign?: string[]
}

/** People outside the company who may answer, without an account (FLW-9). Without `enough`, the answer of one of them is enough. */
export interface AskedOutside {
  /** The title of the package, for the end of the email. */
  from: string
  kinds: MailKind[]
  people: OutsidePerson[]
  /** So many of them have to say yes (STP-3). They are counted as one yes, and nobody of them is enough alone. */
  enough?: 'one' | 'all' | 'each_group' | number
  /** Which answer of the form is a yes. Without it, every answer is one. */
  yes?: { field: string; is: string }
  /** So long after the email, whoever has not answered is reminded, and their link ends. */
  remindMs?: number
  endMs?: number
  /** The design of the organization for the email and the page, by its name. */
  design?: string
  /** The files of the case that they may open, by their ids. */
  files: string[]
}

export interface OutsidePerson {
  email: string
  name: string | null
  /** In which everything here is written. */
  language: MailLanguage
  subject: string
  text: string
  /** What the question is about, one line for each, below the text and on the page. */
  facts?: Array<{ label: string; value: string }>
  /** As in `AskedMail`. */
  foreign?: string[]
  /** On the button of the email, and on the link below it for whoever says no. */
  button?: string
  no?: string
  /** What stands on their page, above the answer. */
  page: string
  /** The words of the form in their language, by the name of the field. */
  fields?: Record<string, { label?: string; help?: string; options?: Record<string, string> }>
  /** To which group they belong, for one yes of each group. */
  group?: string
}

/** What one of several people outside has said to a question (STP-3). */
export interface SaidOutside {
  name?: string
  group?: string
  yes: boolean
  at: string
  /** Of a no without the form. */
  reason?: string
  /** The form. */
  answer?: JsonObject
}

/** Where the values of an action stand in the scan of a pile, in which several papers lie one behind the other (docs/agents/files.md). */
export interface OutOfPapers {
  /** The number of the file. */
  file: string
  /** So many papers lie in it. */
  documents: number
  /** No single one of them has all values: the amount is out of one, and the account out of another. */
  isMixed: boolean
  /** The papers in which they stand, by their pages: what a paper calls itself can be something that the rules of the area hide. `paths`: `/amount`, `/lines/1/account`. */
  parts: Array<PagesOfPaper & { paths: string[] }>
}

/** On which pages of a file one paper stands. */
export type PagesOfPaper = { from: number; to: number }

/** The scan of a pile out of which something was done, and the papers in it with which nothing was done yet in this case. */
export interface PapersLeft {
  /** The number of the file. */
  file: string
  /** So many papers lie in it. */
  documents: number
  /** Out of these the values of this action were. */
  used: PagesOfPaper[]
  left: PagesOfPaper[]
}

/** What a letter may say of a danger. `could`: nothing has happened yet. `data`: data of somebody came into the wrong hands. `dangersIn` of `@nexgile/agent-spec/danger` finds it. */
export type LetterDanger = 'hurt' | 'gas' | 'fire' | 'shock' | 'could' | 'data'
/** Something in a text of an input that nobody has finished. `unfinishedIn` of `@nexgile/agent-spec/unfinished` finds it. */
export interface UnfinishedText {
  /**
   * `gap`: "[Customer Name]". `attachment`: the text speaks of one, and nothing goes along. `to_us`: a model says it to whoever works with it.
   * `nowhere`: a telephone number, an account, an address or a link that stands in nothing that the agent was given. `salutation`: "Herr Kim", where
   * nothing that the agent was given says so, or something there says the other. `sum`: "3 × 49.90 EUR, that is 139.70 EUR". `weekday`: "Tuesday, 8 January
   * 2027", and that is a Friday. `of_another`: it was read in a record of somebody who does not get the text. `language`: the text is in another language than the
   * one of whoever gets it (docs/agents/their-language.md). `letters`: a word in other letters than the rest. `promised`: it says that we have promised
   * something, and only whoever wants it says so (docs/agents/said-to-be-promised.md). `for_colleagues`: it was read where it says that it is for colleagues, and somebody outside gets the text (docs/agents/for-colleagues.md).
   * `known`: it asks them for something that they have written already. No person is asked because of it. `signed`: by a name that stands in nothing that
   * the agent was given, or by the one of whoever gets the text. `human`: it says that a human being has written it, and an agent has.
   * `form_of_you`: it says "du" where "Sie" belongs, or both. No person is asked because of it. `closed_link`: a page that only colleagues can open, and somebody outside gets the text.
   * `other_day`: "04/03/2027", and whoever gets it takes it for another day than the one that the agent has read, or it can be two. `other_number`: the same with
   * "1.250 EUR" in English. `other_clock`: "14:00" out of "2027-01-08T14:00:00Z", and in Berlin it is 15:00, or a day that is another one there. A person is asked when something says that it is wrong.
   * `not_attached`: it speaks of a photo or a receipt as if it were here, and none came with their letter (docs/agents/not-attached.md).
   * `wrong_amount`: where the agent has read this amount, it is without the tax, in cents or in another currency, and nothing here says so (docs/agents/right-amounts.md).
   * `marks`: signs of Markdown that nobody turns into anything there, such as "**Your lamp**". `messages`: it is more text messages than it has to be, or a whole letter.
   * No person is asked because of these two (docs/agents/as-it-arrives.md).
   * `granted`: it gives somebody something at our cost, and nothing of ours allows it (docs/agents/what-an-agent-gives-away.md).
   */
  kind: 'gap' | 'attachment' | 'to_us' | 'nowhere' | 'salutation' | 'sum' | 'weekday' | 'of_another' | 'language' | 'letters' | 'promised' | 'for_colleagues' | 'known' | 'signed' | 'human' | 'not_attached' | 'form_of_you' | 'wrong_amount' | 'granted' | 'closed_link' | 'other_day' | 'other_number' | 'other_clock' | 'marks' | 'messages'
  /** `/text`, `/lines/1/note` */
  path: string
  /** As it stands in the text, with the signs for hidden values. A long sentence is cut. For `language`, how the text begins. */
  written: string
  /** For `salutation`: what the agent was given and that says the other, such as "gender: female". Left out: nothing says anything, and no person is asked because of it. For `of_another`: whose it is, such as "Ben Weber (K-815)". For `for_colleagues`, where it stood. Left out: whoever decides may not read that. For `known`: what they have written. For `form_of_you`: what says the other one. For `closed_link`: the system whose page it is, such as "Jira". Left out: it leads into the network of the company, or whoever decides may not read values. For `other_day`, `other_number` and `other_clock`: what the agent has read, such as "2027-04-03" and "2027-01-08T14:00:00Z". Left out: nothing says which one is meant. For `signed`: how the text greets whoever gets it, when that is the same name. Left out: the name stands nowhere, and no person is asked because of it. */
  read?: string
  /** Of a sum what comes out, as the text writes its numbers. Of a day of the week the number of the right one, from 1 for Monday on. Of a `wrong_amount` how much it is, such as "100.00 EUR". Null: nobody can say. Of `other_day` and `other_number` what whoever gets it takes it for: `2027-03-04`, `1.25`. Null: it can be read in two ways. Of `other_clock` what the clock of the workflow shows: `2027-01-08T15:00:00+01:00[Europe/Berlin]`, or `2027-04-03[Europe/Berlin]`. */
  is?: string | null
  /** Only for `wrong_amount`: what it is where it was read. `read` is the name of that field. Left out: whoever decides may not read that. */
  amountIs?: 'without_tax' | 'in_cents' | 'other_currency'
  /** Only for `messages`: so many are paid for, and so many it would be without the signs in `written`. The same number twice: it is long, and `written` is how it begins. */
  messages?: { are: number; could: number }
  /** For `language`, the one in which it is written, by its short name: `de`. For `letters`, one that is written with these letters: `zh`. */
  language?: string
  /** Only for `language`: those in which it could be, such as the one in which they wrote. */
  theirs?: string[]
  /** Only for `for_colleagues`: `read` is the name of a field, such as "purchase_price". Otherwise it is what stood beside it, such as "do not tell customers". And for `form_of_you`: `read` stands in the same text. Otherwise the agent has read it. */
  inField?: boolean
}

/** An address that stands in nothing that the agent was told. `path`: where it is in the input, such as `/to/0`. `near`: what it has read and looks like it, the most alike first. */
export interface UnreadAddress {
  path: string
  address: string
  near: string[]
  /** It is a telephone number. Left out: an address of an email. */
  phone?: OddPhone
}
/**
 * What is odd about a telephone number (docs/agents/telephone-numbers.md). `nowhere`: it stands in nothing that the agent was told. `added`: it stands there
 * without a country, and nothing says that it is this one. `other_country`: it stands there with another one. `dropped`: it stands there with a country, or
 * beside one, and was given without it. `landline`: a text message goes to a telephone at the wall.
 */
export interface OddPhone {
  is: 'nowhere' | 'added' | 'other_country' | 'dropped' | 'landline'
  /** Of the number as it was given, by ISO 3166. Null: it says none, or nobody can tell. */
  country: string | null
  /** As it stands in what the agent was told, for `added`, `other_country` and `dropped`. */
  read?: string
}
/** A telephone that an action reaches. */
export interface PhoneReached {
  /** `/to`, `/people/1/phone` */
  path: string
  /** By ISO 3166. Null: it belongs to no country, or nobody can tell. */
  country: string | null
  /** `costly`: to ring it costs more than an ordinary call. Null: nobody can tell, such as in the United States. */
  kind: 'mobile' | 'landline' | 'costly' | 'satellite' | null
  /** It says no country itself, so `country` is where such a number is at home in this area. */
  isHome?: true
  /** Who has said this number in the case. `title`: of the tool that has read it. `package`: it stands in the package itself. Left out: nobody. */
  from?: { by: 'system' | 'person' | 'answer' | 'others' | 'package'; title?: string }
}

/** A day or a number of an input that stands in a text of the case where it can be read in two ways: "03/04/2027", "1.234". `readTwoWays` of `@nexgile/agent-spec/claims` finds them. */
export interface TwoWays {
  /** `/day`, `/parts/1/on` */
  path: string
  kind: 'day' | 'number' | 'moment'
  /** As it stands in the text. */
  written: string
  took: string
  /** Of a moment the same as `took` when the text says "my time" and nobody knows where that is. */
  other: string
  /** What says that the other one is meant: the same text, with `by`; what the area says about how people write there; the language of the text, in `by`, such as `fr`; or nothing. */
  tells: 'text' | 'area' | 'language' | 'nothing'
  by?: string
  /** `written` is a word such as "tomorrow", and its text is from this day: `other` is counted from there, and `took` from a later day on which it was read. */
  writtenOn?: string
  /** Of a moment: `written` is a time such as "3 pm", and `took` and `other` are the moment by this clock, which is the one of the workflow. */
  timeZone?: string
}

/** One of several records that an answer held: what tells it from the others, and what it is called. */
export interface FoundRecord {
  key: string
  name: string | null
  /** What is another one at each of them. `address.city`: it stands in the address. */
  values: Array<{ field: string; value: string | number }>
}

/**
 * The action names a record that stood beside others that fit just as well, such as three customers with one name, and nothing in the case says that it is
 * this one. `oneOfSeveral` of `@nexgile/agent-spec/claims` finds them.
 */
export interface OneOfSeveral {
  /** Where it stands in the input: `/customer_id`. */
  paths: string[]
  /** `name`: they have the name that the case says. `list`: they stand in one list, such as the orders of a customer. Nobody is asked because of a list alone. */
  by: 'name' | 'list'
  name: string | null
  took: FoundRecord
  /** The first one is the one for which most speaks. `puts`: what stands in the input with this one, by its place. Null: the answer did not hold it. */
  others: Array<FoundRecord & { puts: Record<string, Json> | null }>
  /** So many more that are not in `others`. */
  more: number
  /** What the case says: something that only another one has, something of both, or nothing. */
  tells: 'other' | 'both' | 'nothing'
  /** The words of the case that speak for the first of `others`. Left out also when they only stand in what was read with the access of a person. */
  said?: string
  /** It was read with the access of a person, and what stands in it is for nobody else: `took` and `others` are without values then. */
  isTheirs: boolean
  /** Only one with this name was asked for, or the answer says that there are more: nobody knows how many. `others` is empty and `more` is 0 then. */
  isCut?: true
  /** The answer that held them, and the fields on the way to their list: `customers`, or nothing when the answer is the list. */
  from: { observationId: string; list: string }
}

/** A letter says that something is attached, and it is not here (docs/agents/not-attached.md). */
export interface NotAttached {
  /** The sentences themselves, at most three, and so many more. */
  sentences: string[]
  more: number
  /** One was read with the access of a person, so it stands in `sentences` for nobody. */
  isTheirs: boolean
  /** `none`: no file came with the letter. `unknown`: whoever brought the letter says nothing of files. `link`: only the address of a file stands in it. */
  why: 'none' | 'unknown' | 'link'
}

/** It wants something from somebody, and a letter of theirs still waits for its answer in other work (docs/agents/letters-that-wait.md). */
export interface LetterWaits {
  /** What it wants from them, the worst first. `sentence`: as it stands in the text. Null: only the name of the action or of its template says it. Empty: the package says for this action that somebody always looks. The words are those of `WANTS_FROM_THEM` in agent-spec, which these files may not import. */
  wants: Array<{ what: 'threat' | 'money' | 'waiting' | 'day' | 'review' | 'advert'; sentence: string | null }>
  /** At most three, the newest first. */
  letters: Array<{
    /** The run that has it, and its workflow. */
    runId: string
    workflow: string
    /** 0: the run began with it. Else the number of what came later. */
    number: number
    writtenAt: Time
    /** `open`: its run goes on. `failed`: it did not get to an end. `over`: the letter came when the run was over, and nobody has read it. */
    stands: 'open' | 'failed' | 'over'
    /** `number`: nobody knows whether it is of the same person, and it names the same customer, order or invoice. */
    by: 'writer' | 'number'
  }>
  /** So many more that are not in `letters`. */
  more: number
}

/** Whoever it reaches has written how they want to be reached, and this is another way (docs/agents/how-to-reach.md). */
export interface AskedOtherwise {
  /**
   * The sentences themselves, at most three. `what` is wrong with it: it calls them, writes to them, goes to the address or number that they name (`there`), calls
   * them at another time (`hours`), goes to somebody else at their place who must hear nothing of it (`secret`), or comes from an agent, and they want a person (`person`).
   */
  wishes: Array<{ what: 'call' | 'text' | 'email' | 'there' | 'hours' | 'secret' | 'person'; sentence: string; /** "Never call me again": it is meant for more than this case. */ isForGood: boolean; hours: { from: string; until: string; isNot: boolean } | null }>
  more: number
  /** One was read with the access of a person, so it stands in `wishes` for nobody. */
  isTheirs: boolean
  /** With `hours`: what the clock showed there when a person was asked. */
  time: string | null
}
/** It follows from something of which only somebody outside says that it is so, such as "I have sent the lamp back" (docs/agents/their-word.md). */
export interface OnlyClaimed {
  all: Array<{
    /** They have paid, paid twice, sent something back, never got it, or cancelled before. */
    kind: 'paid' | 'paid_twice' | 'sent_back' | 'not_arrived' | 'ended'
    /** The sentences themselves, at most three, and so many more. */
    sentences: string[]
    more: number
    /** One was read with the access of a person, so it stands in `sentences` for nobody. */
    isTheirs: boolean
    /** What a record says instead: that it is not so, or that what they have sent back is on its way. `field` is null when it was read with the access of a person. Null: nothing that was read says anything of it. */
    says: { says: 'no' | 'underway'; field: string | null; value: string | null } | null
  }>
  /** The sentences of its text that say that it is so, at most three. Empty: the action itself follows from it, such as money that goes back. */
  writes: string[]
}
/** Its text says how something stands, and a record that was read says otherwise, so that both cannot be true (docs/agents/how-it-stands.md). */
export interface StandsOtherwise {
  /** At most five of its sentences, each with what the record says. `field` and `value` are null when it was read with the access of a person, and `value` is empty when nothing stands in the field. `readAt`: null when the work began with it. */
  all: Array<{ kind: 'on_its_way' | 'sent' | 'delivered' | 'not_sent' | 'paid' | 'unpaid' | 'refunded' | 'came_back' | 'not_back' | 'ended' | 'running' | 'approved' | 'refused' | 'in_review' | 'in_stock' | 'sold_out'; written: string; field: string | null; value: string | null; readAt: Time | null }>
  more: number
}
/** A letter says that its writer speaks for somebody else, and no record that was read says that they may (docs/agents/for-somebody-else.md). */
export interface SpeaksFor {
  /** The sentences themselves, at most three, and so many more. */
  sentences: string[]
  more: number
  /** One was read with the access of a person, so it stands in `sentences` for nobody. */
  isTheirs: boolean
  /** `said`: they write that they may. `paper`: something that reads like a power of attorney came with the letter. Nobody has looked whether it is real. */
  proof: 'said' | 'paper' | null
  /** What the action does with things of the customer: it tells the writer something, or changes something. Null: neither, as far as anybody knows. */
  does: 'tells' | 'changes' | null
  /** What of the customer's record stands in its text. */
  gives: string[]
  /** What people call this customer: "Rosa Lamont (K-1002)". Null: nobody knows, or it was read with the access of a person. */
  whose: string | null
}

/**
 * Somebody writes to us that somebody of ours has promised, said or approved something (`promisesSaid` of `@nexgile/agent-spec/claims`). It can be so, and it is
 * the word of whoever wants something.
 */
export interface SaidToBePromised {
  /** The sentences themselves, at most five, and so many more. */
  sentences: string[]
  more: number
  /** One was read with the access of a person, so it stands in `sentences` for nobody. */
  isTheirs: boolean
  /** The amounts of this action that stand in nothing that a system, a rule or a colleague has said. */
  amounts: Array<{ value: Decimal; currency: string | null }>
}

/** The answer goes to `noreply@shop.test`, and nobody ever reads it (docs/agents/nobody-reads-it.md). */
export interface NobodyReads {
  /** Where the address stands. Null: the action answers something that was read, and its system writes to this address. */
  path: string | null
  address: string
  /** `name`: the address says so. `says`: the mail does. `form`: the website of the company has passed on what somebody has typed there. `colleague`: a colleague has passed on a letter, and the answer to it, which greets its writer, goes to them. */
  why: 'name' | 'says' | 'form' | 'colleague'
  /** With `says`: the sentence, with the signs for hidden values. Null: it was read with the access of a person. */
  written: string | null
  /** Who has really written, the most likely first, at most three. */
  near: string[]
  /** The mail names somebody, and only a person whose access was used may see who. */
  isHidden: boolean
}

/** The cancellation came on 30 November, and it is booked for 2 December (docs/agents/came-in.md). */
export interface CameIn {
  /** Where the input says another day, at most five. `written`: the sentence, with the signs for hidden values. Null: the field holds the day. */
  says: Array<{ path: string; written: string | null; day: string }>
  /** What its texts say about somebody who was too late, without the day on which that came in. Nobody is asked because of this alone. */
  late: string[]
  /** The last three days on which something of the case came in, by the clock of the workflow. Empty: only a person whose access was used may see them. */
  came: string[]
}

/**
 * "14 days" stands in the terms that hold from 1 January, and the order is of December (docs/agents/which-day-counts.md). `says`: what the input takes from such
 * documents and from nowhere else. Empty: what was decided rests on them. What was read with the access of a person is for nobody else, and so its title, its
 * address and its day are null.
 */
export interface OtherDay {
  says: string[]
  /** With the days on which each of them holds. */
  documents: Array<{ title: string | null; address: string | null; from: string | null; until: string | null }>
  /** What the case is about, and of which day that is. Null: nobody says so, and they do not hold on the day on which somebody was asked. */
  of: { kind: 'order' | 'purchase' | 'contract' | 'booking' | 'trip' | 'expense' | 'damage'; day: string | null } | null
  /** The day that counts. Of a case that only a person may see it is not for whoever decides. */
  day: string
}

/**
 * Why an appointment cannot be when it is asked for, as far as the calendars say it (docs/agents/appointments.md). There are only times in it: what somebody does
 * then is theirs.
 */
export interface OddAppointment {
  /** When it would be. Of a series, its first date. */
  from: Time
  until: Time
  isSeries: boolean
  /** By the clock of which place people read these times. */
  timeZone: string
  /** What stands there already, the first ones. `of`: whose calendar it is, by the address. Null: the one into which it goes. `isOurs`: another action of an agent takes it in this moment. */
  taken: Array<{ of: string | null; kind: 'calendar' | 'guest' | 'room'; from: Time; until: Time; isOurs?: true }>
  /** How many more of them there are. */
  more: number
  /** The time is over already. */
  isPast: boolean
  /** When all of them are free, near to it. */
  free: Array<{ from: Time; until: Time }>
}

/**
 * A word of an input that holds only for some days: "tomorrow", "on Friday", "until 8 January", or a field that is a day. `movingWordsIn` of
 * `@nexgile/agent-spec/claims` finds them, and `@nexgile/agent-spec/moved-days` says what each of them is on another day.
 */
export interface MovingWord {
  path: string
  written: string | null
  says: 'day' | 'weekday' | 'week' | 'month' | 'date' | 'moment'
  shift: number | null
  writtenOn: string
  meant: string
  rightUntil: string
}

/** What somebody of the company has written to a customer since the work began that wants to answer them too: by hand, or with another program. */
export interface AnsweredMeanwhile {
  /** Its number in that system. */
  message: string
  /** As the system calls them. Null: it does not say who. */
  by: string | null
  at: Time
  /** How it begins. */
  text: string
}

export interface ApprovalRequest {
  scope: RunScope
  requestKey: string
  /**
   * SHA-256 of everything that is approved: action, input, release, case, amount and the data that was seen. It binds the approval: when one
   * of them changes, the digest is another one, and the approval does not fit any more.
   */
  digest: string
  actionId: string
  input: JsonObject
  /** The fields of the input that the Runtime has written itself, because they are the person for whom the run works, and what that person is called. */
  person?: { name: string; fields: string[] }
  /** What will happen, in one sentence for the approver. */
  title: string
  amount: { value: Decimal; currency: string } | null
  effect: 'reversible' | 'compensated' | 'final'
  observationIds: string[]
  /** As in the request of the action (`ActionRequest`). */
  seenBy?: SeenBy
  /** The limits that the action counts in, and what it takes from each. What is left of them is looked up when somebody opens the request. */
  limits?: LimitUse[]
  /** The rule or the policy that asks for the approval. */
  askedBy: string
  /** What else would have asked for it by itself, with the same names. Not there: nothing else, or it was asked before 2027-01-02. */
  alsoBy?: string[]
  /** The agent that wants to do it. Not there: a step of the workflow does it by itself, or it takes something back. */
  agent?: string
  /**
   * It rests on documents, and nobody has held what is done to what approved ones say (KDL-5). That is a reason for a person to look, also when
   * the package does not ask for one. `askedBy` is `documents-check` then.
   */
  hasOpenDocuments?: boolean
  /**
   * The run has read something that the check of the content has marked, such as a hidden order. That is a reason for a person to look, also when
   * the package does not ask for one. `askedBy` is `content-check` then.
   */
  isMarked?: boolean
  /**
   * It moves an amount of money that a program of the agent has worked out, and that no system, no rule, no file and no person has said (SBX-3).
   * `askedBy` is `calculation-check` then, unless there is another reason too.
   */
  isCalculated?: boolean
  /**
   * Days and numbers of the input that somebody took out of a text where they can be two, such as "03/04/2027", and nothing in the case says that it is
   * the one that was taken. `askedBy` is `reading-check` when a person is asked because of it alone.
   */
  twoWays?: TwoWays[]
  /** Addresses of the input that the agent has read nowhere. `askedBy` is `address-check` when a person is asked because of it alone, and `phone-check` when it is only about telephone numbers. */
  unread?: UnreadAddress[]
  /** The telephones that it reaches: where each of them is, and who has said its number. */
  phones?: PhoneReached[]
  /**
   * What in its texts nobody has finished (docs/agents/unfinished-letters.md): a gap such as "[Customer Name]", an attachment that is not there, words of the
   * model for whoever works with it, a telephone number that the agent has read nowhere, a wrong "Mr", a sum or a day of the week that is wrong. `askedBy` is
   * `letter-check` when a person is asked because of it alone.
   */
  unfinished?: UnfinishedText[]
  /** Its values stand in the scan of a pile. `askedBy` is `papers-check` when a person is asked because of it alone, and they are out of several papers. */
  papers?: OutOfPapers
  /**
   * Letters that may say that somebody was hurt or can be, or that data is in the wrong hands, and that this rests on (`../danger/reports.ts`): the number of each on the page "Danger in letters", and what it
   * may say. `askedBy` is `danger-check` when a person is asked because of it alone.
   */
  danger?: Array<{ id: string; what: LetterDanger[] }>
  /** Letters that say that somebody has died, and that this rests on (`../passed-away/look.ts`): the number of each on the page "Requests of people". */
  died?: string[]
  /**
   * Records of the input that stood beside others that fit just as well. `askedBy` is `one-of-several-check` when a person is asked because of it alone.
   */
  oneOf?: OneOfSeveral[]
  /** What somebody says that we have promised. `askedBy` is `promise-check` when a person is asked because of it alone. */
  promised?: SaidToBePromised
  /** A letter of the case says that something is attached, and nothing came with it. */
  notAttached?: NotAttached
  /** Whoever wrote speaks for somebody else. `askedBy` is `speaks-for-check` when a person is asked because of it alone. */
  speaksFor?: SpeaksFor
  /** Only somebody outside says that it is so. `askedBy` is `claim-check` when a person is asked because of it alone. */
  onlyClaimed?: OnlyClaimed
  /** Its text says how something stands, and the record says otherwise. `askedBy` is `state-check` when a person is asked because of it alone. */
  standsOtherwise?: StandsOtherwise
  /** It reaches somebody in another way than they have asked for. `askedBy` is `reach-check` when a person is asked because of it alone. */
  askedOtherwise?: AskedOtherwise
  /** A letter of whoever gets it still waits for an answer. `askedBy` is `unanswered-check` when a person is asked because of it alone. */
  letterWaits?: LetterWaits
  /**
   * Words of its texts such as "tomorrow", and days that will be over at some time (docs/agents/days-that-move.md). What they say on the day on which somebody
   * decides is worked out then. `askedFor`: there are some that say something else on this day than when they were written, and it goes out on it. `askedBy`
   * is `days-check` when a person is asked because of that alone.
   */
  moving?: { words: MovingWord[]; timeZone: string; askedFor?: string }
  /** Nobody reads what goes to these addresses, at most five. `askedBy` is `no-reply-check` when a person is asked because of that alone, and `passed-on-check` when it goes to a colleague who has passed a letter on. */
  nobodyReads?: NobodyReads[]
  /** It says another day than the one on which something of its case came in. `askedBy` is `received-check` when a person is asked because of that alone. */
  cameIn?: CameIn
  /** What it takes from documents that hold on other days than the one that its case is of. `askedBy` is `day-check` when a person is asked because of that alone. */
  otherDay?: OtherDay
  /** What stands in the calendars at the time of the appointment that it makes or moves. `askedBy` is `time-check` when a person is asked because of that alone. */
  appointment?: OddAppointment
  /**
   * Others have answered the customer already, and nobody here has read it: the newest first. `askedBy` is `answered-check` when a person is asked because of it alone.
   */
  answered?: AnsweredMeanwhile[]
  /**
   * Why the system itself wants a person to say yes, also when the package asks nobody: everybody can see it, it goes to many, and so on. `askedBy` is
   * `system-check` then, unless there is another reason too.
   */
  asksFirst?: AskReason[]
  /** What would come of it, as its system says: the finished text, who gets it, who is left out. The digest holds for it, and exactly this is done. */
  shows?: ShownBefore
  /** An agent wants to press this on a page (SBX-4). `picture`: the page with a mark at what will be pressed; null when nobody may see it. */
  computer?: { step: string; picture: ComputerPicture | null }
  /** An agent wants to load this on its workbench (TOL-4). It is not on the list of the package, and a yes holds for this run. `why`: in the words of the agent. */
  workbench?: { step: string; from: PackageKind; name: string; why: string }
  /** Files that leave with it, and hold something that a rule of the area hides or asks about, or that nobody could read (FIL-5). `askedBy` is `content-check` then, unless there is another reason too. */
  inFiles?: FoundInFile[]
  /**
   * The servers of the company that want a person to look, or that did not answer (SAF-7). `askedBy` is `company-check` then, unless the package
   * asks too. With `judged` it is no server: a model has judged the text by a rule in words (GRD-4), and `askedBy` is `content-check`. `SAID_NO_CHECK` is
   * none either: somebody whom it is about has said no to it, and `askedBy` is `said-no` when nothing else asks.
   * So is `DIED_CHECK`: a letter behind it says that somebody has died, or a system says so of whoever gets it, and `askedBy` is `died-check`.
   * So is `MESSAGES_CHECK`: somebody who gets it has had many messages from agents, and `askedBy` is `many-messages`.
   */
  checks?: Array<Pick<CheckFinding, 'check' | 'reason' | 'isAway' | 'judged'>>
  /**
   * The same was done before, and a person has taken it back. So a person says whether it is done once more, also when the package does not
   * ask for one. `askedBy` is `taken-back-check` then. `attemptId`: what took it back.
   */
  takenBack?: { attemptId: string; person: string | null; at: Time }
  /**
   * Money goes out with it, and the same action was done for a number that reads like this one: `RE 2027 0815` after `RE-2027-0815`. So a person says whether it is
   * the same work, also when the package does not ask for one. `askedBy` is `reads-alike-check` then, unless there is another reason too. `key`: how the number
   * stands there, null when the values of that case are hidden or gone. `isDone`: false as long as nobody knows yet whether it happened.
   */
  readsAlike?: { attemptId: string; runId: string; at: Time; key: string | null; amount: { value: Decimal; currency: string } | null; isDone: boolean }
  /**
   * The same was left at this record before (`attemptId`, at `at`), and somebody has changed it since: done now, it would change that back. `askedBy` is `changed-back-check` when a
   * person is asked because of it alone. `fields`: what stands there now, and what would stand there again, with signs in place of hidden values. None when it was on a list and is
   * not any more, and with `isTheirs`, when the read was made with the own access of a person. `takenBack`: a person did it here, with the undo.
   * `saidNo`: somebody was asked about the same, and there stands still what they wanted to stay. Somebody wants it again, so it is asked once more.
   * `inTurns`: another one of ours has set something else since, and this has stood there `times` times in a week before. `by`: who has set it, the newest first. `isSame`: to what
   * this one would set it. `isAgreed`: a person had said yes to it then. `within`: the title of the workflow in which an agent did it, and `isTalk`: it was in a conversation.
   */
  putsBack?: {
    attemptId: string
    runId: string
    at: Time
    about: 'value' | 'money' | 'state'
    fields: Array<{ field: string; now: string | null; wanted: string | null }>
    isTheirs?: true
    takenBack?: { attemptId: string; person: string | null; at: Time }
    saidNo?: { approvalId: string; at: Time }
    inTurns?: { times: number; by: Array<{ runId: string; at: Time; isSame: boolean; isAgreed?: true; package: string; kind: 'workflow' | 'agent'; id: string; title: string; within?: string; isTalk?: true }> }
  }
  /**
   * What its system does with fields of this action, as it was seen the last times: it cuts a text after `by` letters, rounds an amount, or moves a day by its clock
   * (docs/agents/kept-otherwise.md). Only what would happen to this one too, as far as anybody can tell.
   */
  keepsOtherwise?: Array<{ field: string; how: KeptHow; by: number | null; times: number; lastAt: Time }>
  /** The condition of that rule, as the package has it: `decimal(${input.amount}) > 500`. Null when it asks every time. */
  because?: string | null
  /**
   * The same rule asks because of what went out before without a yes: together with this one it is more than `over`. `before` is null when nobody can tell
   * what belongs together here, such as without the number of the customer. `same`: for whom it is added up, with the signs of hidden values. Not there: that is not
   * why somebody is asked.
   */
  inParts?: { before: PartsBefore | null; over: Decimal; currency: string | null; withinMs: number; same: string[] }
  /**
   * The same rule asks because it goes somewhere else than before: `another`, and `before` says how many went to other places. Or it is the `first` one for whom it is,
   * or nobody can tell where it goes or for whom (`unknown`). `to` and `for`: where it goes and for whom, with the signs of hidden values.
   */
  elsewhere?: { kind: 'another' | 'first' | 'unknown'; before: PlacesBefore | null; to: string[]; for: string[]; withinMs: number }
  /** The email addresses in its input, as `keyOfAddress` gives them: whoever decides about something with their own address in it reads that, and the decision keeps it. */
  named?: string[]
  /** Who started it or in whose name it happens. They cannot approve it, unless `ownAllowed` says so. */
  excluded: string[]
  /** The package lets those of `excluded` approve it all the same, for this reason. The reason is kept with the decision. */
  ownAllowed?: string | null
  /** Who said no to an earlier request and wanted this one instead. They never approve it: it is their own request now. The inbox finds them itself, so this is only for whom it cannot know. */
  wantedBy?: string[]
  /** As in the request of the action (`ActionRequest`). Not there: 0. */
  retries?: number
  /** As in the request of the action (`ActionRequest`). Whoever is asked can put it off until then. */
  waitsUntil?: Time | null
  /** Two different persons have to say yes. */
  twoPeople: boolean
  /** The package lets a person decide several of these at once, for this reason. Null: each one by itself. */
  together?: string | null
  people: AskedPeople
  mail?: AskedMail
  outside?: AskedOutside
}

/** `refused`: a person said no. `over`: nobody answered in time. `withdrawn`: the run ended before. `used`: the one action is under way. */
export type ApprovalState = 'open' | 'given' | 'refused' | 'over' | 'withdrawn' | 'used'

export interface Approval {
  approvalId: string
  request: ApprovalRequest
  state: ApprovalState
  decisions: ApprovalDecision[]
  /** Everybody who has to has said yes for this time. It is `open` until then, and `given` after that. */
  goesAt?: Time
  /** Everybody who has to has decided, and whoever did can take it back until then. It is `open` until then. */
  countsAt?: Time
  /** It was put off, and its time went by without it, or whoever said yes has taken it back. Ask anew: that is another approval, although nothing is different. */
  asksAgain?: true
}

export interface ApprovalDecision {
  /** A person of the area, or `outside:<id>` for somebody outside. */
  person: string
  answer: 'yes' | 'no'
  reason: string | null
  /** With a no: the input that the person wants instead. The run may ask anew with it, which is another request with another digest. */
  wanted: JsonObject | null
  at: Time
}

/**
 * Asks people whether an action may be done (GTW-4). No answer is never a yes. When it is decided or over, the run gets the signal
 * `approvalSignal(approvalId)` with the state as its value.
 */
export interface Approvals extends RunsTime {
  /**
   * Asks. The people see it at once.
   *
   * - Repeat: the same run, `requestKey` and `digest` give the same approval, however it stands. Another digest withdraws the open one and
   *   asks anew.
   * - Restart: an approval that was answered is there, and its reminders and its deadline go on.
   * - Cancel: `withdraw` takes it back.
   */
  ask(request: ApprovalRequest): Promise<Approval>

  /**
   * One approval, or null.
   *
   * - Repeat: only reads.
   * - Restart: the same answer.
   * - Cancel: does not concern it.
   */
  get(areaId: string, approvalId: string): Promise<Approval | null>

  /**
   * A person decides. Whether they may is looked up now, not when they were asked. A no needs a reason, and can say what the person wants
   * instead (`wanted`). A yes never changes the request.
   *
   * `goesAt`: a yes for a later time. The approval stays `open` until then, and until then those who may decide can say no after all, and whoever has
   * said yes can name another time. Null: at once. Left out by somebody who has said yes before, their time stays.
   *
   * `mayTakeBack`: what they say counts after the time that the area gives for it, and until then `takeBack` makes it as if they had not said it (`countsAt`). Without it, at once.
   *
   * `sameAgain`: they have said this already, and do not want to wait until it counts. It is no new answer: when what they said does not stand any more, nothing is decided (`not_said`).
   *
   * - Repeat: the same person with the same answer changes nothing, and without `mayTakeBack` it counts now. When it is decided, over or withdrawn already, `late`.
   * - Restart: a decision that was answered is there, and the signal reaches the run also when the process stopped in between.
   * - Cancel: an approval of a canceled run is `late`.
   */
  decide(input: { areaId: string; approvalId: string; person: string; answer: 'yes' | 'no'; reason: string | null; wanted?: JsonObject | null; goesAt?: Time | null; mayTakeBack?: boolean; sameAgain?: boolean }): Promise<
    { kind: 'taken'; approval: Approval } | { kind: 'late'; approval: Approval } | { kind: 'refused'; problem: Problem }
  >

  /**
   * A person takes back what they said, as long as nothing has come of it. Then the approval is open again, or the run asks anew (`asksAgain`). `late`: it is too late.
   *
   * - Repeat: changes nothing.
   * - Restart: what was taken back before the action was claimed is never done.
   * - Cancel: an approval of a canceled run is `late`.
   */
  takeBack?(input: { areaId: string; approvalId: string; person: string }): Promise<{ kind: 'taken'; approval: Approval } | { kind: 'late'; approval: Approval } | { kind: 'refused'; problem: Problem }>

  /**
   * Uses a given approval for its one action. Of two calls at the same moment, one gets `ok`.
   *
   * - Repeat: the same `requestKey` of the same run that used it gets `ok` again, because it is the same action after a restart. Any other
   *   call is refused.
   * - Restart: a use that was answered is there.
   * - Cancel: does not concern it.
   */
  use(input: { areaId: string; approvalId: string; runId: string; requestKey: string; digest: string }): Promise<
    { kind: 'ok'; people: string[] } | { kind: 'open' } | /** It was taken back, or its time went by: ask anew. */ { kind: 'again'; message: string } | { kind: 'refused'; problem: Problem }
  >

  /**
   * Takes back everything that waits for this run: approvals and questions disappear from the inbox.
   *
   * - Repeat: changes nothing.
   * - Restart: holds.
   * - Cancel: it is what a cancel of a run calls.
   */
  withdraw(areaId: string, runId: string, reason: string): Promise<void>
}

/** What a schema has no words for: `formDetails` of `@nexgile/agent-spec/schema` makes it from the form of a step. */
export interface QuestionFieldDetails {
  /** What the person reads for each choice, by its value. */
  options?: Record<string, string>
  /** The first and the last possible day. */
  min?: string
  max?: string
  /** Which kinds of files are taken, such as "application/pdf" or "image/*", and how large one may be. */
  types?: string[]
  maxBytes?: number
  /** How much is read on the pages of a file that are pictures. */
  reading?: 'text' | 'everything' | 'itself'
}

export interface QuestionRequest {
  scope: RunScope
  requestKey: string
  title: string
  /** What the person needs to know to answer. */
  text: string
  /** The form as a JSON Schema: choice, number, date, text or a file. The answer has to fit it. */
  form: JsonObject
  /** What the schema cannot say about a field, by its name. */
  details?: Record<string, QuestionFieldDetails>
  /**
   * A digest of what is asked, when other runs can have the very same question: the first answer counts for each one of the area that is open
   * then. Who asks says it only when the form, the words and the people are the same too.
   */
  same?: string
  /**
   * The connection whose system asks this. Its words stand in the text and at the fields, and nobody here wrote them. Whoever is asked can also
   * say that they do not answer: then the answer is null.
   */
  system?: string
  /** No step has begun, and none does before the answer: so the run waits for a person, and does not count as one that works. */
  beforeFirstStep?: true
  people: AskedPeople
  mail?: AskedMail
  outside?: AskedOutside
}

export interface Question {
  questionId: string
  request: QuestionRequest
  state: 'open' | 'answered' | 'over' | 'withdrawn'
  /** The answer, when there is one. Null in the state `answered`: the person does not answer the system that asks (`QuestionRequest.system`). */
  answer: Json
  /** As in `ApprovalDecision`. */
  answeredBy: string | null
  /** With a rule of how many people outside have to say yes, and once it is answered: whether enough have, and what each of them has said. */
  outside?: { reached: boolean; answers: SaidOutside[] }
  /**
   * The answer was looked at before it was kept (SHP-3): it holds signs in place of what the area hides, and what was found is in the record.
   * Missing: whoever uses the answer has to look at it. A sign in it would then be one that the person wrote, and no value stands behind it.
   */
  isLookedAt?: true
}

/** Asks a person for something that nobody else knows (GTW-4). The run gets the signal `questionSignal(questionId)` with the question. */
export interface Questions extends RunsTime {
  /**
   * Asks.
   *
   * - Repeat: the same run and `requestKey` give the same question, however it stands.
   * - Restart: a question that was answered is there.
   * - Cancel: `Approvals.withdraw` takes it back too.
   */
  ask(request: QuestionRequest): Promise<Question>

  /**
   * A person answers. An answer that does not fit the form is refused, and the question stays open.
   *
   * - Repeat: the first answer counts. The next one is `late`.
   * - Restart: an answer that was taken is there, and the signal reaches the run.
   * - Cancel: a question of a canceled run is `late`.
   */
  answer(input: { areaId: string; questionId: string; person: string; answer: Json }): Promise<
    { kind: 'taken'; question: Question } | { kind: 'late'; question: Question } | { kind: 'refused'; problem: Problem }
  >
}
