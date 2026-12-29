/**
 * DBR-10: what is known of a program whose source is lost, seen from outside: its screens with their fields, buttons and
 * messages, and the values that somebody tried on them (docs/specs/lost-programs.md). Pure and browser-safe.
 *
 * - {@link wantedThings}: what is still to be looked at: a screen that a button leads to, a limit with one side only, a
 *   field that nobody left empty yet.
 * - {@link fieldLimits}: what the tried values say of a field, and nothing about the values between them.
 * - {@link seenRules} and {@link programMarkdown}: the document. Every rule is made from one thing that was seen, in words
 *   that claim no more: "takes 1000 and refuses 1000.01", not "at most 1000".
 * - {@link claimsOf}, {@link notOnPages}: what an agent named and no page that it opened says.
 * - {@link joinEntries}: a screen that is described a second time.
 * - {@link markedAddress}: whether an address is one of those that a person marked as the real system.
 */
import { EARS_LANGUAGES, type SpecLanguage } from './ears-languages.ts';
import { featureRuleSectionOf, plainRuleText, ruleKey } from './feature-rules.ts';

export const PROGRAM_FIELD_KINDS = ['text', 'number', 'date', 'choice', 'yes_no', 'file', 'other'] as const;
export type ProgramFieldKind = (typeof PROGRAM_FIELD_KINDS)[number];

export const PROGRAM_LIMITS = {
  /** Of a program, a screen, a field and a button. */
  nameChars: 200,
  /** Of a message, of what leads to it, and of an answer. */
  textChars: 500,
  valueChars: 1000,
  fields: 100,
  buttons: 100,
  messages: 100,
  options: 50,
} as const;

export interface ProgramField {
  name: string;
  kind: ProgramFieldKind;
  /** The most characters it takes, as the screen itself limits them; null when nobody saw such a limit. */
  maxLength: number | null;
  /** What can be chosen, of a choice. */
  options: string[];
}

export interface ProgramButton {
  name: string;
  /** The screen that it opened, or what else it did, in a few words; null when nobody pressed it. */
  leadsTo: string | null;
}

export interface ProgramMessage {
  text: string;
  /** What was done before it, in a few words; null when nobody knows. A rule says it behind "Trigger:", so any words fit. */
  when: string | null;
}

export interface ScreenEntry {
  fields: ProgramField[];
  buttons: ProgramButton[];
  messages: ProgramMessage[];
}

/** A value that was put into a field, and what the program did with it. `value` is empty for a field that was left empty. */
export interface ProgramTry {
  field: string;
  value: string;
  taken: boolean;
  /** The program's own words; null when it said nothing. */
  answer: string | null;
}

export interface SeenScreen extends ScreenEntry {
  id: string;
  number: number;
  name: string;
  hasPicture: boolean;
  /** The newest one last. */
  tries: ProgramTry[];
}

/** What two names of the same thing share. */
export const programKey = (name: string): string => ruleKey(name);

export const isEmptyEntry = (e: ScreenEntry): boolean => e.fields.length + e.buttons.length + e.messages.length === 0;

// ── limits ──────────────────────────────────────────────────────────────────

/** Two tries on both sides of a limit; one of them is null while only one side is known. */
export interface LimitSides {
  taken: ProgramTry | null;
  refused: ProgramTry | null;
}

export interface FieldLimits {
  /** The newest try that left the field empty. */
  empty: ProgramTry | null;
  /** Of numbers, or of the length of a text. */
  measure: 'number' | 'length';
  high: LimitSides;
  low: LimitSides;
  /** Refused values that no limit explains. */
  others: ProgramTry[];
}

/** `12`, `-3`, `1000.01` and `1000,01`. Null for `1,000`, which is a thousand to some and one to others. */
function numberOf(value: string): number | null {
  const m = /^\s*([-+]?\d+)(?:([.,])(\d+))?\s*$/.exec(value);
  if (!m || (m[2] && m[3]!.length === 3)) return null;
  const n = Number(m[2] ? `${m[1]}.${m[3]}` : m[1]);
  return Number.isFinite(n) ? n : null;
}

