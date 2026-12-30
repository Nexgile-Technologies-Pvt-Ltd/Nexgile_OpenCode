/**
 * Every question that the Runtime itself asks, in English and German. The English words are what the Runtime keeps, once for everybody who reads the
 * question: the inbox, an email, a card of a chat program, the record of the run. From them `index.ts` finds which question it is, and says it in the
 * language of its reader. So whoever changes English words here puts the ones of before into `before`: questions with them are still open.
 */
import type { Shapes } from './template.ts'

export interface FieldWords {
  title: string
  /** The words of the choices, by their values. A choice without words here has those of the question. */
  options?: Readonly<Record<string, string>>
}
export interface InWords {
  /** Null: the package has one, and it stays. */
  title: string | null
  /** The words of the Runtime. */
  said: string
  /** What somebody else has written, or a model, with the words around it. `from`: who, for the frame in which it stands. */
  theirs?: { from: string; text: string }
  fields: Readonly<Record<string, FieldWords>>
}
export interface Kind {
  en: InWords
  de: InWords
  /** What can stand in a place, where that is little: so a title of a package is not taken for one of these. */
  shapes?: Shapes
  /** Words of before, as whole texts with the same places. */
  before?: readonly string[]
}

/** Sentences that a question has or not: `{+later}`. */
export const SENTENCES = {
  en: { later: ' When the area is opened, it is done without another question.', help: ' If somebody may be in danger, help comes first.', noModel: ' The model that compares the meaning could not be asked, so sentences may be here that have a source.' },
  de: { later: ' Wird der Bereich geöffnet, geschieht sie ohne weitere Frage.', help: ' Wenn jemand in Gefahr sein kann, geht die Hilfe vor.', noModel: ' Das Modell, das die Bedeutung vergleicht, konnte nicht gefragt werden. Also können hier Sätze stehen, die eine Quelle haben.' },
} as const

/** Of a page on the web, as `hostOf` says it. */
const SITE = /[\w.:[\]-]+/
const NUMBER = /\d{1,9}/
const HANDS = {
  en: { answer: { title: 'Is it done?', options: { done: 'It is done', cannot: 'It cannot be done' } }, words: { title: 'What the agent should know' } },
  de: { answer: { title: 'Ist es erledigt?', options: { done: 'Es ist erledigt', cannot: 'Es geht nicht' } }, words: { title: 'Was der Agent wissen sollte' } },
} as const
const RESTORED = {
  en: { answer: { title: 'What is to happen', options: { do_it: 'It did not happen. Do it now', it_happened: 'It happened. Do not do it again', leave_it: 'Do not do it at all' } }, where: { title: 'Where you looked, and what you saw' } },
  de: { answer: { title: 'Was geschehen soll', options: { do_it: 'Es ist nicht geschehen. Jetzt tun', it_happened: 'Es ist geschehen. Nicht noch einmal tun', leave_it: 'Gar nicht tun' } }, where: { title: 'Wo Sie nachgesehen haben und was dort stand' } },
} as const
const RESTORED_SAID = {
  en: 'The database came back from a backup, and this action may have been done since then: "{action}" for {key}. Look in the business system.{+later}',
  de: 'Die Datenbank kam aus einer Sicherung zurück, und seitdem kann diese Aktion schon geschehen sein: „{action}“ für {key}. Sehen Sie im Geschäftssystem nach.{+later}',
} as const
const RESTORED_BEFORE = ['The database came back from a backup, and this action may have been done since then: "{action}" for {key}.\n{why}\nLook in the business system.{+later}'] as const
const FOUND = { en: { from: 'What the Runtime found when it looked', text: '{why}' }, de: { from: 'Was die Runtime beim Nachsehen fand', text: '{why}' } } as const
const LET_THROUGH = { en: { letThrough: { title: 'May it go to the model?' } }, de: { letThrough: { title: 'Darf es an das Modell gehen?' } } } as const
const CHECKS = { en: { from: 'What the checks of the company say', text: '{reasons}' }, de: { from: 'Was die Prüfungen des Unternehmens sagen', text: '{reasons}' } } as const
const TO_MODEL = {
  en: 'The step "{step}" is about to send texts to a model, and the area wants a person to decide about {what} in them. With a yes, all of this goes to the model until the step ends. With a no, the step ends.',
  de: 'Der Schritt „{step}“ will einem Modell Texte geben. Darin steht etwas, über das in diesem Bereich eine Person entscheidet: {what}. Bei Ja geht alles davon an das Modell, bis der Schritt endet. Bei Nein endet der Schritt.',
} as const

