/**
 * The title of every question that the Runtime itself asks, and the names of its fields, in English and German: what stands in a list, in the story of a
 * run and in the record. The rest of a question is in `../words.ts`, so a page that has only its title does not bring it along.
 */
import type { Shapes } from './template.ts'

export interface FieldWords {
  title: string
  /** The words of the choices, by their values. A choice without words here has those of the question. */
  options?: Readonly<Record<string, string>>
}
export interface TitleWords {
  /** Null: the package has one, and it stays. */
  title: string | null
  fields: Readonly<Record<string, FieldWords>>
}
export interface Titles {
  en: TitleWords
  de: TitleWords
  /** What can stand in a place, where that is little: so a title of a package is not taken for one of these. */
  shapes?: Shapes
}

/** Of a page on the web, as `hostOf` says it. */
const SITE = /[\w.:[\]-]+/
const NUMBER = /\d{1,9}/
/** `?`: nobody could look. */
const HOW_MANY = /\d{1,9}|\?/
const HANDS = {
  en: { answer: { title: 'Is it done?', options: { done: 'It is done', cannot: 'It cannot be done' } }, words: { title: 'What the agent should know' } },
  de: { answer: { title: 'Ist es erledigt?', options: { done: 'Es ist erledigt', cannot: 'Es geht nicht' } }, words: { title: 'Was der Agent wissen sollte' } },
} as const
const RESTORED = {
  en: { answer: { title: 'What is to happen', options: { do_it: 'It did not happen. Do it now', it_happened: 'It happened. Do not do it again', leave_it: 'Do not do it at all' } }, where: { title: 'Where you looked, and what you saw' } },
  de: { answer: { title: 'Was geschehen soll', options: { do_it: 'Es ist nicht geschehen. Jetzt tun', it_happened: 'Es ist geschehen. Nicht noch einmal tun', leave_it: 'Gar nicht tun' } }, where: { title: 'Wo Sie nachgesehen haben und was dort stand' } },
} as const
const LET_THROUGH = { en: { letThrough: { title: 'May it go to the model?' } }, de: { letThrough: { title: 'Darf es an das Modell gehen?' } } } as const

/** For an answer that leaves out something that was asked, as long as its agent can write another one. */
const AGAIN = { en: 'The agent writes it again, with what is missing', de: 'Der Agent schreibt sie noch einmal, mit dem, was fehlt' } as const