/** The last try of each value: a program can be asked twice, and the newest answer counts. */
function newestTries(tries: readonly ProgramTry[]): ProgramTry[] {
  const by = new Map<string, ProgramTry>();
  for (const t of tries) {
    by.delete(t.value);
    by.set(t.value, t);
  }
  return [...by.values()];
}

/**
 * The refusals of values that the field had taken before: a number that is registered already, a day that is closed. Its size
 * is not why, so it is no limit, and the try that took it still says how far the field goes.
 */
function refusedLater(tries: readonly ProgramTry[], newest: readonly ProgramTry[]): Map<ProgramTry, ProgramTry> {
  return new Map(
    newest.flatMap((t) => {
      const before = t.taken || t.value.trim() === '' ? undefined : tries.findLast((o) => o.taken && o.value === t.value);
      return before ? [[t, before] as const] : [];
    }),
  );
}

/**
 * What the values that were tried in one field say of its limits. A number is compared by its size, also in a field that is a
 * text to the page, as an old program's amounts are: when it took nothing but numbers. A text only with one that goes on where
 * it ends, and only when no longer one is taken: of two different texts nobody can say that the length made the difference.
 */
export function fieldLimits(field: Pick<ProgramField, 'kind'>, tries: readonly ProgramTry[]): FieldLimits {
  const newest = newestTries(tries);
  const later = refusedLater(tries, newest);
  const filled = newest.filter((t) => t.value.trim() !== '').map((t) => later.get(t) ?? t);
  const isNumber = (t: ProgramTry) => numberOf(t.value) !== null;
  const numbersOnly = filled.some((t) => t.taken) && filled.every((t) => !t.taken || isNumber(t)) && filled.some((t) => !t.taken && isNumber(t));
  const measure = field.kind === 'number' || (field.kind === 'text' && numbersOnly) ? 'number' : 'length';
  const sizeOf = (t: ProgramTry): number | null => (measure === 'number' ? numberOf(t.value) : field.kind === 'text' ? Array.from(t.value).length : null);
  const sized = filled.flatMap((t) => {
    const size = sizeOf(t);
    return size === null ? [] : [{ t, size }];
  });
  type Sized = (typeof sized)[number];
  /** Whether `more` differs from `less` by its size alone. */
  const further = (less: Sized, more: Sized): boolean => less.size < more.size && (measure === 'number' || more.t.value.startsWith(less.t.value));
  const taken = sized.filter((s) => s.t.taken).sort((a, b) => a.size - b.size);
  const refused = sized.filter((s) => !s.t.taken).sort((a, b) => a.size - b.size);
  const [least, most] = [taken[0], taken.at(-1)];
  // beyond everything that is taken. A refused one between two that are taken is refused for another reason
  const outside = (s: Sized) => !most || s.size > most.size || s.size < least!.size;
  const above = refused.find((r) => outside(r) && taken.some((t) => further(t, r)));
  const below = refused.findLast((r) => outside(r) && taken.some((t) => further(r, t)));
  const high = above && taken.findLast((t) => further(t, above));
  const low = below && taken.find((t) => further(below, t));
  // a value beyond the nearest refused one says nothing new
  const explained = new Set(sized.filter((s) => s === above || s === below || (above && further(above, s)) || (below && further(s, below))).map((s) => s.t));
  return {
    empty: newest.findLast((t) => t.value.trim() === '') ?? null,
    measure,
    high: { taken: high?.t ?? most?.t ?? null, refused: above?.t ?? null },
    low: { taken: low?.t ?? least?.t ?? null, refused: below?.t ?? null },
    others: newest.filter((t) => t.value.trim() !== '' && !t.taken && !explained.has(t)),
  };
}

const triesOf = (screen: Pick<SeenScreen, 'tries'>, field: string): ProgramTry[] => screen.tries.filter((t) => programKey(t.field) === programKey(field));

// ── what is still to be looked at ───────────────────────────────────────────

/** `screen`: nobody was there yet. `leads`: a button that nobody pressed. `limit`, `empty`: a try that is missing. */
export const WANTED_KINDS = ['start', 'screen', 'leads', 'limit', 'empty', 'picture'] as const;
export type WantedKind = (typeof WANTED_KINDS)[number];

