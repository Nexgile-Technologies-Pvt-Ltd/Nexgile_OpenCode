/**
 * FDB-3: the message to the people who wrote about a feedback theme, once it is live (docs/specs/feedback.md#when-it-is-live).
 *
 * `liveDraft` is what the page puts into the message for the person who sends it. It is made from the theme's title and the
 * date by a rule, without a model, and a person reads it before it goes out, so it may name the theme. `plainLiveDraft` is
 * what goes out by itself where a project allows that: nobody reads it before, so it names nothing that is the team's own (no
 * title, no name of a release, only a version's number) besides who writes. Neither ever repeats what somebody wrote: the address on a message
 * was typed by its sender, and nobody checked that it is theirs. Pure and browser-safe.
 */
import { withoutContactData } from './contact-data.ts';

export const LIVE_MESSAGE_LIMITS = { subjectChars: 120, wordsChars: 2_000 } as const;

export interface LiveDraft {
  subject: string;
  words: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** `12 January`, with the year when it is not this one: a message may be read weeks later, so it never says "today". */
export function liveDay(at: number, now: number): string {
  const d = new Date(at);
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return d.getUTCFullYear() === new Date(now).getUTCFullYear() ? day : `${day} ${d.getUTCFullYear()}`;
}

/** What a mail program makes a link of: an address of a page or of a mailbox. */
const WEB_ADDRESS = /[a-z][a-z0-9+.-]{1,20}:\/\/|\bwww\.|[\p{L}\p{N}._%+'-]@[\p{L}\p{N}-]|(?<![\p{L}\p{N}@._-])(?:[\p{L}\p{N}][\p{L}\p{N}-]{0,62}\.)+(?:[a-z]{2,24}\/|(?:com|net|org|info|biz|io|co|app|dev|xyz|top|site|shop|store|online|link|click|live|me|cc|ly|tk|ru|cn|test|example)(?![\p{L}\p{N}_-]))/iu;
/** `shop.de`, in small letters only: a sentence that lost its space (`fixed.It is`) is none. */
const COUNTRY_ADDRESS = /(?<![\p{L}\p{N}@._-])(?:[\p{L}\p{N}][\p{L}\p{N}-]{0,62}\.)+(?:au|br|ca|ch|cz|de|dk|es|eu|fi|fr|ie|it|jp|kr|nl|nz|pl|pt|se|uk|us)(?![\p{L}\p{N}_-])/u;

/** Whether the text holds a web address or an email address. A message to people outside with one is easily taken for a fraud, and easily is one. */
export const hasWebAddress = (text: string): boolean => WEB_ADDRESS.test(text) || COUNTRY_ADDRESS.test(text);

/** The number of a version, from the name of a release, when there is nothing else to it: `v4.12`, `Release 4.12` → `4.12`; `Falcon (4.12)` → null. */
export function publicVersion(name: string | null | undefined): string | null {
  return /^\s*(?:(?:version|release|v)\s*)?(\d{1,6}(?:\.\d{1,6}){1,4})\s*$/i.exec(name ?? '')?.[1] ?? null;
}

const CONTROL = /[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]+/gu;
const cut = (text: string, max: number): string => {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
};

/** The theme's title as the message may hold it; null when it names an address or a person's data, or nothing is left. */
function sayable(title: string): string | null {
  const text = title.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().replace(/(?<![.…])[.…]+$/, '');
  return text === '' || hasWebAddress(text) || withoutContactData(text) !== text ? null : cut(text, 200);
}

/** Something that was broken, something that people would like to have, or neither for sure. */
export type LiveKind = 'bug' | 'wish' | null;

export interface LiveMessageAbout {
  /** The theme's title. */
  title: string;
  kind: LiveKind;
  since: number;
  /** The name of the release, or the version somebody named. */
  version: string | null;
  /** Who writes: the name of the organisation, as those outside know it. It stands under the message. */
  from?: string | null | undefined;
  now: number;
}

/** A name for people outside: an address in it is left out like everywhere in the message. */
export const sayableName = (name: string | null | undefined): string | null => {
  const said = name ? sayable(name) : null;
  return said === null ? null : cut(said, 80);
};

const thanks = (is: string, m: Pick<LiveMessageAbout, 'since' | 'version' | 'from' | 'now'>): string => {
  const [version, from] = [publicVersion(m.version), sayableName(m.from)];
  return `${is} since ${liveDay(m.since, m.now)}${version ? `, with version ${version}` : ''}. Thank you for telling us.${from ? `\n\n${from}` : ''}`;
};

/** What the page puts into the message. */
export function liveDraft(m: LiveMessageAbout): LiveDraft {
  const title = sayable(m.title);
  if (title === null) return plainLiveDraft(m);
  // in quotes: a theme is mostly named after what was wrong, and "Fixed: the basket is empty" reads as if it still was
  const draft = (begins: string, words: string): LiveDraft => ({ subject: `${begins}: “${cut(title, LIVE_MESSAGE_LIMITS.subjectChars - begins.length - 4)}”`, words });
  // in the message it is what the team calls it, and without quotes: nobody of those who read it wrote these words (QAL-1)
  const sentence = /[.!?…]$/.test(title) ? title : `${title}.`;
  if (m.kind === 'bug') return draft('Fixed', `You told us about this: ${sentence}\n\n${thanks('It has been fixed', m)}`);
  if (m.kind === 'wish') return draft('It is there', `You asked us for this: ${sentence}\n\n${thanks('It has been there', m)}`);
  // a theme has the name of what people miss or suffer from: "Done: people are signed out" would say the opposite
  return draft('Solved', `You wrote to us about this: ${sentence}\n\n${thanks('It has been solved', m)}`);
}

/** What goes out by itself: nothing in it was read by a person first. */
export function plainLiveDraft(m: Omit<LiveMessageAbout, 'title'>): LiveDraft {
  if (m.kind === 'bug') return { subject: 'What you told us about is fixed', words: `You wrote to us that something did not work. ${thanks('It has been fixed', m)}` };
  if (m.kind === 'wish') return { subject: 'What you asked us for is there', words: `You wrote to us what you would like to have. ${thanks('It has been there', m)}` };
  return { subject: 'What you wrote to us about is done', words: `You wrote to us. ${thanks('What you wrote about has been done', m)}` };
}
