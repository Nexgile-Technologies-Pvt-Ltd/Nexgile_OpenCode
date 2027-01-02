/**
 * EAS-6: the words of the table in which an expert gives verdicts on rules outside of the platform (docs/specs/rule-checks.md): what the
 * file that goes out says in each language a project's documents can have, and what a cell that comes back means.
 *
 * What comes back is read in every language, whatever language the file went out in: people pass a table on, and a colleague types
 * "richtig" where the list says "Right". A word that could mean two things is no verdict: the person who brings the file back is asked.
 *
 * Pure and browser-safe.
 */
import type { SpecLanguage } from './ears-languages.ts';

/** The answers of a sample (`RULE_GRADES` of the platform client, in the same order). */
export const FILE_VERDICTS = ['right', 'nearly', 'wrong', 'handbook', 'unknown'] as const;
export type FileVerdict = (typeof FILE_VERDICTS)[number];
export const VERDICT_SURENESS = ['sure', 'fairly', 'unsure'] as const;
export type VerdictSureness = (typeof VERDICT_SURENESS)[number];

/** The columns, in the order in which the file has them. `code` is there only when somebody asked for it; `key` is hidden. */
export const VERDICT_COLUMNS = ['number', 'part', 'rule', 'words', 'example', 'handbook', 'code', 'verdict', 'right', 'sure', 'remark', 'name', 'key'] as const;
export type VerdictColumn = (typeof VERDICT_COLUMNS)[number];

export interface VerdictFileWords {
  /** The two sheets. A name of a sheet has at most 31 letters, and none of `[]:*?/\`. */
  howSheet: string;
  sheet: string;
  columns: Readonly<Record<VerdictColumn, string>>;
  /** The list of the column Verdict. None has a comma: Excel takes it for the end of an entry. */
  verdicts: Readonly<Record<FileVerdict, string>>;
  sure: Readonly<Record<VerdictSureness, string>>;
  /** What the first sheet says: which rules, five lines (their numbers stand before them), and who fills it in. */
  title(system: string): string;
  /** Without its ending. */
  fileName(system: string, sample: number): string;
  about(rules: number, day: string): string;
  steps: readonly [string, string, string, string, string];
  yourName: string;
  /** What Excel says of an entry that is not on the list. */
  listTitle: string;
  listText: string;
  /** The end of a text that is longer than a cell can hold. */
  goesOn: string;
  /** Before the passage of a handbook that says something else than the rule. */
  handbookDiffers: string;
  /** Before the number of a page. */
  page: string;
}

const count = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