export interface WantedThing {
  /** The same for the same thing, however often the list is made. */
  key: string;
  kind: WantedKind;
  screenId: string | null;
  /** The screen that is missing, or the button or the field it is about. */
  name: string | null;
  /** Of a screen that is missing: the button that leads there. */
  button: string | null;
  /** Of a limit: whether a value that is taken, one that is refused or both are missing. `larger`: a number was refused for being too small, and no large one was tried. */
  missing: 'taken' | 'refused' | 'both' | 'larger' | null;
}

/** A number that shows whether a field has an upper limit: one that takes it has none that matters. */
export const LARGE_NUMBER = 999_999_999;

/** Whether nobody knows yet how large a number the field takes. "At least 1" is found at once, and "at most 5" is on no screen. */
function noLargeNumber(tries: readonly ProgramTry[]): boolean {
  const { high } = fieldLimits({ kind: 'number' }, tries);
  return high.taken !== null && high.refused === null && numberOf(high.taken.value)! < LARGE_NUMBER;
}

const LIMITED: ReadonlySet<ProgramFieldKind> = new Set<ProgramFieldKind>(['number', 'date', 'text']);
const CAN_BE_EMPTY: ReadonlySet<ProgramFieldKind> = new Set<ProgramFieldKind>(['number', 'date', 'text', 'choice']);

/**
 * The buttons that need no further look because they are a menu's: they stand on many screens and open the same one from each.
 * Two screens from which a button opened the same one, and none from which it opened another, are taken for a menu; "Save" opens
 * something else on each screen. While nobody pressed such a button, it is asked for on the first screen only.
 */
function menuButtons(screens: readonly SeenScreen[]): { known: ReadonlySet<string>; unpressed: ReadonlyMap<string, string> } {
  const opens = new Map<string, string[]>();
  const on = new Map<string, string[]>();
  for (const s of screens) {
    for (const b of s.buttons) {
      const name = programKey(b.name);
      on.set(name, [...(on.get(name) ?? []), s.id]);
      if (b.leadsTo !== null) opens.set(name, [...(opens.get(name) ?? []), programKey(b.leadsTo)]);
    }
  }
  const known = new Set([...opens].filter(([, to]) => to.length >= 2 && new Set(to).size === 1).map(([name]) => name));
  const unpressed = new Map([...on].filter(([name, where]) => where.length >= 3 && !opens.has(name)).map(([name, where]) => [name, where[0]!]));
  return { known, unpressed };
}

/** What to look at next, in the order of the screens; the picture of a screen comes last. */
export function wantedThings(screens: readonly SeenScreen[]): WantedThing[] {
  const none = { screenId: null, name: null, button: null, missing: null };
  if (screens.length === 0) return [{ ...none, key: 'start', kind: 'start' }];
  const known = new Set(screens.map((s) => programKey(s.name)));
  const out = new Map<string, WantedThing>();
  const add = (w: WantedThing) => {
    if (!out.has(w.key)) out.set(w.key, w);
  };
  const menu = menuButtons(screens);
  for (const s of screens) {
    for (const b of s.buttons) {
      const name = programKey(b.name);
      if (b.leadsTo === null && (menu.known.has(name) || (menu.unpressed.has(name) && menu.unpressed.get(name) !== s.id))) continue;
      if (b.leadsTo === null) add({ ...none, key: `leads:${s.id}:${programKey(b.name)}`, kind: 'leads', screenId: s.id, name: b.name });
      else if (!known.has(programKey(b.leadsTo))) add({ ...none, key: `screen:${programKey(b.leadsTo)}`, kind: 'screen', screenId: s.id, name: b.leadsTo, button: b.name });
    }
    for (const f of s.fields) {
      const tries = triesOf(s, f.name);
      const at = { ...none, screenId: s.id, name: f.name };
      if (LIMITED.has(f.kind) && !(f.kind === 'text' && f.maxLength !== null)) {
        const filled = tries.filter((t) => t.value.trim() !== '');
        const taken = filled.some((t) => t.taken);
        const refused = filled.some((t) => !t.taken);
        if (!taken || !refused) add({ ...at, key: `limit:${s.id}:${programKey(f.name)}`, kind: 'limit', missing: taken ? 'refused' : refused ? 'taken' : 'both' });
        else if (f.kind === 'number' && noLargeNumber(tries)) add({ ...at, key: `limit:${s.id}:${programKey(f.name)}`, kind: 'limit', missing: 'larger' });
      }
      if (CAN_BE_EMPTY.has(f.kind) && !tries.some((t) => t.value.trim() === '')) add({ ...at, key: `empty:${s.id}:${programKey(f.name)}`, kind: 'empty' });
    }
  }
  for (const s of screens) if (!s.hasPicture) add({ ...none, key: `picture:${s.id}`, kind: 'picture', screenId: s.id, name: s.name });
  return [...out.values()];
}