const LET_IN = 'What came in for the workflow "{workflow}" has {what}, and the area wants a person to look at it before anything is done with it. Read it on the page of the run.{+help} With a yes, the workflow begins. With a no, the run ends.' as const

export const OWN = {
  /** Whether a text goes to the model of an agent (SHP-3). */
  model_of_agent: {
    en: { title: 'May the agent "{agent}" give its model {what}?', said: TO_MODEL.en, theirs: CHECKS.en, fields: LET_THROUGH.en },
    de: { title: 'Darf das an das Modell des Agenten „{agent}“ gehen: {what}?', said: TO_MODEL.de, theirs: CHECKS.de, fields: LET_THROUGH.de },
    before: [`${TO_MODEL.en} {reasons}`],
  },
  /** The same for a step that asks a model without an agent. */
  model_of_step: {
    en: { title: 'May the step "{step}" give a model {what}?', said: TO_MODEL.en, theirs: CHECKS.en, fields: LET_THROUGH.en },
    de: { title: 'Darf das im Schritt „{step}“ an ein Modell gehen: {what}?', said: TO_MODEL.de, theirs: CHECKS.de, fields: LET_THROUGH.de },
    before: [`${TO_MODEL.en} {reasons}`],
  },
  /** Whether a case that came in with such a text is worked on (SAF-4). */
  let_in: {
    en: {
      title: 'May this case be worked on? It came in with {what}',
      said: LET_IN,
      theirs: CHECKS.en, fields: { goOn: { title: 'Work on this case' } },
    },
    de: {
      title: 'Darf an diesem Vorgang gearbeitet werden? Darin steht: {what}',
      said: 'Für den Ablauf „{workflow}“ kam etwas an, das in diesem Bereich eine Person ansieht, bevor damit gearbeitet wird: {what}. Lesen Sie es auf der Seite des Laufs.{+help} Bei Ja beginnt der Ablauf. Bei Nein endet der Lauf.',
      theirs: CHECKS.de, fields: { goOn: { title: 'An diesem Vorgang arbeiten' } },
    },
    before: [`${LET_IN} {reasons}`],
  },
  /** Whether an answer goes on although too few of its sentences have a source (SAF-5). */
  sentences: {
    shapes: { without: NUMBER, claims: NUMBER, sentences: /sentences?/, have: /has|have/, percent: NUMBER, least: NUMBER },
    en: {
      title: 'May the answer of "{agent}" go on? {without} of its {claims} {sentences} {have} no source.',
      said: '{percent} % of the sentences have a source. The package wants {least} %, so a person decides before the answer goes on.{+noModel}',
      theirs: { from: 'The answer', text: 'No source says this:\n{lines}\n\nThe whole answer:\n{answer}' },
      fields: { answer: { title: 'What becomes of the answer?', options: { go: 'It goes on as it is', without: 'It goes on without sentences that have no source', stop: 'It does not go on' } }, take_out: { title: 'Which of them are taken out? If you tick none, all of them' } },
    },
    de: {
      title: 'Darf die Antwort von „{agent}“ weitergehen? Sätze ohne Quelle: {without} von {claims}',
      said: '{percent} % der Sätze haben eine Quelle. Das Paket will {least} %, also entscheidet eine Person, bevor die Antwort weitergeht.{+noModel}',
      theirs: { from: 'Die Antwort', text: 'Das sagt keine Quelle:\n{lines}\n\nDie ganze Antwort:\n{answer}' },
      fields: { answer: { title: 'Was wird aus der Antwort?', options: { go: 'Sie geht weiter, wie sie ist', without: 'Sie geht ohne Sätze weiter, die keine Quelle haben', stop: 'Sie geht nicht weiter' } }, take_out: { title: 'Welche davon werden herausgenommen? Wenn Sie keinen ankreuzen, alle' } },
    },
  },
  /** Which of two approved sources is right (KNW-6). */
  sources: {
    en: {
      title: 'Which of two approved sources is right about {fields}?',
      said: 'Both are approved, and they say different things. The work waits for your answer. It is kept, and nobody is asked again as long as both stay the same: so say why without a word about this one case.',
      theirs: { from: 'The two sources', text: '{sources}' },
      fields: { right: { title: 'What holds', options: { none: 'None of the two' } }, note: { title: 'Why' } },
    },
    de: {
      title: 'Welche von zwei freigegebenen Quellen stimmt: {fields}?',
      said: 'Beide sind freigegeben, und sie sagen Verschiedenes. Die Arbeit wartet auf Ihre Antwort. Sie wird behalten, und niemand wird noch einmal gefragt, solange beide gleich bleiben. Schreiben Sie also ohne ein Wort über diesen einen Vorgang, warum.',
      theirs: { from: 'Die beiden Quellen', text: '{sources}' },
      fields: { right: { title: 'Was gilt', options: { none: 'Keine von beiden' } }, note: { title: 'Warum' } },
    },
  },
  /** Whether the work begins with the plan of an agent. The title is the one of the step. */
  plan: {
    shapes: { workers: NUMBER, most: NUMBER, atOnce: NUMBER },
    en: {
      title: null,
      said: 'An agent has planned this work, and nothing has begun yet. Workers in this plan: {workers} of at most {most}, up to {atOnce} at the same time.',
      theirs: { from: 'The plan', text: 'What has to come out: {goal}\n\nWhy it is planned like this: {why}\n\n{jobs}' },
      fields: { answer: { title: 'What happens with this plan?', options: { start: 'Begin with it', change: 'Change it first', stop: 'Do not do this work' } }, words: { title: 'What should be different, or why not' } },
    },
    de: {
      title: null,
      said: 'Ein Agent hat diese Arbeit geplant, und nichts hat begonnen. Teilagenten in diesem Plan: {workers} von höchstens {most}, bis zu {atOnce} zugleich.',
      theirs: { from: 'Der Plan', text: 'Was herauskommen soll: {goal}\n\nWarum es so geplant ist: {why}\n\n{jobs}' },
      fields: { answer: { title: 'Was geschieht mit diesem Plan?', options: { start: 'Damit beginnen', change: 'Erst ändern', stop: 'Diese Arbeit nicht tun' } }, words: { title: 'Was anders sein soll, oder warum nicht' } },
    },
    before: ['An agent has planned this work, and nothing has begun yet. What has to come out: {goal}\n\nWhy it is planned like this: {why}\n\n{jobs}\n\n{workers} of at most {most} workers, up to {atOnce} at the same time.'],
  },
  /** An action that may have been done since the backup, and is not there. */
  restored_not_there: {
    en: { title: '"{action}" waits after the restore', said: RESTORED_SAID.en, theirs: FOUND.en, fields: RESTORED.en },
    de: { title: '„{action}“ wartet nach der Wiederherstellung', said: RESTORED_SAID.de, theirs: FOUND.de, fields: RESTORED.de },
    before: RESTORED_BEFORE,
  },
  /** One of which nobody can tell. */
  restored_unclear: {
    en: { title: 'Was "{action}" done before the restore?', said: RESTORED_SAID.en, theirs: FOUND.en, fields: RESTORED.en },
    de: { title: 'Ist „{action}“ vor der Wiederherstellung geschehen?', said: RESTORED_SAID.de, theirs: FOUND.de, fields: RESTORED.de },
    before: RESTORED_BEFORE,
  },
  /** The account of a person, for work that is done in their name. */
  account: {
    en: {
      title: 'Connect your account of {system}',
      said: 'This work is done for you, and "{system}" is used with your own account and your own rights. Open this page and agree there. Then the work goes on by itself:\n{link}\n\nSay no here if you do not want that. Then this step is not done.',
      fields: { connected: { title: 'My account is connected' } },
    },
    de: {
      title: 'Verbinden Sie Ihr Konto bei {system}',
      said: 'Diese Arbeit geschieht für Sie, und „{system}“ wird mit Ihrem eigenen Konto und Ihren eigenen Rechten benutzt. Öffnen Sie diese Seite, und stimmen Sie dort zu. Dann geht die Arbeit von selbst weiter:\n{link}\n\nSagen Sie hier Nein, wenn Sie das nicht wollen. Dann geschieht dieser Schritt nicht.',
      fields: { connected: { title: 'Mein Konto ist verbunden' } },
    },
    shapes: { link: /\S+/ },
  },
  /** An agent on a computer cannot go on without the hands of a person (SBX-4). */
  sign_in: {
    shapes: { site: SITE },
    en: {
      title: '{step}: a sign-in on {site}',
      said: 'The agent has come to a page of {site} that asks for a sign-in. Open its computer, sign in there with your own hands, and give the computer back. The agent sees neither the name nor the password.',
      fields: HANDS.en,
    },
    de: {
      title: '{step}: eine Anmeldung bei {site}',
      said: 'Der Agent ist auf eine Seite von {site} gekommen, auf der man sich anmelden muss. Öffnen Sie seinen Computer, melden Sie sich dort selbst an, und geben Sie den Computer zurück. Der Agent sieht weder den Namen noch das Passwort.',
      fields: HANDS.de,
    },
  },
  code: {
    shapes: { site: SITE },
    en: {
      title: '{step}: a code for {site}',
      said: 'The site {site} asks for a code that only a person gets. Open the computer of the agent, enter the code there, and give the computer back. The code is written down nowhere.',
      fields: HANDS.en,
    },
    de: {
      title: '{step}: ein Code für {site}',
      said: 'Die Seite {site} fragt nach einem Code, den nur ein Mensch bekommt. Öffnen Sie den Computer des Agenten, geben Sie den Code dort ein, und geben Sie den Computer zurück. Der Code wird nirgends aufgeschrieben.',
      fields: HANDS.de,
    },
  },
  /** What a business system asks before it does the work. The names of the fields are those of the system. */
  system: {
    en: {
      title: 'The system "{system}" asks something back',
      said: '"{tool}" goes on when this is answered. The system "{system}" wrote the words below and the names of the fields, and nobody here has checked them. Never write a password or a key into this form.',
      theirs: { from: 'What the system asks', text: '{message}' }, fields: {},
    },
    de: {
      title: 'Das System „{system}“ fragt etwas zurück',
      said: '„{tool}“ geht weiter, wenn das beantwortet ist. Das System „{system}“ hat die Worte unten und die Namen der Felder geschrieben, und niemand hier hat sie geprüft. Schreiben Sie nie ein Passwort oder einen Schlüssel in dieses Formular.',
      theirs: { from: 'Was das System fragt', text: '{message}' }, fields: {},
    },
  },
} as const satisfies Record<string, Kind>

/** What an approver wants to know before they decide. The title is the one of the approval, and the text is theirs. */
export const ASKED_BACK = { en: { text: { title: 'Answer' } }, de: { text: { title: 'Antwort' } } } as const satisfies Record<string, Readonly<Record<string, FieldWords>>>

/** The title of an approval that the Runtime writes: an agent on a computer is about to press something. The name of the button is the one of the page. */
export const PRESS = { en: '{step}: press "{on}"', de: '{step}: „{on}“ drücken' } as const
/** The same for an agent on a workbench that needs a package. `from`: `npm`, `pypi` or `maven`. */
export const PACKAGE = { en: '{step}: allow the package "{name}" from {from}', de: '{step}: Paket „{name}“ von {from} erlauben' } as const