export const VERDICT_FILE_WORDS: Readonly<Record<SpecLanguage, VerdictFileWords>> = {
  en: {
    howSheet: 'What to do',
    sheet: 'Verdicts',
    columns: {
      number: 'No.',
      part: 'Part',
      rule: 'Rule',
      words: 'In our words',
      example: 'An example',
      handbook: 'The handbook says',
      code: 'In the program',
      verdict: 'Verdict',
      right: 'What is right instead',
      sure: 'How sure',
      remark: 'Remark',
      name: 'Filled in by',
      key: 'Key (please leave)',
    },
    verdicts: { right: 'Right', nearly: 'Partly right', wrong: 'Wrong', handbook: 'The handbook is right', unknown: 'I do not know' },
    sure: { sure: 'Sure', fairly: 'Fairly sure', unsure: 'Not sure' },
    fileName: (system, sample) => `Rules to check, ${system}, sample ${sample}`,
    title: (system) => `Are these rules of “${system}” right?`,
    about: (rules, day) => `${count(rules, 'rule', 'rules')} that we read in the program, drawn by chance on ${day}. You know how it is really done.`,
    steps: [
      'Open the sheet “Verdicts”. Each row is one rule in plain words.',
      'Choose a verdict in the yellow column. If you do not know, say so: that helps too.',
      'If a rule is not quite right, write beside it in one sentence what is right.',
      'You may sort, filter, leave rows empty and add columns of your own. Please do not change the words of a rule.',
      'Save the file and send it back to the person you got it from.',
    ],
    yourName: 'Your name',
    listTitle: 'Please choose from the list',
    listText: 'Press the small arrow beside the cell and choose. Your own words go into the columns on the right.',
    goesOn: '(The text goes on.)',
    handbookDiffers: 'It says something else:',
    page: 'page',
  },
  de: {
    howSheet: 'Was zu tun ist',
    sheet: 'Urteile',
    columns: {
      number: 'Nr.',
      part: 'Teil',
      rule: 'Regel',
      words: 'In unseren Worten',
      example: 'Ein Beispiel',
      handbook: 'Das Handbuch sagt',
      code: 'Im Programm',
      verdict: 'Urteil',
      right: 'Was stattdessen richtig ist',
      sure: 'Wie sicher',
      remark: 'Bemerkung',
      name: 'Ausgefüllt von',
      key: 'Schlüssel (bitte stehen lassen)',
    },
    verdicts: { right: 'Richtig', nearly: 'Teilweise richtig', wrong: 'Falsch', handbook: 'Das Handbuch hat recht', unknown: 'Weiß ich nicht' },
    sure: { sure: 'Sicher', fairly: 'Ziemlich sicher', unsure: 'Nicht sicher' },
    fileName: (system, sample) => `Regeln zum Prüfen, ${system}, Stichprobe ${sample}`,
    title: (system) => `Stimmen diese Regeln von „${system}“?`,
    about: (rules, day) => `${count(rules, 'Regel', 'Regeln')}, die wir im Programm gelesen haben, am ${day} durch Zufall gezogen. Sie wissen, wie es wirklich gemacht wird.`,
    steps: [
      'Öffnen Sie das Blatt „Urteile“. Jede Zeile ist eine Regel in einfachen Worten.',
      'Wählen Sie in der gelben Spalte ein Urteil. Wenn Sie es nicht wissen, sagen Sie das: Auch das hilft.',
      'Stimmt eine Regel nicht ganz, schreiben Sie daneben in einem Satz, was richtig ist.',
      'Sie dürfen sortieren, filtern, Zeilen leer lassen und eigene Spalten anfügen. Bitte ändern Sie die Worte einer Regel nicht.',
      'Speichern Sie die Datei und schicken Sie sie an die Person zurück, von der Sie sie haben.',
    ],
    yourName: 'Ihr Name',
    listTitle: 'Bitte aus der Liste wählen',
    listText: 'Drücken Sie den kleinen Pfeil neben der Zelle und wählen Sie. Eigene Worte gehören in die Spalten rechts davon.',
    goesOn: '(Der Text geht weiter.)',
    handbookDiffers: 'Es sagt etwas anderes:',
    page: 'Seite',
  },
  fr: {
    howSheet: 'Que faire',
    sheet: 'Avis',
    columns: {
      number: 'N°',
      part: 'Partie',
      rule: 'Règle',
      words: 'Avec nos mots',
      example: 'Un exemple',
      handbook: 'Le manuel dit',
      code: 'Dans le programme',
      verdict: 'Avis',
      right: 'Ce qui est juste',
      sure: 'Certitude',
      remark: 'Remarque',
      name: 'Rempli par',
      key: 'Clé (à laisser)',
    },
    verdicts: { right: 'Juste', nearly: 'En partie juste', wrong: 'Faux', handbook: 'Le manuel a raison', unknown: 'Je ne sais pas' },
    sure: { sure: 'Sûr', fairly: 'Assez sûr', unsure: 'Pas sûr' },
    fileName: (system, sample) => `Règles à vérifier, ${system}, échantillon ${sample}`,
    title: (system) => `Ces règles de « ${system} » sont-elles justes ?`,
    about: (rules, day) => `${count(rules, 'règle lue', 'règles lues')} dans le programme et tirées au hasard le ${day}. Vous savez comment on fait vraiment.`,
    steps: [
      'Ouvrez la feuille « Avis ». Chaque ligne est une règle en mots simples.',
      'Choisissez un avis dans la colonne jaune. Si vous ne savez pas, dites-le : cela aide aussi.',
      'Si une règle n’est pas tout à fait juste, écrivez à côté, en une phrase, ce qui est juste.',
      'Vous pouvez trier, filtrer, laisser des lignes vides et ajouter vos colonnes. Merci de ne pas changer les mots d’une règle.',
      'Enregistrez le fichier et renvoyez-le à la personne qui vous l’a donné.',
    ],
    yourName: 'Votre nom',
    listTitle: 'Choisissez dans la liste',
    listText: 'Cliquez sur la petite flèche à côté de la cellule et choisissez. Vos propres mots vont dans les colonnes de droite.',
    goesOn: '(Le texte continue.)',
    handbookDiffers: 'Il dit autre chose :',
    page: 'page',
  },
};
const ALL = Object.values(VERDICT_FILE_WORDS);