// ── the document ────────────────────────────────────────────────────────────

interface Words {
  quote: (text: string) => string;
  head: (program: string) => string;
  screens: string;
  kinds: Record<ProgramFieldKind, string>;
  field: (name: string, kind: string, details: string) => string;
  maxLength: (n: number) => string;
  options: (list: string) => string;
  button: (name: string) => string;
  leadsTo: (name: string, to: string) => string;
  message: (text: string, when: string | null) => string;
  cannotBeEmpty: (field: string, answer: string | null) => string;
  canBeEmpty: (field: string) => string;
  sides: (field: string, taken: string, refused: string, answer: string | null) => string;
  refuses: (field: string, value: string, answer: string | null) => string;
  long: (n: number) => string;
}

const WORDS: Record<SpecLanguage, Words> = {
  en: {
    quote: (t) => `“${t}”`,
    head: (p) => `The source of ${p} is lost. What stands here was seen on its screens, from outside, and not read in code: rely on it less. What nobody saw is not said.`,
    screens: 'Behaviour and rules',
    kinds: { text: 'text', number: 'a number', date: 'a date', choice: 'a choice', yes_no: 'yes or no', file: 'a file', other: 'something else' },
    field: (n, k, d) => `The screen has the field ${n}: ${k}${d}.`,
    maxLength: (n) => `, at most ${n} character${n === 1 ? '' : 's'}`,
    options: (l) => ` of ${l}`,
    button: (n) => `The screen has the button ${n}.`,
    leadsTo: (n, to) => `${n} leads to ${to}.`,
    message: (t, w) => (w ? `The program shows ${t}. Trigger: ${w}.` : `The program shows ${t} on this screen.`),
    cannotBeEmpty: (f, a) => `${f} cannot be left empty${a ? `: the program answers ${a}` : ''}.`,
    canBeEmpty: (f) => `${f} can be left empty.`,
    sides: (f, t, r, a) => `${f} takes ${t} and refuses ${r}${a ? ` with ${a}` : ''}.`,
    refuses: (f, v, a) => `${f} refuses ${v}${a ? ` with ${a}` : ''}.`,
    long: (n) => `${n} character${n === 1 ? '' : 's'}`,
  },
  de: {
    quote: (t) => `„${t}“`,
    head: (p) => `Der Quelltext von ${p} ist verloren. Was hier steht, wurde von außen auf den Masken gesehen und nicht im Code gelesen: Es ist weniger sicher. Was niemand gesehen hat, steht nicht da.`,
    screens: EARS_LANGUAGES.de.headings.behaviourRules.text,
    kinds: { text: 'Text', number: 'eine Zahl', date: 'ein Datum', choice: 'eine Auswahl', yes_no: 'ja oder nein', file: 'eine Datei', other: 'etwas anderes' },
    field: (n, k, d) => `Die Maske hat das Feld ${n}: ${k}${d}.`,
    maxLength: (n) => `, höchstens ${n} Zeichen`,
    options: (l) => ` aus ${l}`,
    button: (n) => `Die Maske hat die Schaltfläche ${n}.`,
    leadsTo: (n, to) => `${n} führt zu ${to}.`,
    message: (t, w) => (w ? `Das Programm zeigt ${t}. Auslöser: ${w}.` : `Das Programm zeigt auf dieser Maske ${t}.`),
    cannotBeEmpty: (f, a) => `${f} darf nicht leer bleiben${a ? `: Das Programm antwortet ${a}` : ''}.`,
    canBeEmpty: (f) => `${f} darf leer bleiben.`,
    sides: (f, t, r, a) => `${f} nimmt ${t} an und lehnt ${r} ab${a ? `, mit ${a}` : ''}.`,
    refuses: (f, v, a) => `${f} lehnt ${v} ab${a ? `, mit ${a}` : ''}.`,
    long: (n) => `${n} Zeichen`,
  },
  fr: {
    quote: (t) => `« ${t} »`,
    head: (p) => `Le code source de ${p} est perdu. Ce qui est écrit ici a été vu de l'extérieur, sur ses écrans, et non lu dans le code : c'est moins sûr. Ce que personne n'a vu n'est pas dit.`,
    screens: EARS_LANGUAGES.fr.headings.behaviourRules.text,
    kinds: { text: 'du texte', number: 'un nombre', date: 'une date', choice: 'un choix', yes_no: 'oui ou non', file: 'un fichier', other: 'autre chose' },
    field: (n, k, d) => `L'écran a le champ ${n} : ${k}${d}.`,
    maxLength: (n) => `, au plus ${n} caractère${n === 1 ? '' : 's'}`,
    options: (l) => ` parmi ${l}`,
    button: (n) => `L'écran a le bouton ${n}.`,
    leadsTo: (n, to) => `${n} mène à ${to}.`,
    message: (t, w) => (w ? `Le programme affiche ${t}. Déclencheur : ${w}.` : `Le programme affiche ${t} sur cet écran.`),
    cannotBeEmpty: (f, a) => `${f} ne peut pas rester vide${a ? ` : le programme répond ${a}` : ''}.`,
    canBeEmpty: (f) => `${f} peut rester vide.`,
    sides: (f, t, r, a) => `${f} accepte ${t} et refuse ${r}${a ? ` avec ${a}` : ''}.`,
    refuses: (f, v, a) => `${f} refuse ${v}${a ? ` avec ${a}` : ''}.`,
    long: (n) => `${n} caractère${n === 1 ? '' : 's'}`,
  },
};

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** Words of the program in Markdown: they stay words, whatever they look like. */
const asText = (text: string): string => oneLine(text).replace(/[\\`*_[\]<>~]/g, (c) => `\\${c}`);

/** One rule, made from one thing that was seen. */
export interface SeenRule {
  /** Markdown, on one line. */
  text: string;
  /** What was seen, in the program's own words: the same for the same thing in every language, kept with the rule's source. */
  seen: string;
}

const SHORT = 1_000;
const cut = (text: string): string => (Array.from(text).length > SHORT ? `${Array.from(text).slice(0, SHORT - 1).join('')}…` : text);
const answered = (t: ProgramTry): string => (t.taken ? 'taken' : t.answer ? `refused: "${oneLine(t.answer)}"` : 'refused');

/** The rules that one screen gives, in the order fields with their limits, buttons, messages. */
export function seenRules(screen: SeenScreen, language: SpecLanguage = 'en'): SeenRule[] {
  const w = WORDS[language];
  const q = (text: string) => w.quote(asText(text));
  const said = (t: ProgramTry) => (t.answer ? q(t.answer) : null);
  const out: SeenRule[] = [];
  const told = new Set<string>();
  const say = (text: string, seen: string, ...answers: Array<string | null>) => {
    out.push({ text, seen: cut(seen) });
    for (const a of answers) if (a) told.add(programKey(a));
  };
  for (const f of screen.fields) {
    const details = [
      ...(f.kind === 'choice' && f.options.length > 0 ? [w.options(f.options.map(q).join(', '))] : []),
      ...(f.maxLength !== null ? [w.maxLength(f.maxLength)] : []),
    ].join('');
    const plain = [`Field "${oneLine(f.name)}": ${f.kind}`, ...(f.maxLength !== null ? [`at most ${f.maxLength}`] : []), ...(f.options.length > 0 ? [f.options.map((o) => `"${oneLine(o)}"`).join(' ')] : [])].join(', ');
    say(w.field(q(f.name), w.kinds[f.kind], details), plain);
    const limits = fieldLimits(f, triesOf(screen, f.name));
    const tried = (...tries: ProgramTry[]) => `"${oneLine(f.name)}": ${tries.map((t) => `${t.value.trim() === '' ? 'left empty' : `"${oneLine(t.value)}"`} ${answered(t)}`).join(', ')}`;
    if (limits.empty) say(limits.empty.taken ? w.canBeEmpty(q(f.name)) : w.cannotBeEmpty(q(f.name), said(limits.empty)), tried(limits.empty), limits.empty.answer);
    for (const side of [limits.low, limits.high]) {
      if (!side.taken || !side.refused) continue;
      const as = (t: ProgramTry) => (limits.measure === 'length' ? w.long(Array.from(t.value).length) : asText(t.value));
      say(w.sides(q(f.name), as(side.taken), as(side.refused), said(side.refused)), tried(side.taken, side.refused), side.refused.answer);
    }
    for (const t of limits.others) say(w.refuses(q(f.name), q(t.value), said(t)), tried(t), t.answer);
  }
  for (const b of screen.buttons) {
    say(b.leadsTo === null ? w.button(q(b.name)) : w.leadsTo(q(b.name), q(b.leadsTo)), `Button "${oneLine(b.name)}"${b.leadsTo === null ? '' : ` leads to "${oneLine(b.leadsTo)}"`}`);
  }
  for (const m of screen.messages) {
    // a message that answered a tried value is told with it
    if (told.has(programKey(m.text))) continue;
    const when = m.when === null ? null : asText(m.when).replace(/^(?:when|wenn|quand)\s+/i, '').replace(/(?<![.\s])[.\s]+$/, '');
    say(w.message(q(m.text), when || null), `Message "${oneLine(m.text)}"${m.when ? `, when ${oneLine(m.when)}` : ''}`);
  }
  return out;
}

/** The sentence at the head of the document, as text. */
export const lostSourceText = (program: string, language: SpecLanguage = 'en'): string => WORDS[language].head(WORDS[language].quote(asText(program)));

export const screenHeading = (name: string): string => asText(name);

export interface RuleWithId extends SeenRule {
  id: string;
}

/** The feature document of a program: the head, then each screen with its rules. */
export function programMarkdown(program: string, screens: ReadonlyArray<{ name: string; rules: readonly RuleWithId[] }>, language: SpecLanguage = 'en'): string {
  const parts = [`# ${asText(program)}`, `> ${lostSourceText(program, language)}`, `## ${WORDS[language].screens}`];
  for (const s of screens) {
    if (s.rules.length > 0) parts.push(`### ${screenHeading(s.name)}`, s.rules.map((r) => `- ${r.id}: ${r.text}`).join('\n'));
  }
  return `${parts.join('\n\n')}\n`;
}

/**
 * The document with more rules of one screen, in a list of their own: below the rules that its heading has, or below a new
 * heading at the end of the section. Nothing that is there is changed.
 */
export function withScreenRules(markdown: string, screen: string, rules: readonly RuleWithId[]): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const level = (line: string) => /^\s{0,3}(#{1,6})[ \t]/.exec(line)?.[1]!.length ?? 0;
  const start = lines.findIndex((l) => featureRuleSectionOf(l) === 'behaviour');
  const item = (marker: string) => rules.map((r) => `${marker} ${r.id}: ${r.text}`);
  if (start < 0) return `${markdown.trimEnd()}\n\n## ${WORDS.en.screens}\n\n### ${screenHeading(screen)}\n\n${item('-').join('\n')}\n`;
  const after = (from: number, max: number) => {
    let end = from + 1;
    while (end < lines.length && !(level(lines[end]!) > 0 && level(lines[end]!) <= max)) end++;
    while (end > from + 1 && !lines[end - 1]!.trim()) end--;
    return end;
  };
  const end = after(start, 2);
  const own = lines.findIndex((l, i) => i > start && i < end && level(l) > 2 && programKey(plainRuleText(l.replace(/^\s*#+/, ''))) === programKey(oneLine(screen)));
  if (own < 0) lines.splice(end, 0, '', `### ${screenHeading(screen)}`, '', ...item('-'));
  else {
    const at = after(own, level(lines[own]!));
    // with the same marker the new items would belong to the list above them
    lines.splice(at, 0, '', ...item(/^\s*-[ \t]/.test(lines[at - 1]!) ? '*' : '-'));
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

// ── what an agent says it saw ───────────────────────────────────────────────

const words = (text: string): string => programKey(text).replace(/[“”„«»"'’‘]/g, '').replace(/\s+/g, ' ');

export interface SeenPages {
  /** Whether one of the pages says these words, as words of their own: "Id" is not in "Video". */
  has(text: string): boolean;
}

/** The words of pages, made ready to be asked many times. */
export function seenPages(pages: readonly string[]): SeenPages {
  const all = pages.map(words);
  const inWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  return {
    has(text) {
      // a name may stand there with a colon or a star after it
      const asked = words(text).replace(/(?<![\s:*])[\s:*]+$/, '').trim();
      if (asked === '') return true;
      const [first, last] = [inWord(asked[0]), inWord(asked.at(-1))];
      return all.some((page) => {
        for (let at = page.indexOf(asked); at >= 0; at = page.indexOf(asked, at + 1)) {
          if (!(first && inWord(page[at - 1])) && !(last && inWord(page[at + asked.length]))) return true;
        }
        return false;
      });
    },
  };
}

/** How a limit of a field is named beside the names and messages of a screen (the page marks what is new and what no page said). */
export const limitName = (f: Pick<ProgramField, 'name' | 'maxLength'>): string => `${f.name} ≤ ${f.maxLength}`;
/** How where a button leads to is named there. */
export const leadName = (b: Pick<ProgramButton, 'name' | 'leadsTo'>): string => `${b.name} → ${b.leadsTo}`;
/** What the runner writes into a page's words for such a limit. */
export const limitWords = (maxLength: number): string => `maxlength ${maxLength}`;

/** Everything that an entry claims, each once: names, choices, the limits of fields, where buttons lead to, and messages. */
export function claimsOf(entry: ScreenEntry): string[] {
  const all = [
    ...entry.fields.flatMap((f) => [f.name, ...f.options, ...(f.maxLength === null ? [] : [limitName(f)])]),
    ...entry.buttons.flatMap((b) => [b.name, ...(b.leadsTo === null ? [] : [leadName(b)])]),
    ...entry.messages.map((m) => m.text),
  ];
  return [...new Map(all.map((c) => [programKey(c), c])).values()];
}

/** The claims of `now` that `before` does not have. */
export function addedTo(before: ScreenEntry, now: ScreenEntry): string[] {
  const had = new Set(claimsOf(before).map(programKey));
  return claimsOf(now).filter((c) => !had.has(programKey(c)));
}

/** The same for a person who reads it: also a message whose cause is known by now. */
export function changedIn(before: ScreenEntry, now: ScreenEntry): string[] {
  const open = new Set(before.messages.filter((m) => m.when === null).map((m) => programKey(m.text)));
  return [...addedTo(before, now), ...now.messages.filter((m) => m.when !== null && open.has(programKey(m.text))).map((m) => m.text)];
}

/** Of these claims, those that none of the pages says. A button may also lead to one of `screens`, which the agent named itself. */
export function notOnPages(claims: readonly string[], pages: SeenPages, screens: readonly string[] = []): string[] {
  const known = new Set(screens.map(programKey));
  return claims.filter((c) => {
    if (pages.has(c)) return false;
    const limit = / ≤ (\d+)$/.exec(c);
    if (limit) return !pages.has(limitWords(Number(limit[1])));
    const lead = /^(?:(?! → )[\s\S])* → (.+)$/.exec(c);
    return !lead || !(known.has(programKey(lead[1]!)) || pages.has(lead[1]!));
  });
}

/** The entry without the claims in `missing`. */
export function withoutUnseen(entry: ScreenEntry, missing: readonly string[]): ScreenEntry {
  const gone = new Set(missing.map(programKey));
  const stays = (claim: string) => !gone.has(programKey(claim));
  return {
    fields: entry.fields.filter((f) => stays(f.name)).map((f) => ({ ...f, options: f.options.filter(stays), maxLength: f.maxLength !== null && stays(limitName(f)) ? f.maxLength : null })),
    buttons: entry.buttons.filter((b) => stays(b.name)).map((b) => ({ ...b, leadsTo: b.leadsTo !== null && stays(leadName(b)) ? b.leadsTo : null })),
    messages: entry.messages.filter((m) => stays(m.text)),
  };
}

/** Both entries in one: what is there stays as it is, and only gaps of it are filled. */
export function joinEntries(have: ScreenEntry, more: ScreenEntry): ScreenEntry {
  const join = <T>(a: readonly T[], b: readonly T[], name: (t: T) => string, fill: (old: T, now: T) => T): T[] => {
    const out = new Map(a.map((t) => [programKey(name(t)), t]));
    for (const t of b) {
      const key = programKey(name(t));
      const old = out.get(key);
      out.set(key, old ? fill(old, t) : t);
    }
    return [...out.values()];
  };
  return {
    fields: join(have.fields, more.fields, (f) => f.name, (old, now) => ({
      ...old,
      maxLength: old.maxLength ?? now.maxLength,
      options: old.kind === 'choice' ? join(old.options, now.options, (o) => o, (o) => o).slice(0, PROGRAM_LIMITS.options) : old.options,
    })).slice(0, PROGRAM_LIMITS.fields),
    buttons: join(have.buttons, more.buttons, (b) => b.name, (old, now) => ({ ...old, leadsTo: old.leadsTo ?? now.leadsTo })).slice(0, PROGRAM_LIMITS.buttons),
    messages: join(have.messages, more.messages, (m) => m.text, (old, now) => ({ ...old, when: old.when ?? now.when })).slice(0, PROGRAM_LIMITS.messages),
  };
}

// ── addresses of the real system ────────────────────────────────────────────

/** `https://App.example.com:443/orders/` as `app.example.com/orders`; null for what is no web address. */
export function addressKey(address: string): string | null {
  const text = address.trim();
  // `localhost:8080` is a host with a port, `mailto:a@b.example` is no web address
  if (/^[a-z][a-z\d+.-]*:(?!\d|\/\/)/i.test(text)) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  return `${host}${url.port ? `:${url.port}` : ''}${url.pathname.replace(/(?<!\/)\/+$/, '')}`;
}

/**
 * The marked address that `address` belongs to, or null. A mark is a host with everything below it, and with a path only
 * what is below that path. `*.example.com` is every host of that name. The scheme does not matter; a mark without a port
 * is of every port.
 */
export function markedAddress(address: string, marked: readonly string[]): string | null {
  const key = addressKey(address);
  if (key === null) return null;
  const [place = '', ...path] = key.split('/');
  const host = place.replace(/:\d+$/, '');
  for (const mark of marked) {
    const wild = /^\s*(?:[a-z]+:\/\/)?\*\./i.test(mark);
    const m = addressKey(mark.replace('*.', ''));
    if (m === null) continue;
    const [at = '', ...below] = m.split('/');
    const same = /:\d+$/.test(at) ? place === at : host === at;
    if (!same && !(wild && host.endsWith(`.${at.replace(/:\d+$/, '')}`))) continue;
    if (below.every((part, i) => path[i]?.toLowerCase() === part.toLowerCase())) return mark;
  }
  return null;
}

// ── values that are not kept ────────────────────────────────────────────────

const SECRET_FIELD = /pass ?word|passphrase|passcode|kennwort|passwort|mot de passe|contrase|\bpin\b|secret|geheim|token|\bcvc\b|\bcvv\b/i;

/** What is kept of a value: of a password its length only. */
export const keptValue = (field: string, value: string): string => (SECRET_FIELD.test(field) ? '•'.repeat(Array.from(value).length) : value);
