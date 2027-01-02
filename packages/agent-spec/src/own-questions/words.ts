/**
 * What stands under the title of every question that the Runtime itself asks, in English and German (`titles/words.ts` has the titles and the fields).
 * The English words are what the Runtime keeps, once for everybody who reads the question: the inbox, an email, a card of a chat program, the record of
 * the run. From them `index.ts` finds which question it is, and says it in the language of its reader. So whoever changes English words here or there
 * puts the ones of before into `before`: questions with them are still open.
 */
import { TITLES, type Titles, type TitleWords } from './titles/words.ts'

export { ASKED_BACK, type FieldWords, PACKAGE, PRESS } from './titles/words.ts'

interface SaidWords {
  /** The words of the Runtime. */
  said: string
  /** What somebody else has written, or a model, with the words around it. `from`: who, for the frame in which it stands. */
  theirs?: { from: string; text: string }
}
interface Said {
  en: SaidWords
  de: SaidWords
  /** Words of before, as whole texts with the same places. */
  before?: readonly string[]
}
export interface Kind extends Titles, Said {
  en: TitleWords & SaidWords
  de: TitleWords & SaidWords
}

/** Sentences that a question has or not: `{+later}`. */
export const SENTENCES = {
  en: { later: ' When the area is opened, it is done without another question.', help: ' If somebody may be in danger, help comes first.', noModel: ' The model that compares the meaning could not be asked, so sentences may be here that have a source.', noLook: ' The model that compares them could not be asked, so sentences may be here that are true.', leftOut: ' Something is missing, so a person decides.', noReading: ' The model that looks for that could not be asked, so a person decides.' },
  de: { later: ' Wird der Bereich geöffnet, geschieht sie ohne weitere Frage.', help: ' Wenn jemand in Gefahr sein kann, geht die Hilfe vor.', noModel: ' Das Modell, das die Bedeutung vergleicht, konnte nicht gefragt werden. Also können hier Sätze stehen, die eine Quelle haben.', noLook: ' Das Modell, das sie vergleicht, konnte nicht gefragt werden. Also können hier Sätze stehen, die stimmen.', leftOut: ' Etwas fehlt, also entscheidet eine Person.', noReading: ' Das Modell, das danach sieht, konnte nicht gefragt werden. Also entscheidet eine Person.' },
} as const

const RESTORED_SAID = {
  en: 'The database came back from a backup, and this action may have been done since then: "{action}" for {key}. Look in the business system.{+later}',
  de: 'Die Datenbank kam aus einer Sicherung zurück, und seitdem kann diese Aktion schon geschehen sein: „{action}“ für {key}. Sehen Sie im Geschäftssystem nach.{+later}',
} as const
const RESTORED_BEFORE = ['The database came back from a backup, and this action may have been done since then: "{action}" for {key}.\n{why}\nLook in the business system.{+later}'] as const
const FOUND = { en: { from: 'What the Runtime found when it looked', text: '{why}' }, de: { from: 'Was die Runtime beim Nachsehen fand', text: '{why}' } } as const
const CHECKS = { en: { from: 'What the checks of the company say', text: '{reasons}' }, de: { from: 'Was die Prüfungen des Unternehmens sagen', text: '{reasons}' } } as const
const TO_MODEL = {
  en: 'The step "{step}" is about to send texts to a model, and the area wants a person to decide about {what} in them. With a yes, all of this goes to the model until the step ends. With a no, the step ends.',
  de: 'Der Schritt „{step}“ will einem Modell Texte geben. Darin steht etwas, über das in diesem Bereich eine Person entscheidet: {what}. Bei Ja geht alles davon an das Modell, bis der Schritt endet. Bei Nein endet der Schritt.',
} as const
const LET_IN = 'What came in for the workflow "{workflow}" has {what}, and the area wants a person to look at it before anything is done with it. Read it on the page of the run.{+help} With a yes, the workflow begins. With a no, the run ends.' as const