export const TITLES = {
  /** Whether a text goes to the model of an agent (SHP-3). */
  model_of_agent: {
    en: { title: 'May the agent "{agent}" give its model {what}?', fields: LET_THROUGH.en },
    de: { title: 'Darf das an das Modell des Agenten „{agent}“ gehen: {what}?', fields: LET_THROUGH.de },
  },
  /** The same for a step that asks a model without an agent. */
  model_of_step: {
    en: { title: 'May the step "{step}" give a model {what}?', fields: LET_THROUGH.en },
    de: { title: 'Darf das im Schritt „{step}“ an ein Modell gehen: {what}?', fields: LET_THROUGH.de },
  },
  /** Whether a case that came in with such a text is worked on (SAF-4). */
  let_in: {
    en: { title: 'May this case be worked on? It came in with {what}', fields: { goOn: { title: 'Work on this case' } } },
    de: { title: 'Darf an diesem Vorgang gearbeitet werden? Darin steht: {what}', fields: { goOn: { title: 'An diesem Vorgang arbeiten' } } },
  },
  /** Whether an answer goes on although too few of its sentences have a source (SAF-5). */
  sentences: {
    shapes: { without: NUMBER, claims: NUMBER, sentences: /sentences?/, have: /has|have/, percent: NUMBER, least: NUMBER },
    en: { title: 'May the answer of "{agent}" go on? {without} of its {claims} {sentences} {have} no source.', fields: { answer: { title: 'What becomes of the answer?', options: { go: 'It goes on as it is', without: 'It goes on without sentences that have no source', again: AGAIN.en, stop: 'It does not go on' } }, take_out: { title: 'Which of them are taken out? If you tick none, all of them' } } },
    de: { title: 'Darf die Antwort von „{agent}“ weitergehen? Sätze ohne Quelle: {without} von {claims}', fields: { answer: { title: 'Was wird aus der Antwort?', options: { go: 'Sie geht weiter, wie sie ist', without: 'Sie geht ohne Sätze weiter, die keine Quelle haben', again: AGAIN.de, stop: 'Sie geht nicht weiter' } }, take_out: { title: 'Welche davon werden herausgenommen? Wenn Sie keinen ankreuzen, alle' } } },
  },
  /** The same for an answer that says that something was done, or that somebody will do it, and nothing shows it. */
  deeds: {
    shapes: { without: NUMBER },
    en: { title: 'May the answer of "{agent}" go on? Sentences about work that nothing shows: {without}', fields: { answer: { title: 'What becomes of the answer?', options: { go: 'It goes on as it is', without: 'It goes on without these sentences', again: AGAIN.en, stop: 'It does not go on' } }, take_out: { title: 'Which of them are taken out? If you tick none, all of them' } } },
    de: { title: 'Darf die Antwort von „{agent}“ weitergehen? Sätze über Arbeit, die nichts zeigt: {without}', fields: { answer: { title: 'Was wird aus der Antwort?', options: { go: 'Sie geht weiter, wie sie ist', without: 'Sie geht ohne diese Sätze weiter', again: AGAIN.de, stop: 'Sie geht nicht weiter' } }, take_out: { title: 'Welche davon werden herausgenommen? Wenn Sie keinen ankreuzen, alle' } } },
  },
  /** The same before an action is done whose text says it, such as a mail. */
  deed_text: {
    shapes: { without: NUMBER },
    en: { title: 'May the agent "{agent}" do this with its text: {action}? Sentences about work that nothing shows: {without}', fields: { answer: { title: 'What becomes of it?', options: { go: 'It is done, with the text as it is', without: 'It is done without these sentences', stop: 'It is not done' } }, take_out: { title: 'Which of them are taken out? If you tick none, all of them' } } },
    de: { title: 'Darf „{agent}“ das mit diesem Text tun: {action}? Sätze über Arbeit, die nichts zeigt: {without}', fields: { answer: { title: 'Was wird daraus?', options: { go: 'Es wird getan, mit dem Text, wie er ist', without: 'Es wird ohne diese Sätze getan', stop: 'Es wird nicht getan' } }, take_out: { title: 'Welche davon werden herausgenommen? Wenn Sie keinen ankreuzen, alle' } } },
  },
  /** Whether an answer goes on that leaves out something that was asked (docs/agents/sources-of-answers.md#what-was-asked). */
  asks: {
    shapes: { open: HOW_MANY },
    en: { title: 'May the answer of "{agent}" go on? Asked for, and not in it: {open}', fields: { answer: { title: 'What becomes of the answer?', options: { go: 'It goes on as it is', again: AGAIN.en, stop: 'It does not go on' } } } },
    de: { title: 'Darf die Antwort von „{agent}“ weitergehen? Gefragt und nicht darin: {open}', fields: { answer: { title: 'Was wird aus der Antwort?', options: { go: 'Sie geht weiter, wie sie ist', again: AGAIN.de, stop: 'Sie geht nicht weiter' } } } },
  },
  /** The same before an action is done whose text answers whoever wrote, such as a mail. */
  asks_text: {
    shapes: { open: HOW_MANY },
    en: { title: 'May the agent "{agent}" do this with its text: {action}? Asked for, and not in it: {open}', fields: { answer: { title: 'What becomes of it?', options: { go: 'It is done, with the text as it is', stop: 'It is not done' } } } },
    de: { title: 'Darf „{agent}“ das mit diesem Text tun: {action}? Gefragt und nicht darin: {open}', fields: { answer: { title: 'Was wird daraus?', options: { go: 'Es wird getan, mit dem Text, wie er ist', stop: 'Es wird nicht getan' } } } },
  },
  /** Which of two approved sources is right (KNW-6). */
  sources: {
    en: { title: 'Which of two approved sources is right about {fields}?', fields: { right: { title: 'What holds', options: { none: 'None of the two' } }, note: { title: 'Why' } } },
    de: { title: 'Welche von zwei freigegebenen Quellen stimmt: {fields}?', fields: { right: { title: 'Was gilt', options: { none: 'Keine von beiden' } }, note: { title: 'Warum' } } },
  },
  /** Whether the work begins with the plan of an agent. The title is the one of the step. */
  plan: {
    shapes: { workers: NUMBER, most: NUMBER, atOnce: NUMBER },
    en: { title: null, fields: { answer: { title: 'What happens with this plan?', options: { start: 'Begin with it', change: 'Change it first', stop: 'Do not do this work' } }, words: { title: 'What should be different, or why not' } } },
    de: { title: null, fields: { answer: { title: 'Was geschieht mit diesem Plan?', options: { start: 'Damit beginnen', change: 'Erst ändern', stop: 'Diese Arbeit nicht tun' } }, words: { title: 'Was anders sein soll, oder warum nicht' } } },
  },
  /** An action that may have been done since the backup, and is not there. */
  restored_not_there: {
    en: { title: '"{action}" waits after the restore', fields: RESTORED.en },
    de: { title: '„{action}“ wartet nach der Wiederherstellung', fields: RESTORED.de },
  },
  /** One of which nobody can tell. */
  restored_unclear: {
    en: { title: 'Was "{action}" done before the restore?', fields: RESTORED.en },
    de: { title: 'Ist „{action}“ vor der Wiederherstellung geschehen?', fields: RESTORED.de },
  },
  /** The account of a person, for work that is done in their name. */
  account: {
    shapes: { link: /\S+/ },
    en: { title: 'Connect your account of {system}', fields: { connected: { title: 'My account is connected' } } },
    de: { title: 'Verbinden Sie Ihr Konto bei {system}', fields: { connected: { title: 'Mein Konto ist verbunden' } } },
  },
  /** An agent on a computer cannot go on without the hands of a person (SBX-4). */
  sign_in: {
    shapes: { site: SITE },
    en: { title: '{step}: a sign-in on {site}', fields: HANDS.en },
    de: { title: '{step}: eine Anmeldung bei {site}', fields: HANDS.de },
  },
  code: {
    shapes: { site: SITE },
    en: { title: '{step}: a code for {site}', fields: HANDS.en },
    de: { title: '{step}: ein Code für {site}', fields: HANDS.de },
  },
  /** A file that opens only with a password, and nobody has one yet (docs/agents/locked-files.md). */
  file_password: {
    en: { title: 'A file needs its password', fields: { answer: { title: 'If nobody has the password', options: { without: 'The work goes on without this file' } } } },
    de: { title: 'Eine Datei braucht ihr Passwort', fields: { answer: { title: 'Wenn niemand das Passwort hat', options: { without: 'Die Arbeit geht ohne diese Datei weiter' } } } },
  },
  /** What a business system asks before it does the work. The names of the fields are those of the system. */
  system: {
    en: { title: 'The system "{system}" asks something back', fields: {} },
    de: { title: 'Das System „{system}“ fragt etwas zurück', fields: {} },
  },
} as const satisfies Record<string, Titles>

/** What an approver wants to know before they decide. The title is the one of the approval, and the text is theirs. */
export const ASKED_BACK = { en: { text: { title: 'Answer' } }, de: { text: { title: 'Antwort' } } } as const satisfies Record<string, Readonly<Record<string, FieldWords>>>

/** The title of an approval that the Runtime writes: an agent on a computer is about to press something. The name of the button is the one of the page. */
export const PRESS = { en: '{step}: press "{on}"', de: '{step}: „{on}“ drücken' } as const
/** The same for an agent on a workbench that needs a package. `from`: `npm`, `pypi` or `maven`. */
export const PACKAGE = { en: '{step}: allow the package "{name}" from {from}', de: '{step}: Paket „{name}“ von {from} erlauben' } as const