/** A cell as it is compared: without case, accents, spaces at its ends and signs around its words. */
export const foldCell = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/['’`´]/g, '')
    .replace(/[^\p{L}\p{N}?✓✔✗✘☑☒]+/gu, ' ')
    .trim();

// ── verdicts ────────────────────────────────────────────────────────────────

/** Whole cells only: "not right" is no "right", and "right, but only since March" is for a person to read. */
const SAYS: Readonly<Record<FileVerdict, readonly string[]>> = {
  right: [
    'ok', 'okay', 'o k', 'yes', 'y', 'true', 'correct', 'thats right', 'that is right', 'this is right', 'is right', 'is correct', 'this is correct', 'all right', 'right yes', 'yes right', 'fine', 'agreed', 'agree', 'confirmed', 'matches', '✓', '✔', '☑',
    'ja', 'j', 'stimmt', 'passt', 'korrekt', 'wahr', 'in ordnung', 'einverstanden', 'ist richtig', 'das ist richtig', 'ist korrekt', 'stimmt so', 'das stimmt', 'bestatigt', 'zutreffend', 'trifft zu',
    'oui', 'vrai', 'exact', 'cest juste', 'cest exact', 'correcte', 'daccord', 'confirme', 'cest vrai',
    'si', 'correcto', 'sim', 'correto', 'certo', 'corretto', 'giusto',
  ],
  nearly: [
    'partly', 'partial', 'partially', 'partially right', 'partially correct', 'partly correct', 'nearly', 'nearly right', 'almost', 'almost right', 'not quite', 'not quite right', 'half right', 'mostly', 'mostly right',
    'teilweise', 'zum teil', 'teils', 'teils richtig', 'zum teil richtig', 'fast', 'fast richtig', 'beinahe', 'nicht ganz', 'nicht ganz richtig', 'halb richtig', 'grosstenteils',
    'en partie', 'partiellement', 'partiellement juste', 'presque', 'presque juste', 'pas tout a fait', 'plus ou moins',
    'parcialmente', 'en parte', 'em parte',
  ],
  wrong: [
    'no', 'n', 'nope', 'false', 'incorrect', 'not right', 'not correct', 'not true', 'thats wrong', 'that is wrong', 'this is wrong', 'is wrong', 'disagree', '✗', '✘', '☒',
    'nein', 'nicht richtig', 'nicht korrekt', 'stimmt nicht', 'das stimmt nicht', 'unrichtig', 'ist falsch', 'das ist falsch', 'trifft nicht zu', 'inkorrekt', 'unwahr',
    'non', 'pas juste', 'pas correct', 'incorrecte', 'cest faux', 'fausse', 'inexact',
    'incorrecto', 'falso', 'nao', 'errado', 'sbagliato',
  ],
  handbook: [
    'handbook', 'handbook is right', 'the handbook', 'the manual is right', 'manual is right', 'as in the handbook', 'as the handbook says', 'see handbook',
    'handbuch', 'handbuch hat recht', 'das handbuch', 'das handbuch stimmt', 'handbuch stimmt', 'wie im handbuch', 'siehe handbuch', 'das handbuch ist richtig',
    'manuel', 'le manuel', 'voir le manuel', 'comme dans le manuel',
  ],
  unknown: [
    '?', '??', '???', 'unknown', 'dont know', 'do not know', 'i dont know', 'dunno', 'no idea', 'not known', 'cant say', 'cannot say', 'cant tell', 'cannot tell',
    'unbekannt', 'weiss nicht', 'ich weiss nicht', 'ich weiss es nicht', 'weiss ich nicht', 'keine ahnung', 'nicht bekannt', 'kann ich nicht sagen', 'kann ich nicht beurteilen',
    'inconnu', 'sais pas', 'aucune idee', 'ne sais pas', 'pas connu',
    'no se', 'no lo se', 'nao sei', 'non lo so',
  ],
};

function meanings<K extends string>(keys: readonly K[], ofFile: (w: VerdictFileWords) => Readonly<Record<K, string>>, more?: Readonly<Record<K, readonly string[]>>): ReadonlyMap<string, K> {
  const out = new Map<string, K>();
  const two = new Set<string>();
  for (const key of keys) {
    for (const said of [...ALL.map((w) => ofFile(w)[key]), ...(more?.[key] ?? [])]) {
      const cell = foldCell(said);
      const there = out.get(cell);
      if (there !== undefined && there !== key) two.add(cell);
      out.set(cell, key);
    }
  }
  for (const cell of two) out.delete(cell);
  return out;
}
const VERDICTS = meanings(FILE_VERDICTS, (w) => w.verdicts, SAYS);

/** What a cell of the column Verdict means; null when it is not certain, or a formula. An empty cell is no verdict and is for the caller. */
export const verdictOfCell = (text: string): FileVerdict | null => (/^\s*=/.test(text) ? null : (VERDICTS.get(foldCell(text)) ?? null));

const SURE: Readonly<Record<VerdictSureness, readonly string[]>> = {
  sure: ['very sure', 'certain', 'yes', 'high', '100', '100 %', 'definitely', 'ganz sicher', 'sehr sicher', 'ja', 'hoch', 'tres sur', 'certaine', 'certain', 'oui', 'sure'],
  fairly: ['fairly', 'quite sure', 'rather sure', 'probably', 'medium', 'mostly', 'pretty sure', 'ziemlich', 'recht sicher', 'eher sicher', 'wahrscheinlich', 'mittel', 'assez', 'plutot sur', 'probablement', 'moyen'],
  unsure: ['unsure', 'no', 'low', 'a guess', 'guess', 'maybe', 'perhaps', 'unsicher', 'nein', 'geraten', 'vielleicht', 'niedrig', 'pas certain', 'non', 'peut etre', 'incertain', 'pas sure'],
};
const SURENESS = meanings(VERDICT_SURENESS, (w) => w.sure, SURE);
/** How sure the expert is; null when the cell is empty or says something else, which is no reason to ask. LibreOffice saves "100%" as "100.00 %". */
export const surenessOfCell = (text: string): VerdictSureness | null => SURENESS.get(foldCell(text.replace(/(\d)[.,]0+(?=\s*(?:%\s*)?$)/, '$1'))) ?? null;

// ── columns ─────────────────────────────────────────────────────────────────

/** Headings that people write over a column again, beside those that the file had. */
const HEADINGS: Partial<Record<VerdictColumn, readonly string[]>> = {
  verdict: ['your verdict', 'answer', 'judgement', 'judgment', 'grade', 'ihr urteil', 'bewertung', 'antwort', 'beurteilung', 'votre avis', 'verdict', 'reponse'],
  right: ['what is right', 'correction', 'right instead', 'was richtig ist', 'korrektur', 'richtig ist', 'correction', 'ce qui est juste a la place'],
  sure: ['sure', 'how sure are you', 'certainty', 'sicherheit', 'wie sicher sind sie', 'sicher', 'sur'],
  remark: ['remarks', 'comment', 'comments', 'note', 'notes', 'bemerkungen', 'kommentar', 'anmerkung', 'notiz', 'remarques', 'commentaire'],
  name: ['by', 'your name', 'expert', 'von', 'ihr name', 'name', 'par', 'votre nom', 'nom'],
  words: ['our words', 'the rule', 'text', 'unsere worte', 'regeltext', 'nos mots'],
  key: ['key', 'schlussel', 'cle'],
};
const OURS: ReadonlyMap<string, VerdictColumn> = new Map(VERDICT_COLUMNS.flatMap((column) => ALL.map((w): [string, VerdictColumn] => [foldCell(w.columns[column]), column])));
const LIKE_OURS: ReadonlyMap<string, VerdictColumn> = new Map(Object.entries(HEADINGS).flatMap(([column, headings]) => headings.map((h): [string, VerdictColumn] => [foldCell(h), column as VerdictColumn])));
/** Which column of the file a heading stands over: one that went out with it, or (`isOurs` false) one that somebody wrote anew. Null for a column of their own. */
export function columnOfHeading(text: string): { column: VerdictColumn; isOurs: boolean } | null {
  const cell = foldCell(text);
  const ours = OURS.get(cell);
  const like = ours ?? LIKE_OURS.get(cell);
  return like === undefined ? null : { column: like, isOurs: ours !== undefined };
}

const NAMES = new Set(ALL.map((w) => foldCell(w.yourName)));
/** Whether a cell of the first sheet asks for the name of who fills it in. */
export const asksForName = (text: string): boolean => NAMES.has(foldCell(text));

/** By which an expert without an account is known again: their name without case and spaces around and between its words. */
export const expertKey = (name: string): string => name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