const SAID = {
  model_of_agent: {
    en: { said: TO_MODEL.en, theirs: CHECKS.en },
    de: { said: TO_MODEL.de, theirs: CHECKS.de },
    before: [`${TO_MODEL.en} {reasons}`],
  },
  model_of_step: {
    en: { said: TO_MODEL.en, theirs: CHECKS.en },
    de: { said: TO_MODEL.de, theirs: CHECKS.de },
    before: [`${TO_MODEL.en} {reasons}`],
  },
  let_in: {
    en: { said: LET_IN, theirs: CHECKS.en },
    de: {
      said: 'Für den Ablauf „{workflow}“ kam etwas an, das in diesem Bereich eine Person ansieht, bevor damit gearbeitet wird: {what}. Lesen Sie es auf der Seite des Laufs.{+help} Bei Ja beginnt der Ablauf. Bei Nein endet der Lauf.',
      theirs: CHECKS.de,
    },
    before: [`${LET_IN} {reasons}`],
  },
  sentences: {
    en: {
      said: '{percent} % of the sentences have a source. The package wants {least} %, so a person decides before the answer goes on.{+noModel}',
      theirs: { from: 'The answer', text: 'No source says this:\n{lines}\n\nThe whole answer:\n{answer}' },
    },
    de: {
      said: '{percent} % der Sätze haben eine Quelle. Das Paket will {least} %, also entscheidet eine Person, bevor die Antwort weitergeht.{+noModel}',
      theirs: { from: 'Die Antwort', text: 'Das sagt keine Quelle:\n{lines}\n\nDie ganze Antwort:\n{answer}' },
    },
  },
  deeds: {
    en: {
      said: 'The answer says that something was done, or that somebody will do it. Nothing that was done in this case or this conversation shows it, so a person decides before the answer goes on.{+noLook}',
      theirs: { from: 'The answer', text: 'Nothing that was done or read shows this:\n{lines}\n\nThe whole answer:\n{answer}' },
    },
    de: {
      said: 'Die Antwort sagt, dass etwas getan wurde oder dass jemand es tun wird. Nichts, was in diesem Vorgang oder Gespräch getan wurde, zeigt das. Also entscheidet eine Person, bevor die Antwort weitergeht.{+noLook}',
      theirs: { from: 'Die Antwort', text: 'Das zeigt nichts, was getan oder gelesen wurde:\n{lines}\n\nDie ganze Antwort:\n{answer}' },
    },
  },
  deed_text: {
    en: {
      said: 'The text of this action says that something was done, or that somebody will do it. Nothing that was done in this case or this conversation shows it, so a person decides before the text goes out.{+noLook}',
      theirs: { from: 'The text', text: 'Nothing that was done or read shows this:\n{lines}\n\nThe whole text:\n{answer}' },
    },
    de: {
      said: 'Der Text dieser Aktion sagt, dass etwas getan wurde oder dass jemand es tun wird. Nichts, was in diesem Vorgang oder Gespräch getan wurde, zeigt das. Also entscheidet eine Person, bevor der Text hinausgeht.{+noLook}',
      theirs: { from: 'Der Text', text: 'Das zeigt nichts, was getan oder gelesen wurde:\n{lines}\n\nDer ganze Text:\n{answer}' },
    },
  },
  asks: {
    en: {
      said: 'Everything that somebody has asked for has to be in the answer before it goes on.{+leftOut}{+noReading}',
      theirs: { from: 'The answer', text: 'The answer says nothing about this:\n{lines}\n\nThe whole answer:\n{answer}' },
    },
    de: {
      said: 'Alles, worum jemand gebeten hat, muss in der Antwort stehen, bevor sie weitergeht.{+leftOut}{+noReading}',
      theirs: { from: 'Die Antwort', text: 'Dazu sagt die Antwort nichts:\n{lines}\n\nDie ganze Antwort:\n{answer}' },
    },
  },
  asks_text: {
    en: {
      said: 'The text of this action is for whoever asked. Everything that they have asked for has to be in it before it goes out.{+leftOut}{+noReading}',
      theirs: { from: 'The text', text: 'The text says nothing about this:\n{lines}\n\nThe whole text:\n{answer}' },
    },
    de: {
      said: 'Der Text dieser Aktion ist für die Person, die gefragt hat. Alles, worum sie gebeten hat, muss darin stehen, bevor er hinausgeht.{+leftOut}{+noReading}',
      theirs: { from: 'Der Text', text: 'Dazu sagt der Text nichts:\n{lines}\n\nDer ganze Text:\n{answer}' },
    },
  },
  sources: {
    en: {
      said: 'Both are approved, and they say different things. The work waits for your answer. It is kept, and nobody is asked again as long as both stay the same: so say why without a word about this one case.',
      theirs: { from: 'The two sources', text: '{sources}' },
    },
    de: {
      said: 'Beide sind freigegeben, und sie sagen Verschiedenes. Die Arbeit wartet auf Ihre Antwort. Sie wird behalten, und niemand wird noch einmal gefragt, solange beide gleich bleiben. Schreiben Sie also ohne ein Wort über diesen einen Vorgang, warum.',
      theirs: { from: 'Die beiden Quellen', text: '{sources}' },
    },
  },
  plan: {
    en: {
      said: 'An agent has planned this work, and nothing has begun yet. Workers in this plan: {workers} of at most {most}, up to {atOnce} at the same time.',
      theirs: { from: 'The plan', text: 'What has to come out: {goal}\n\nWhy it is planned like this: {why}\n\n{jobs}' },
    },
    de: {
      said: 'Ein Agent hat diese Arbeit geplant, und nichts hat begonnen. Teilagenten in diesem Plan: {workers} von höchstens {most}, bis zu {atOnce} zugleich.',
      theirs: { from: 'Der Plan', text: 'Was herauskommen soll: {goal}\n\nWarum es so geplant ist: {why}\n\n{jobs}' },
    },
    before: ['An agent has planned this work, and nothing has begun yet. What has to come out: {goal}\n\nWhy it is planned like this: {why}\n\n{jobs}\n\n{workers} of at most {most} workers, up to {atOnce} at the same time.'],
  },
  restored_not_there: {
    en: { said: RESTORED_SAID.en, theirs: FOUND.en },
    de: { said: RESTORED_SAID.de, theirs: FOUND.de },
    before: RESTORED_BEFORE,
  },
  restored_unclear: {
    en: { said: RESTORED_SAID.en, theirs: FOUND.en },
    de: { said: RESTORED_SAID.de, theirs: FOUND.de },
    before: RESTORED_BEFORE,
  },
  account: {
    en: {
      said: 'This work is done for you, and "{system}" is used with your own account and your own rights. Open this page and agree there. Then the work goes on by itself:\n{link}\n\nSay no here if you do not want that. Then this step is not done.',
    },
    de: {
      said: 'Diese Arbeit geschieht für Sie, und „{system}“ wird mit Ihrem eigenen Konto und Ihren eigenen Rechten benutzt. Öffnen Sie diese Seite, und stimmen Sie dort zu. Dann geht die Arbeit von selbst weiter:\n{link}\n\nSagen Sie hier Nein, wenn Sie das nicht wollen. Dann geschieht dieser Schritt nicht.',
    },
  },
  sign_in: {
    en: {
      said: 'The agent has come to a page of {site} that asks for a sign-in. Open its computer, sign in there with your own hands, and give the computer back. The agent sees neither the name nor the password.',
    },
    de: {
      said: 'Der Agent ist auf eine Seite von {site} gekommen, auf der man sich anmelden muss. Öffnen Sie seinen Computer, melden Sie sich dort selbst an, und geben Sie den Computer zurück. Der Agent sieht weder den Namen noch das Passwort.',
    },
  },
  code: {
    en: {
      said: 'The site {site} asks for a code that only a person gets. Open the computer of the agent, enter the code there, and give the computer back. The code is written down nowhere.',
    },
    de: {
      said: 'Die Seite {site} fragt nach einem Code, den nur ein Mensch bekommt. Öffnen Sie den Computer des Agenten, geben Sie den Code dort ein, und geben Sie den Computer zurück. Der Code wird nirgends aufgeschrieben.',
    },
  },
  file_password: {
    en: {
      said: 'The work waits for a file that opens only with a password: "{file}". Type the password in on the page of this question in the Console. The file is opened once, the work goes on by itself, and the password is written down nowhere. Never write it into an email or a chat.',
    },
    de: {
      said: 'Die Arbeit wartet auf eine Datei, die sich nur mit einem Passwort öffnet: „{file}“. Geben Sie das Passwort auf der Seite dieser Frage in der Konsole ein. Die Datei wird einmal geöffnet, die Arbeit geht von selbst weiter, und das Passwort wird nirgends aufgeschrieben. Schreiben Sie es nie in eine E-Mail oder einen Chat.',
    },
  },
  system: {
    en: {
      said: '"{tool}" goes on when this is answered. The system "{system}" wrote the words below and the names of the fields, and nobody here has checked them. Never write a password or a key into this form.',
      theirs: { from: 'What the system asks', text: '{message}' },
    },
    de: {
      said: '„{tool}“ geht weiter, wenn das beantwortet ist. Das System „{system}“ hat die Worte unten und die Namen der Felder geschrieben, und niemand hier hat sie geprüft. Schreiben Sie nie ein Passwort oder einen Schlüssel in dieses Formular.',
      theirs: { from: 'Was das System fragt', text: '{message}' },
    },
  },
} as const satisfies Record<keyof typeof TITLES, Said>

type Own = { readonly [K in keyof typeof TITLES]: { readonly [L in 'en' | 'de']: (typeof TITLES)[K][L] & (typeof SAID)[K][L] } }
const whole = (kind: keyof typeof TITLES): Kind => {
  const [titles, said]: [Titles, Said] = [TITLES[kind], SAID[kind]]
  return { ...titles, ...said, en: { ...titles.en, ...said.en }, de: { ...titles.de, ...said.de } }
}
export const OWN = Object.fromEntries((Object.keys(TITLES) as Array<keyof typeof TITLES>).map((kind) => [kind, whole(kind)])) as Own
