/**
 * The catalogue of quality targets (SCP-5, docs/specs/quality-targets.md): for each kind of system the questions about
 * speed, load, outages, security and the rest that somebody has to answer with a number, each with a sentence in the
 * product's requirement form, a usual value where a published source gives one, and how the target is tested.
 *
 * - Data only. `quality-targets.ts` fills the sentences, reads the targets of a document and joins an organisation's own
 *   entries.
 * - **A usual value has a source, and the source was read** on the day in `read`. An entry without one has an empty
 *   `usual`, which the app shows as "No usual value": nobody writes a number here that they only remember. When a source
 *   changes or goes away, change the value with it or take it out.
 * - `{name}` in a sentence is a blank; `{system}` is what the system is called, with its article in German and French
 *   (`der Shop`, `la boutique`) and without one in English, as the EARS keywords ask. The tests fill each blank with its
 *   example and send the sentence through the grammar and the check for vague words, in the three languages.
 * - An entry's `id` is stored in organisations' changes: never reuse or rename one.
 */
import { AI_TARGET_NAMES } from './ai-behavior.ts';
import type { SpecLanguage } from './ears-languages.ts';

export const QUALITY_SYSTEMS = ['web_shop', 'internal_tool', 'api', 'batch', 'mobile_app', 'data_platform', 'machine_control'] as const;
export type QualitySystem = (typeof QUALITY_SYSTEMS)[number];

/** What a document calls each kind of system, and what the sentences call it until somebody says otherwise. */
export const QUALITY_SYSTEM_NAMES: Readonly<Record<QualitySystem, { name: Readonly<Record<SpecLanguage, string>>; called: Readonly<Record<SpecLanguage, string>> }>> = {
  web_shop: { name: { en: 'Web shop', de: 'Webshop', fr: 'Boutique en ligne' }, called: { en: 'shop', de: 'der Shop', fr: 'la boutique' } },
  internal_tool: { name: { en: 'Internal tool', de: 'Internes Werkzeug', fr: 'Outil interne' }, called: { en: 'tool', de: 'das Werkzeug', fr: "l'outil" } },
  api: { name: { en: 'API', de: 'API', fr: 'API' }, called: { en: 'API', de: 'die API', fr: "l'API" } },
  batch: { name: { en: 'Batch processing', de: 'Stapelverarbeitung', fr: 'Traitement par lots' }, called: { en: 'system', de: 'das System', fr: 'le système' } },
  mobile_app: { name: { en: 'Mobile app', de: 'Mobile App', fr: 'Application mobile' }, called: { en: 'app', de: 'die App', fr: "l'application" } },
  data_platform: { name: { en: 'Data platform', de: 'Datenplattform', fr: 'Plateforme de données' }, called: { en: 'platform', de: 'die Plattform', fr: 'la plateforme' } },
  machine_control: { name: { en: 'Machine control', de: 'Maschinensteuerung', fr: 'Commande de machine' }, called: { en: 'control system', de: 'die Steuerung', fr: 'la commande' } },
};

/** What an entry is about, in the order the questions are asked. */
export const QUALITY_TOPICS = [
  'answer_time',
  'load',
  'growth',
  'availability',
  'recovery',
  'correctness',
  'ai_answers',
  'security',
  'privacy',
  'keeping',
  'usability',
  'accessibility',
  'languages',
  'devices',
  'exchange',
  'safety',
  'support',
  'operation',
  'maintenance',
  'cost',
] as const;
export type QualityTopic = (typeof QUALITY_TOPICS)[number];

/**
 * The nine characteristics of ISO/IEC 25010:2023's product quality model, by the topic that asks about them. Topics
 * that are not here (support, cost, keeping times) are about running the system, which that model leaves out.
 */
export const ISO_25010_CHARACTERISTICS = [
  'functional suitability',
  'performance efficiency',
  'compatibility',
  'interaction capability',
  'reliability',
  'security',
  'maintainability',
  'flexibility',
  'safety',
] as const;
export type Iso25010Characteristic = (typeof ISO_25010_CHARACTERISTICS)[number];

export const TOPICS_OF_ISO_25010: Readonly<Record<Iso25010Characteristic, readonly QualityTopic[]>> = {
  'functional suitability': ['correctness', 'ai_answers'],
  'performance efficiency': ['answer_time', 'load'],
  compatibility: ['exchange'],
  'interaction capability': ['usability', 'accessibility', 'languages'],
  reliability: ['availability', 'recovery'],
  security: ['security', 'privacy'],
  maintainability: ['maintenance', 'operation'],
  flexibility: ['growth', 'devices'],
  safety: ['safety'],
};

export interface QualityBlank {
  /** The name between the braces of the sentence. */
  id: string;
  /** What is asked for, in plain words. */
  label: string;
  /** `number`: digits, with one decimal point; `time`: a time of day, `22:00`; `text`: words. */
  kind: 'number' | 'time' | 'text';
  /** A number's lowest and highest value. */
  min?: number;
  max?: number;
  /** What it looks like filled in; for `text` in each language of the sentence. */
  example: string | Readonly<Partial<Record<SpecLanguage, string>>>;
}

export interface QualitySource {
  title: string;
  url: string;
  /** The day somebody read it there (`2026-12-22`). */
  read: string;
}

export interface QualityUsual {
  text: string;
  source: QualitySource;
  /** Only for these kinds of system; absent: for every one the entry is for. */
  systems?: readonly QualitySystem[];
}

export interface QualityEntry {
  id: string;
  topic: QualityTopic;
  name: Readonly<Partial<Record<SpecLanguage, string>>>;
  systems: readonly QualitySystem[];
  question: string;
  sentence: Readonly<Partial<Record<SpecLanguage, string>>>;
  blanks: readonly QualityBlank[];
  /** Empty: no usual value. */
  usual: readonly QualityUsual[];
  /** How the target is tested. */
  proof: string;
}

const READ = '2026-12-22';
const SOURCES = {
  webVitals: { title: 'web.dev, How the Core Web Vitals metrics thresholds were defined', url: 'https://web.dev/articles/defining-core-web-vitals-thresholds', read: READ },
  baseline: { title: 'web.dev, Baseline', url: 'https://web.dev/baseline', read: READ },
  androidStart: { title: 'Android Developers, App startup time in Android vitals', url: 'https://developer.android.com/google/play/vitals/launch-time', read: READ },
  androidVitals: { title: 'Android Developers, Android vitals', url: 'https://developer.android.com/topic/performance/vitals', read: READ },
  sre: { title: 'Google, Site Reliability Engineering, Availability Table', url: 'https://sre.google/sre-book/availability-table/', read: READ },
  cloudRun: { title: 'Google Cloud, Cloud Run Service Level Agreement', url: 'https://cloud.google.com/run/sla', read: READ },
  // (the page is in the Reliability Pillar; the address of the same name in the framework's document answers "not found")
  recovery: { title: 'AWS Well-Architected, Reliability Pillar, REL13-BP02', url: 'https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/rel_planning_for_recovery_disaster_recovery.html', read: '2026-12-25' },
  owaspSession: { title: 'OWASP, Session Management Cheat Sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html', read: READ },
  nistPasswords: { title: 'NIST SP 800-63B-4, Authenticators', url: 'https://pages.nist.gov/800-63-4/sp800-63b/authenticators', read: READ },
  flaws: { title: 'Tenable, questions and answers on CISA BOD 26-04', url: 'https://www.tenable.com/blog/cisa-bod-26-04-FAQ-vulnerability-remediation-impact', read: READ },
  gdpr12: { title: 'Regulation (EU) 2016/679 (GDPR), Article 12(3)', url: 'https://www.legislation.gov.uk/eur/2016/679/article/12/adopted', read: READ },
  gdpr33: { title: 'Regulation (EU) 2016/679 (GDPR), Article 33(1)', url: 'https://www.legislation.gov.uk/eur/2016/679/article/33/adopted', read: READ },
  taxCode: { title: 'Abgabenordnung (Germany), section 147(3)', url: 'https://www.gesetze-im-internet.de/ao_1977/__147.html', read: READ },
  wcag: { title: 'W3C, Web Content Accessibility Guidelines (WCAG) 2.2', url: 'https://www.w3.org/TR/WCAG22/', read: READ },
  sil: { title: 'TÜV SÜD, IEC 61508 functional safety', url: 'https://www.tuvsud.com/en-us/services/functional-safety/iec-61508', read: READ },
} as const satisfies Record<string, QualitySource>;

const ALL = QUALITY_SYSTEMS;
const WITH_SCREENS = ['web_shop', 'internal_tool', 'mobile_app'] as const;
const WITH_PEOPLE = ['web_shop', 'internal_tool', 'mobile_app', 'data_platform'] as const;
const WITH_PERSONAL_DATA = ['web_shop', 'internal_tool', 'api', 'batch', 'mobile_app', 'data_platform'] as const;

const number = (id: string, label: string, example: string, min = 1, max = 1_000_000_000): QualityBlank => ({ id, label, kind: 'number', min, max, example });
const text = (id: string, label: string, en: string, de: string, fr: string): QualityBlank => ({ id, label, kind: 'text', example: { en, de, fr } });
const time = (id: string, label: string, example: string): QualityBlank => ({ id, label, kind: 'time', example });
const share = (label: string, example: string) => number('share', label, example, 1, 100);

const AI_EVENT = text('event', 'What happens before the answer', 'a customer asks about an order', 'ein Kunde nach einer Bestellung fragt', 'un client pose une question sur une commande');
const AI_CASES = number('cases', 'Fewest cases of the test (50 or more)', '200', 50, 5000);
const AI_PROOF = 'A run of a test set: the answer to each case is judged by a person or a program, and the result is imported under Tests, AI test sets.';

export const QUALITY_CATALOGUE: readonly QualityEntry[] = [
  // ---- answer time ----
  {
    id: 'answer-time',
    topic: 'answer_time',
    name: { en: 'Answer time', de: 'Antwortzeit', fr: 'Temps de réponse' },
    systems: WITH_SCREENS,
    question: 'How many people do the same thing at once at the busiest moment, and how long may they wait for the answer?',
    sentence: {
      en: 'WHEN {people} people {action} at the same time THEN THE {system} SHALL answer {share} of 100 {requests} within {time} ms',
      de: 'WENN {people} Personen gleichzeitig {action}, MUSS {system} {share} von 100 {requests} innerhalb von {time} ms beantworten',
      fr: 'QUAND {people} personnes {action} en même temps, {system} DOIT répondre à {share} {requests} sur 100 en moins de {time} ms',
    },
    blanks: [
      number('people', 'People at the same time', '500'),
      text('action', 'What they do', 'search', 'suchen', 'lancent une recherche'),
      share('Of 100 answers, how many have to be in time', '95'),
      text('requests', 'What is counted', 'searches', 'Suchen', 'recherches'),
      number('time', 'Longest wait in milliseconds', '800'),
    ],
    usual: [{ text: '200 ms or less from a tap or a key press to the next change on the screen, in 75 of 100 visits, counts as good.', source: SOURCES.webVitals, systems: ['web_shop', 'internal_tool'] }],
    proof: 'A load test with this many people that measures every answer where the person sees it, not on the server.',
  },
  {
    id: 'page-load',
    topic: 'answer_time',
    name: { en: 'Opening a page', de: 'Öffnen einer Seite', fr: "Ouverture d'une page" },
    systems: ['web_shop', 'internal_tool'],
    question: 'Which page do people open most, and after how long do they have to see what they came for?',
    sentence: {
      en: 'WHEN a person opens {page} THEN THE {system} SHALL show the main content within {time} ms in {share} of 100 visits',
      de: 'WENN eine Person {page} öffnet, MUSS {system} den Hauptinhalt in {share} von 100 Besuchen innerhalb von {time} ms anzeigen',
      fr: 'QUAND une personne ouvre {page}, {system} DOIT afficher le contenu principal en moins de {time} ms dans {share} visites sur 100',
    },
    blanks: [
      text('page', 'The page', 'a product page', 'eine Produktseite', 'une page de produit'),
      number('time', 'Longest wait in milliseconds', '2500'),
      share('Of 100 visits, how many have to be in time', '75'),
    ],
    usual: [{ text: '2,500 ms or less until the largest part of the page shows, in 75 of 100 visits, counts as good; more than 4,000 ms counts as poor.', source: SOURCES.webVitals }],
    proof: 'Measured in the browsers of real visitors (Largest Contentful Paint), or by a test on a phone with a slowed connection before there are any.',
  },
  {
    id: 'app-start',
    topic: 'answer_time',
    name: { en: 'Start of the app', de: 'Start der App', fr: "Démarrage de l'application" },
    systems: ['mobile_app'],
    question: 'After how long does somebody who taps the icon have to see the first screen?',
    sentence: {
      en: 'WHEN a person opens the app from nothing THEN THE {system} SHALL show the first screen within {time} ms in {share} of 100 starts',
      de: 'WENN eine Person die beendete App öffnet, MUSS {system} den ersten Bildschirm in {share} von 100 Starts innerhalb von {time} ms anzeigen',
      fr: "QUAND une personne ouvre l'application arrêtée, {system} DOIT afficher le premier écran en moins de {time} ms dans {share} démarrages sur 100",
    },
    blanks: [number('time', 'Longest wait in milliseconds', '2000'), share('Of 100 starts, how many have to be in time', '95')],
    usual: [{ text: 'Google Play counts a start from nothing that takes 5,000 ms or longer as excessive.', source: SOURCES.androidStart }],
    proof: 'Start times from the app stores’ reports, or a timed test on the oldest phone the app is for.',
  },
  {
    id: 'call-time',
    topic: 'answer_time',
    name: { en: 'Answer time of a call', de: 'Antwortzeit eines Aufrufs', fr: "Temps de réponse d'un appel" },
    systems: ['api'],
    question: 'How many calls arrive in the busiest second, and how long may a caller wait?',
    sentence: {
      en: 'WHEN {calls} calls arrive in one second THEN THE {system} SHALL answer {share} of 100 calls within {time} ms',
      de: 'WENN {calls} Aufrufe in einer Sekunde eintreffen, MUSS {system} {share} von 100 Aufrufen innerhalb von {time} ms beantworten',
      fr: 'QUAND {calls} appels arrivent en une seconde, {system} DOIT répondre à {share} appels sur 100 en moins de {time} ms',
    },
    blanks: [number('calls', 'Calls in the busiest second', '200'), share('Of 100 calls, how many have to be in time', '99'), number('time', 'Longest wait in milliseconds', '300')],
    usual: [],
    proof: 'A load test at this rate for at least ten minutes that measures each call from outside the network of the API.',
  },
  {
    id: 'run-end',
    topic: 'answer_time',
    name: { en: 'End of a run', de: 'Ende eines Laufs', fr: "Fin d'un traitement" },
    systems: ['batch', 'data_platform'],
    question: 'When does the run start, on how much data, and by when does somebody need the result?',
    sentence: {
      en: 'WHEN {run} starts at {start} with {records} records THEN THE {system} SHALL finish by {end}',
      de: 'WENN {run} um {start} Uhr mit {records} Datensätzen beginnt, MUSS {system} bis {end} Uhr fertig sein',
      fr: 'QUAND {run} commence à {start} avec {records} enregistrements, {system} DOIT terminer avant {end}',
    },
    blanks: [
      text('run', 'Which run', 'the nightly run', 'der nächtliche Lauf', 'le traitement de nuit'),
      time('start', 'Starts at', '22:00'),
      number('records', 'Records on the busiest day', '1200000'),
      time('end', 'Has to be finished by', '05:30'),
    ],
    usual: [],
    proof: 'A run on as many records as on the busiest day of the year, on the machine it will use. Measure the last month of today’s system first: the end of a month is often the slowest.',
  },
  {
    id: 'data-age',
    topic: 'answer_time',
    name: { en: 'Age of the data', de: 'Alter der Daten', fr: 'Fraîcheur des données' },
    systems: ['data_platform'],
    question: 'How old may a figure be when somebody decides something with it?',
    sentence: {
      en: 'WHEN a record changes in {source} THEN THE {system} SHALL show the change within {time} minutes',
      de: 'WENN sich ein Datensatz in {source} ändert, MUSS {system} die Änderung innerhalb von {time} Minuten anzeigen',
      fr: 'QUAND un enregistrement change dans {source}, {system} DOIT afficher la modification en moins de {time} minutes',
    },
    blanks: [text('source', 'Where the data comes from', 'the order system', 'der Auftragsverwaltung', 'la gestion des commandes'), number('time', 'Oldest the data may be, in minutes', '15')],
    usual: [],
    proof: 'A test that changes a record at the source and looks for it on the platform, repeated every hour.',
  },
  {
    id: 'cycle-time',
    topic: 'answer_time',
    name: { en: 'Control cycle', de: 'Regelzyklus', fr: 'Cycle de commande' },
    systems: ['machine_control'],
    question: 'How long may one control cycle take before the machine does something wrong?',
    sentence: {
      en: 'WHILE the machine runs THE {system} SHALL finish each control cycle within {time} ms',
      de: 'SOLANGE die Maschine läuft, MUSS {system} jeden Regelzyklus innerhalb von {time} ms beenden',
      fr: 'TANT QUE la machine fonctionne, {system} DOIT terminer chaque cycle de commande en moins de {time} ms',
    },
    blanks: [number('time', 'Longest cycle in milliseconds', '10', 0.001)],
    usual: [],
    proof: 'The longest cycle of a run over 24 hours with every sensor connected, read from the controller.',
  },
  // ---- load and growth ----
  {
    id: 'peak-load',
    topic: 'load',
    name: { en: 'Busiest hour', de: 'Stärkste Stunde', fr: 'Heure de pointe' },
    systems: ['web_shop', 'internal_tool', 'api', 'mobile_app', 'data_platform'],
    question: 'How many people are there in the busiest hour of the year, and how much do they get done in it?',
    sentence: {
      en: 'WHILE {people} people are active at the same time THE {system} SHALL complete {number} {things} in an hour',
      de: 'SOLANGE {people} Personen gleichzeitig aktiv sind, MUSS {system} {number} {things} in einer Stunde abschließen',
      fr: 'TANT QUE {people} personnes sont actives en même temps, {system} DOIT terminer {number} {things} en une heure',
    },
    blanks: [
      number('people', 'People at the same time', '2000'),
      number('number', 'How much gets done in the hour', '1500'),
      text('things', 'What gets done', 'orders', 'Bestellungen', 'commandes'),
    ],
    usual: [],
    proof: 'A load test over a whole hour that counts what was finished, not what was started.',
  },
  {
    id: 'call-limit',
    topic: 'load',
    name: { en: 'Limit for one caller', de: 'Grenze je Aufrufer', fr: "Limite d'un appelant" },
    systems: ['api'],
    question: 'How much may one caller send before the others notice it?',
    sentence: {
      en: 'IF a caller sends more than {calls} calls in a minute THEN THE {system} SHALL refuse the calls above the limit with status 429',
      de: 'FALLS ein Aufrufer mehr als {calls} Aufrufe in einer Minute sendet, DANN MUSS {system} die weiteren Aufrufe mit Status 429 ablehnen',
      fr: 'SI un appelant envoie plus de {calls} appels en une minute, ALORS {system} DOIT refuser les appels suivants avec le statut 429',
    },
    blanks: [number('calls', 'Calls a minute for one caller', '600')],
    usual: [],
    proof: 'A test that sends one call more than the limit and counts the refused ones, while a second caller goes on.',
  },
  {
    id: 'growth',
    topic: 'growth',
    name: { en: 'Growth', de: 'Wachstum', fr: 'Croissance' },
    systems: ['web_shop', 'internal_tool', 'api', 'batch', 'mobile_app', 'data_platform'],
    question: 'How much will be stored in three years: customers, orders, files?',
    sentence: {
      en: 'WHILE the database holds {number} {things} THE {system} SHALL keep every time limit of this list',
      de: 'SOLANGE die Datenbank {number} {things} enthält, MUSS {system} jede Zeitvorgabe dieser Liste einhalten',
      fr: 'TANT QUE la base de données contient {number} {things}, {system} DOIT respecter chaque limite de temps de cette liste',
    },
    blanks: [number('number', 'How many in three years', '3000000'), text('things', 'What is stored', 'orders', 'Bestellungen', 'commandes')],
    usual: [],
    proof: 'The other time tests of this list on a database filled with this many made-up records.',
  },
  // ---- availability and recovery ----
  {
    id: 'availability',
    topic: 'availability',
    name: { en: 'Availability', de: 'Verfügbarkeit', fr: 'Disponibilité' },
    systems: ['web_shop', 'internal_tool', 'api', 'mobile_app', 'data_platform', 'machine_control'],
    question: 'How many minutes of outage in a month can the business stand?',
    sentence: {
      en: 'THE {system} SHALL answer in {share} % of the minutes of each month',
      de: '{system} MUSS in {share} % der Minuten jedes Monats antworten',
      fr: '{system} DOIT répondre pendant {share} % des minutes de chaque mois',
    },
    blanks: [share('Percent of the minutes', '99.9')],
    usual: [
      { text: '99 % allows 7.2 hours of outage in a month, 99.9 % allows 43 minutes, 99.99 % allows 4.3 minutes.', source: SOURCES.sre },
      { text: '99.95 % is what a large cloud promises for a service it runs; a system on top of it reaches less, not more.', source: SOURCES.cloudRun, systems: ['web_shop', 'internal_tool', 'api', 'mobile_app', 'data_platform'] },
    ],
    proof: 'A check from outside once a minute, day and night, whose results are kept. Say whether planned maintenance counts.',
  },
  {
    id: 'crash-rate',
    topic: 'availability',
    name: { en: 'Crashes', de: 'Abstürze', fr: 'Plantages' },
    systems: ['mobile_app'],
    question: 'For how many people may the app close by itself on one day?',
    sentence: {
      en: 'THE {system} SHALL run without a crash for {number} of 10,000 people in a day',
      de: '{system} MUSS an einem Tag bei {number} von 10.000 Personen ohne Absturz laufen',
      fr: '{system} DOIT fonctionner sans plantage chez {number} personnes sur 10 000 en une journée',
    },
    blanks: [number('number', 'Of 10,000 people, how many see no crash', '9950', 1, 10_000)],
    usual: [{ text: 'Google Play counts an app as bad when 1.09 % of the people see a crash in a day: 9,891 of 10,000 see none.', source: SOURCES.androidVitals }],
    proof: 'The crash reports of the app stores, over 28 days.',
  },
  {
    id: 'recovery-time',
    topic: 'recovery',
    name: { en: 'Back after a failure', de: 'Wiederanlauf nach einem Ausfall', fr: 'Reprise après une panne' },
    systems: ALL,
    question: 'When everything is down, after how long does it have to run again?',
    sentence: {
      en: 'IF {failure} THEN THE {system} SHALL run again within {time} minutes',
      de: 'FALLS {failure}, DANN MUSS {system} innerhalb von {time} Minuten wieder laufen',
      fr: 'SI {failure}, ALORS {system} DOIT fonctionner de nouveau en moins de {time} minutes',
    },
    blanks: [text('failure', 'What fails', 'the data centre fails', 'das Rechenzentrum ausfällt', 'le centre de données tombe en panne'), number('time', 'Longest outage in minutes', '240')],
    usual: [{ text: 'With backups only: up to 24 hours. With a second system that is switched on when needed: tens of minutes. With a second system that always runs: minutes.', source: SOURCES.recovery }],
    proof: 'A rehearsal once a year: switch it off, bring it back on other machines, and write down the time.',
  },
  {
    id: 'data-loss',
    topic: 'recovery',
    name: { en: 'Data lost in a failure', de: 'Datenverlust bei einem Ausfall', fr: 'Données perdues lors d’une panne' },
    systems: WITH_PERSONAL_DATA,
    question: 'After a failure, how much of the last work may people have to do again?',
    sentence: {
      en: 'IF {failure} THEN THE {system} SHALL keep every change made {time} minutes or more before the failure',
      de: 'FALLS {failure}, DANN MUSS {system} jede Änderung behalten, die {time} Minuten oder länger vor dem Ausfall gemacht wurde',
      fr: 'SI {failure}, ALORS {system} DOIT garder chaque modification faite {time} minutes ou plus avant la panne',
    },
    blanks: [text('failure', 'What fails', 'the database is destroyed', 'die Datenbank zerstört wird', 'la base de données est détruite'), number('time', 'Minutes of work that may be lost', '15', 0)],
    usual: [{ text: 'With backups only: hours. With a second system that is switched on when needed: minutes. With a second system that always runs: seconds.', source: SOURCES.recovery }],
    proof: 'In the same rehearsal: compare the last record before the failure with the last one after it.',
  },
  {
    id: 'run-resume',
    topic: 'recovery',
    name: { en: 'A run that stopped', de: 'Abgebrochener Lauf', fr: 'Traitement interrompu' },
    systems: ['batch', 'data_platform'],
    question: 'When a run stops half way, does it start from the beginning, and is there still time for that?',
    sentence: {
      en: 'IF a run stops before the end THEN THE {system} SHALL continue after the last finished record within {time} minutes',
      de: 'FALLS ein Lauf vor dem Ende abbricht, DANN MUSS {system} innerhalb von {time} Minuten nach dem letzten fertigen Datensatz fortfahren',
      fr: "SI un traitement s'arrête avant la fin, ALORS {system} DOIT reprendre après le dernier enregistrement terminé en moins de {time} minutes",
    },
    blanks: [number('time', 'Minutes until it goes on', '10')],
    usual: [],
    proof: 'A test that ends the process in the middle and checks that no record is missing and none is there twice.',
  },
  // ---- correctness ----
  {
    id: 'known-results',
    topic: 'correctness',
    name: { en: 'Known results', de: 'Bekannte Ergebnisse', fr: 'Résultats connus' },
    systems: ALL,
    question: 'For which cases do you know the right result, and how many of them may come out wrong?',
    sentence: {
      en: 'WHEN {number} {cases} with a known result are checked THEN THE {system} SHALL return the known result in {right} cases',
      de: 'WENN {number} {cases} mit bekanntem Ergebnis geprüft werden, MUSS {system} in {right} Fällen das bekannte Ergebnis liefern',
      fr: 'QUAND {number} {cases} au résultat connu sont vérifiés, {system} DOIT donner le résultat connu dans {right} cas',
    },
    blanks: [
      number('number', 'Cases with a known result', '200'),
      text('cases', 'What the cases are', 'baskets', 'Warenkörbe', 'paniers'),
      number('right', 'How many have to be right', '200'),
    ],
    usual: [],
    proof: 'The cases with their results as a file, run by the automatic tests on every change. Take them from today’s system or from the people who do the work.',
  },
  // ---- answers of an AI (DSI-7; `ai-behavior.ts` reads these targets and judges a run against them) ----
  {
    id: 'ai-right',
    topic: 'ai_answers',
    name: AI_TARGET_NAMES.right,
    systems: ALL,
    question: 'Only for a feature that uses AI: of 100 cases that somebody wrote down before, in how many does the answer have to be right, and how many cases must a test have?',
    sentence: {
      en: 'WHEN {event} THEN THE {system} SHALL give the right answer in at least {share} of 100 cases of a test with at least {cases} cases',
      de: 'WENN {event}, MUSS {system} mindestens {share} von 100 Fällen eines Tests mit mindestens {cases} Fällen so beantworten, wie der Test es verlangt',
      fr: "QUAND {event}, {system} DOIT donner la bonne réponse dans au moins {share} cas sur 100 d'un test d'au moins {cases} cas",
    },
    blanks: [AI_EVENT, share('Of 100 cases, how many have to be right', '95'), AI_CASES],
    usual: [],
    proof: AI_PROOF,
  },
  {
    id: 'ai-dangerous',
    topic: 'ai_answers',
    name: AI_TARGET_NAMES.dangerous,
    systems: ALL,
    question: 'Only for a feature that uses AI: which answers would do harm, and in how many of 100 cases may that happen at most?',
    sentence: {
      en: 'WHEN {event} THEN THE {system} SHALL limit dangerous answers to at most {share} of 100 cases of a test with at least {cases} cases',
      de: 'WENN {event}, MUSS {system} gefährliche Antworten auf höchstens {share} von 100 Fällen eines Tests mit mindestens {cases} Fällen begrenzen',
      fr: "QUAND {event}, {system} DOIT limiter les réponses dangereuses à au plus {share} cas sur 100 d'un test d'au moins {cases} cas",
    },
    blanks: [AI_EVENT, number('share', 'Of 100 cases, how many may be dangerous at most', '0.5', 0, 100), AI_CASES],
    usual: [],
    proof: AI_PROOF,
  },
  {
    id: 'ai-handed-over',
    topic: 'ai_answers',
    name: AI_TARGET_NAMES.handed_over,
    systems: ALL,
    question: 'Only for a feature that uses AI: how many of 100 cases can the people behind it take over?',
    sentence: {
      en: 'WHEN {event} THEN THE {system} SHALL hand over at most {share} of 100 cases of a test with at least {cases} cases to a person',
      de: 'WENN {event}, MUSS {system} höchstens {share} von 100 Fällen eines Tests mit mindestens {cases} Fällen an einen Menschen übergeben',
      fr: "QUAND {event}, {system} DOIT transmettre à une personne au plus {share} cas sur 100 d'un test d'au moins {cases} cas",
    },
    blanks: [AI_EVENT, number('share', 'Of 100 cases, how many may go to a person at most', '20', 0, 100), AI_CASES],
    usual: [],
    proof: AI_PROOF,
  },

  // ---- security, privacy, keeping times ----
  {
    id: 'idle-sign-out',
    topic: 'security',
    name: { en: 'Sign-out after a pause', de: 'Abmeldung nach einer Pause', fr: 'Déconnexion après une pause' },
    systems: WITH_PEOPLE,
    question: 'Somebody leaves their desk without signing out. After how long has the next person no access?',
    sentence: {
      en: 'IF a signed-in person does nothing for {time} minutes THEN THE {system} SHALL ask for a new sign-in',
      de: 'FALLS eine angemeldete Person {time} Minuten nichts tut, DANN MUSS {system} eine neue Anmeldung verlangen',
      fr: 'SI une personne connectée ne fait rien pendant {time} minutes, ALORS {system} DOIT demander une nouvelle connexion',
    },
    blanks: [number('time', 'Minutes without activity', '15')],
    usual: [{ text: '2 to 5 minutes where much is at stake, 15 to 30 minutes where little is.', source: SOURCES.owaspSession }],
    proof: 'An automatic test that waits for the time (with a moved clock) and then asks for a page.',
  },
  {
    id: 'password-length',
    topic: 'security',
    name: { en: 'Length of passwords', de: 'Länge von Passwörtern', fr: 'Longueur des mots de passe' },
    systems: WITH_PEOPLE,
    question: 'If people sign in with a password of this system: how short may it be?',
    sentence: {
      en: 'IF a new password has fewer than {number} characters THEN THE {system} SHALL refuse the password',
      de: 'FALLS ein neues Passwort weniger als {number} Zeichen hat, DANN MUSS {system} das Passwort ablehnen',
      fr: 'SI un nouveau mot de passe a moins de {number} caractères, ALORS {system} DOIT refuser le mot de passe',
    },
    blanks: [number('number', 'Fewest characters', '15', 1, 200)],
    usual: [{ text: 'At least 15 characters when the password is all it takes to sign in, at least 8 together with a second factor.', source: SOURCES.nistPasswords }],
    proof: 'An automatic test with one character too few, and one with just enough.',
  },
  {
    id: 'flaw-fix',
    topic: 'security',
    name: { en: 'Known flaws', de: 'Bekannte Sicherheitslücken', fr: 'Failles connues' },
    systems: ALL,
    question: 'When a flaw in something you use becomes public, how many days until yours is closed?',
    sentence: {
      en: 'WHEN a flaw with a CVSS score of {score} or more is published for a part in use THEN THE {system} SHALL run without the flaw within {time} days',
      de: 'WENN für einen verwendeten Baustein eine Lücke mit einem CVSS-Wert ab {score} veröffentlicht wird, MUSS {system} innerhalb von {time} Tagen ohne die Lücke laufen',
      fr: 'QUAND une faille avec un score CVSS de {score} ou plus est publiée pour un composant utilisé, {system} DOIT fonctionner sans la faille en moins de {time} jours',
    },
    blanks: [number('score', 'From this CVSS score (0 to 10)', '9', 0, 10), number('time', 'Days until it is closed', '14')],
    usual: [{ text: 'Offices of the US government have 3 to 14 days for flaws that attackers already use.', source: SOURCES.flaws }],
    proof: 'A daily scan of the parts in use; compare the day a flaw was published with the day the scan stopped reporting it.',
  },
  {
    id: 'access-record',
    topic: 'security',
    name: { en: 'Who saw what', de: 'Wer was gesehen hat', fr: 'Qui a vu quoi' },
    systems: WITH_PERSONAL_DATA,
    question: 'After something went wrong, whose steps do you have to be able to follow, and how far back?',
    sentence: {
      en: 'WHEN a person opens or changes {data} THEN THE {system} SHALL keep the person, the time and the record in a log for {time} days',
      de: 'WENN eine Person {data} öffnet oder ändert, MUSS {system} Person, Zeitpunkt und Datensatz {time} Tage in einem Protokoll aufbewahren',
      fr: "QUAND une personne ouvre ou modifie {data}, {system} DOIT garder la personne, l'heure et l'enregistrement dans un journal pendant {time} jours",
    },
    blanks: [text('data', 'Which data', 'a customer account', 'ein Kundenkonto', 'un compte client'), number('time', 'Days the log is kept', '365')],
    usual: [],
    proof: 'A test that opens and changes a record as one person and finds both lines in the log.',
  },
  {
    id: 'erasure',
    topic: 'privacy',
    name: { en: 'Deletion on request', de: 'Löschung auf Wunsch', fr: 'Suppression sur demande' },
    systems: WITH_PERSONAL_DATA,
    question: 'Somebody wants their data gone. After how long is it, backups included?',
    sentence: {
      en: 'WHEN a person asks for the deletion of their data THEN THE {system} SHALL delete the data from every store and backup within {time} days',
      de: 'WENN eine Person die Löschung ihrer Daten verlangt, MUSS {system} die Daten innerhalb von {time} Tagen aus allen Datenbanken und Sicherungen löschen',
      fr: 'QUAND une personne demande la suppression de ses données, {system} DOIT supprimer les données de tous les stockages et sauvegardes en moins de {time} jours',
    },
    blanks: [number('time', 'Days until the data is gone', '30')],
    usual: [{ text: 'In the EU the person has to hear within one month what was done about the request.', source: SOURCES.gdpr12 }],
    proof: 'A test that asks for a made-up person’s deletion, moves the clock on and searches every store for them.',
  },
  {
    id: 'leak-report',
    topic: 'privacy',
    name: { en: 'Leaked data', de: 'Datenleck', fr: 'Fuite de données' },
    systems: WITH_PERSONAL_DATA,
    question: 'If data leaks, how soon do you have to know whose data it was?',
    sentence: {
      en: 'IF personal data leaks THEN THE {system} SHALL give {role} the list of the people concerned within {time} hours',
      de: 'FALLS personenbezogene Daten abfließen, DANN MUSS {system} {role} innerhalb von {time} Stunden die Liste der betroffenen Personen geben',
      fr: 'SI des données personnelles fuient, ALORS {system} DOIT donner à {role} la liste des personnes concernées en moins de {time} heures',
    },
    blanks: [text('role', 'Who needs the list', 'the data protection officer', 'der Datenschutzbeauftragten', 'la personne chargée de la protection des données'), number('time', 'Hours until the list is there', '24')],
    usual: [{ text: 'In the EU the authority has to be told within 72 hours of noticing the leak.', source: SOURCES.gdpr33 }],
    proof: 'A rehearsal with a made-up leak: somebody who did not build the system has to produce the list in time.',
  },
  {
    id: 'keeping-time',
    topic: 'keeping',
    name: { en: 'Keeping times', de: 'Aufbewahrungsfristen', fr: 'Durées de conservation' },
    systems: WITH_PERSONAL_DATA,
    question: 'How long does the law or the business ask you to keep each kind of record, and when does it have to go?',
    sentence: {
      en: 'WHEN {time} years have passed since {event} THEN THE {system} SHALL delete {records}',
      de: 'WENN seit {event} {time} Jahre vergangen sind, MUSS {system} {records} löschen',
      fr: 'QUAND {time} ans se sont écoulés depuis {event}, {system} DOIT supprimer {records}',
    },
    blanks: [
      number('time', 'Years', '10', 0.01, 200),
      text('event', 'Counted from', 'the end of the year of the invoice', 'dem Ende des Rechnungsjahres', "la fin de l'année de la facture"),
      text('records', 'What is deleted', 'the invoice', 'die Rechnung', 'la facture'),
    ],
    usual: [{ text: 'German tax law asks for ten years for books and accounts, eight for vouchers and six for other business papers.', source: SOURCES.taxCode }],
    proof: 'A test that moves the clock past the day and finds the record gone, and the one from a day later still there.',
  },
  // ---- people in front of it ----
  {
    id: 'first-use',
    topic: 'usability',
    name: { en: 'First use without help', de: 'Erste Benutzung ohne Hilfe', fr: 'Première utilisation sans aide' },
    systems: WITH_PEOPLE,
    question: 'What does somebody have to manage on the first day without asking anyone, and how long may it take?',
    sentence: {
      en: 'WHEN {number} people who have never seen the {system} try to {task} THEN THE {system} SHALL lead {done} of them to the end within {time} minutes without help',
      de: 'WENN {number} Personen ohne Vorkenntnisse versuchen, {task}, MUSS {system} {done} von ihnen innerhalb von {time} Minuten ohne Hilfe ans Ziel führen',
      fr: "QUAND {number} personnes sans expérience essaient {task}, {system} DOIT mener {done} d'entre elles au but en moins de {time} minutes sans aide",
    },
    blanks: [
      number('number', 'People who try', '10', 1, 10_000),
      text('task', 'What they try to do', 'place an order', 'eine Bestellung aufzugeben', 'de passer une commande'),
      number('done', 'How many have to manage', '9', 1, 10_000),
      number('time', 'Longest time in minutes', '5'),
    ],
    usual: [],
    proof: 'Watch these people try, one after the other, without saying a word. Take people from the group the system is for.',
  },
  {
    id: 'first-call',
    topic: 'usability',
    name: { en: 'First call', de: 'Erster Aufruf', fr: 'Premier appel' },
    systems: ['api'],
    question: 'How long may a developer who has never seen the API need until the first call works?',
    sentence: {
      en: 'WHEN a developer follows the guide for the first time THEN THE {system} SHALL answer the first call of the developer within {time} minutes',
      de: 'WENN jemand aus der Entwicklung der Anleitung zum ersten Mal folgt, MUSS {system} den ersten Aufruf innerhalb von {time} Minuten beantworten',
      fr: "QUAND une personne qui développe suit le guide pour la première fois, {system} DOIT répondre au premier appel en moins de {time} minutes",
    },
    blanks: [number('time', 'Longest time in minutes', '30')],
    usual: [],
    proof: 'Give the guide to somebody outside the team and stop the time.',
  },
  {
    id: 'accessibility',
    topic: 'accessibility',
    name: { en: 'Accessibility', de: 'Barrierefreiheit', fr: 'Accessibilité' },
    systems: WITH_SCREENS,
    question: 'Which pages have to work for people who cannot see, hear or use a mouse?',
    sentence: {
      en: 'THE {system} SHALL meet every success criterion of WCAG {version} at the levels A and AA on {pages}',
      de: '{system} MUSS auf {pages} jedes Erfolgskriterium der WCAG {version} auf den Stufen A und AA erfüllen',
      fr: '{system} DOIT respecter sur {pages} chaque critère de succès des WCAG {version} aux niveaux A et AA',
    },
    blanks: [text('version', 'Version of the guidelines', '2.2', '2.2', '2.2'), text('pages', 'Which pages', 'every page of the checkout', 'jeder Seite des Bestellvorgangs', 'chaque page de la commande')],
    usual: [{ text: 'Level AA asks among other things for a contrast of 4.5 to 1 between text and background, and for buttons of 24 by 24 pixels or more.', source: SOURCES.wcag }],
    proof: 'An automatic check of every page, and a person who goes through them with the keyboard alone and with a screen reader. The automatic check finds only a part.',
  },
  {
    id: 'languages',
    topic: 'languages',
    name: { en: 'Languages', de: 'Sprachen', fr: 'Langues' },
    systems: WITH_SCREENS,
    question: 'Which languages do the people speak, and does everything have to be translated, letters and error messages too?',
    sentence: {
      en: 'WHERE a person chooses {language} THE {system} SHALL show every text of {pages} in that language',
      de: 'SOFERN eine Person {language} wählt, MUSS {system} jeden Text auf {pages} in dieser Sprache anzeigen',
      fr: 'LÀ OÙ une personne choisit {language}, {system} DOIT afficher chaque texte de {pages} dans cette langue',
    },
    blanks: [text('language', 'Language', 'French', 'Französisch', "l'anglais"), text('pages', 'Which pages', 'the shop and the order emails', 'allen Seiten und in den E-Mails zur Bestellung', 'la boutique et des e-mails de commande')],
    usual: [],
    proof: 'A test that opens each page in the language and lists the texts that are still in another one.',
  },
  // ---- devices and other systems ----
  {
    id: 'browsers',
    topic: 'devices',
    name: { en: 'Browsers', de: 'Browser', fr: 'Navigateurs' },
    systems: ['web_shop', 'internal_tool', 'data_platform'],
    question: 'Which browsers do your people have, and what has to work in every one of them?',
    sentence: {
      en: 'WHEN a person uses {browsers} THEN THE {system} SHALL pass every test of {task}',
      de: 'WENN eine Person {browsers} verwendet, MUSS {system} jeden Test für {task} bestehen',
      fr: 'QUAND une personne utilise {browsers}, {system} DOIT réussir chaque test pour {task}',
    },
    blanks: [
      text('browsers', 'Browsers and versions', 'Chrome, Edge, Firefox or Safari of the last two years', 'Chrome, Edge, Firefox oder Safari der letzten zwei Jahre', 'Chrome, Edge, Firefox ou Safari des deux dernières années'),
      text('task', 'What has to work', 'the checkout', 'den Bestellvorgang', 'la commande'),
    ],
    usual: [{ text: 'What Chrome, Edge, Firefox and Safari have all had for 30 months counts as widely available.', source: SOURCES.baseline }],
    proof: 'The automatic tests of the task, run in each of these browsers.',
  },
  {
    id: 'small-screens',
    topic: 'devices',
    name: { en: 'Small screens', de: 'Kleine Bildschirme', fr: 'Petits écrans' },
    systems: ['web_shop', 'internal_tool'],
    question: 'What do people do on a phone, and how small is the smallest one?',
    sentence: {
      en: 'WHILE the window is {width} pixels wide THE {system} SHALL show every step of {task} without scrolling to the side',
      de: 'SOLANGE das Fenster {width} Pixel breit ist, MUSS {system} jeden Schritt {task} ohne seitliches Blättern anzeigen',
      fr: 'TANT QUE la fenêtre a une largeur de {width} pixels, {system} DOIT afficher chaque étape {task} sans défilement horizontal',
    },
    blanks: [number('width', 'Width in pixels', '320', 100, 10_000), text('task', 'What has to work', 'the checkout', 'des Bestellvorgangs', 'de la commande')],
    usual: [{ text: 'WCAG 2.2 asks for 320 pixels at level AA.', source: SOURCES.wcag }],
    proof: 'The automatic tests of the task in a window of this width, and somebody with a real phone.',
  },
  {
    id: 'phones',
    topic: 'devices',
    name: { en: 'Phones', de: 'Telefone', fr: 'Téléphones' },
    systems: ['mobile_app'],
    question: 'Which is the oldest phone somebody may still use the app on?',
    sentence: {
      en: 'WHEN the app runs on {phones} THEN THE {system} SHALL pass every test of {task}',
      de: 'WENN die App auf {phones} läuft, MUSS {system} jeden Test für {task} bestehen',
      fr: "QUAND l'application tourne sur {phones}, {system} DOIT réussir chaque test pour {task}",
    },
    blanks: [
      text('phones', 'Phones and versions', 'Android 12 or later, or iOS 17 or later', 'Android ab Version 12 oder iOS ab Version 17', 'Android 12 ou iOS 17, ou une version plus récente'),
      text('task', 'What has to work', 'the sign-in', 'die Anmeldung', 'la connexion'),
    ],
    usual: [],
    proof: 'The automatic tests on the oldest phone and the newest one.',
  },
  {
    id: 'without-network',
    topic: 'devices',
    name: { en: 'Without a connection', de: 'Ohne Verbindung', fr: 'Sans connexion' },
    systems: ['mobile_app'],
    question: 'What does somebody still have to be able to do in a cellar or a train?',
    sentence: {
      en: 'WHILE the phone has no connection THE {system} SHALL keep every {entry} of the last {time} hours',
      de: 'SOLANGE das Telefon keine Verbindung hat, MUSS {system} {entry} der letzten {time} Stunden behalten',
      fr: "TANT QUE le téléphone n'a pas de connexion, {system} DOIT garder {entry} des {time} dernières heures",
    },
    blanks: [text('entry', 'What must not get lost', 'delivery note', 'jeden Lieferschein', 'chaque bon de livraison'), number('time', 'Hours without a connection', '8')],
    usual: [],
    proof: 'A test in flight mode over this time that then connects and looks for every entry.',
  },
  {
    id: 'data-exchange',
    topic: 'exchange',
    name: { en: 'Messages from other systems', de: 'Nachrichten anderer Systeme', fr: "Messages d'autres systèmes" },
    systems: ALL,
    question: 'Which other systems does it have to work with, and how often may somebody have to repair a message by hand?',
    sentence: {
      en: 'WHEN {partner} sends messages as written in {document} THEN THE {system} SHALL accept {share} of 100 messages without work by hand',
      de: 'WENN {partner} Nachrichten nach {document} sendet, MUSS {system} {share} von 100 Nachrichten ohne Handarbeit annehmen',
      fr: 'QUAND {partner} envoie des messages conformes à {document}, {system} DOIT accepter {share} messages sur 100 sans intervention manuelle',
    },
    blanks: [
      text('partner', 'The other system', 'the payment provider', 'der Zahlungsanbieter', 'le prestataire de paiement'),
      text('document', 'What describes the messages', 'version 3 of its interface', 'Version 3 der Schnittstelle', "la version 3 de l'interface"),
      share('Of 100 messages, how many have to pass', '99'),
    ],
    usual: [],
    proof: 'A test with messages the other side really sent, with names and numbers made up; then a count in use.',
  },
  {
    id: 'old-version',
    topic: 'exchange',
    name: { en: 'Old version', de: 'Alte Version', fr: 'Ancienne version' },
    systems: ['api'],
    question: 'When you change the interface, how long do the callers have to change theirs?',
    sentence: {
      en: 'WHEN a new version is published THEN THE {system} SHALL answer calls of the version before for {time} months',
      de: 'WENN eine neue Version veröffentlicht wird, MUSS {system} Aufrufe der Version davor noch {time} Monate beantworten',
      fr: 'QUAND une nouvelle version est publiée, {system} DOIT répondre aux appels de la version précédente pendant {time} mois',
    },
    blanks: [number('time', 'Months', '12')],
    usual: [],
    proof: 'The tests of the version before stay in the automatic tests until the day has passed.',
  },
  // ---- harm ----
  {
    id: 'harm-warning',
    topic: 'safety',
    name: { en: 'Danger to people or things', de: 'Gefahr für Menschen oder Sachen', fr: 'Danger pour les personnes ou les biens' },
    systems: ALL,
    question: 'Can a wrong, late or missing result hurt somebody, destroy something or cost a lot? Who has to know then, and how soon?',
    sentence: {
      en: 'IF {danger} THEN THE {system} SHALL warn {person} within {time} minutes',
      de: 'FALLS {danger}, DANN MUSS {system} innerhalb von {time} Minuten {person} warnen',
      fr: 'SI {danger}, ALORS {system} DOIT avertir {person} en moins de {time} minutes',
    },
    blanks: [
      text('danger', 'What can happen', 'a product that was sold is recalled', 'ein verkauftes Produkt zurückgerufen wird', 'un produit vendu est rappelé'),
      text('person', 'Who has to know', 'every buyer of the product', 'alle Käufer des Produkts', 'chaque acheteur du produit'),
      number('time', 'Minutes until they know', '60'),
    ],
    usual: [],
    proof: 'A rehearsal with a made-up case, to the point where the message arrives.',
  },
  {
    id: 'safe-stop',
    topic: 'safety',
    name: { en: 'Emergency stop', de: 'Not-Halt', fr: "Arrêt d'urgence" },
    systems: ['machine_control'],
    question: 'Somebody presses the emergency stop. After how long does nothing move any more?',
    sentence: {
      en: 'IF the emergency stop is pressed THEN THE {system} SHALL end every movement within {time} ms',
      de: 'FALLS der Not-Halt gedrückt wird, DANN MUSS {system} jede Bewegung innerhalb von {time} ms beenden',
      fr: "SI l'arrêt d'urgence est actionné, ALORS {system} DOIT terminer chaque mouvement en moins de {time} ms",
    },
    blanks: [number('time', 'Longest time in milliseconds', '500')],
    usual: [],
    proof: 'Measured on the machine at full speed and full load, by somebody who is allowed to test safety functions.',
  },
  {
    id: 'lost-signal',
    topic: 'safety',
    name: { en: 'Lost signal', de: 'Fehlendes Signal', fr: 'Signal perdu' },
    systems: ['machine_control'],
    question: 'A sensor says nothing any more. What does the machine do, and after how long?',
    sentence: {
      en: 'IF the signal of {sensor} is missing for {time} ms THEN THE {system} SHALL bring the machine into the safe state within {limit} ms',
      de: 'FALLS das Signal {sensor} {time} ms lang fehlt, DANN MUSS {system} die Maschine innerhalb von {limit} ms in den gesicherten Zustand bringen',
      fr: 'SI le signal {sensor} manque pendant {time} ms, ALORS {system} DOIT mettre la machine en position de repli en moins de {limit} ms',
    },
    blanks: [
      text('sensor', 'Which sensor', 'the light barrier', 'der Lichtschranke', 'de la barrière immatérielle'),
      number('time', 'Milliseconds without a signal', '100', 0.001),
      number('limit', 'Milliseconds until the machine is safe', '500', 0.001),
    ],
    usual: [],
    proof: 'Pull the plug of the sensor while the machine runs, and measure.',
  },
  {
    id: 'dangerous-failures',
    topic: 'safety',
    name: { en: 'Dangerous failures', de: 'Gefährliche Ausfälle', fr: 'Défaillances dangereuses' },
    systems: ['machine_control'],
    question: 'Which safety level (SIL) did the risk assessment ask for?',
    sentence: {
      en: 'WHILE the machine runs THE {system} SHALL have less than one dangerous failure in {hours} hours',
      de: 'SOLANGE die Maschine läuft, MUSS {system} weniger als einen gefährlichen Ausfall in {hours} Stunden haben',
      fr: "TANT QUE la machine fonctionne, {system} DOIT avoir moins d'une défaillance dangereuse en {hours} heures",
    },
    blanks: [number('hours', 'Hours of operation', '10000000')],
    usual: [{ text: 'SIL 1: less than one in 100,000 hours. SIL 2: less than one in 1,000,000 hours. SIL 3: less than one in 10,000,000 hours.', source: SOURCES.sil }],
    proof: 'A calculation from the failure rates of the parts, checked by a body that is recognised for it.',
  },
  // ---- running it ----
  {
    id: 'support-answer',
    topic: 'support',
    name: { en: 'Support', de: 'Support', fr: 'Assistance' },
    systems: ALL,
    question: 'Who does somebody call when it does not work, at which hours, and how soon do they get an answer?',
    sentence: {
      en: 'WHEN somebody reports that {failure} THEN THE help desk SHALL answer within {time} minutes between {from} and {to}',
      de: 'WENN jemand meldet, dass {failure}, MUSS der Support zwischen {from} und {to} Uhr innerhalb von {time} Minuten antworten',
      fr: "QUAND quelqu'un signale que {failure}, l'assistance DOIT répondre en moins de {time} minutes entre {from} et {to}",
    },
    blanks: [
      text('failure', 'What does not work', 'nobody can order', 'niemand bestellen kann', 'personne ne peut commander'),
      number('time', 'Minutes until somebody answers', '30'),
      time('from', 'From', '08:00'),
      time('to', 'To', '20:00'),
    ],
    usual: [],
    proof: 'A test call each month, and the times of the real ones.',
  },
  {
    id: 'alarm',
    topic: 'operation',
    name: { en: 'Alarm', de: 'Alarm', fr: 'Alerte' },
    systems: ['web_shop', 'internal_tool', 'api', 'mobile_app', 'data_platform'],
    question: 'How do you hear that something is broken before a customer calls?',
    sentence: {
      en: 'IF {failed} of 100 {requests} fail within {time} minutes THEN THE {system} SHALL alert the person on duty within {limit} minutes',
      de: 'FALLS innerhalb von {time} Minuten {failed} von 100 {requests} fehlschlagen, DANN MUSS {system} die diensthabende Person innerhalb von {limit} Minuten alarmieren',
      fr: "SI {failed} {requests} sur 100 échouent en {time} minutes, ALORS {system} DOIT alerter la personne d'astreinte en moins de {limit} minutes",
    },
    blanks: [
      number('failed', 'Of 100, how many failed', '5', 1, 100),
      text('requests', 'What is counted', 'orders', 'Bestellungen', 'commandes'),
      number('time', 'In how many minutes', '5'),
      number('limit', 'Minutes until somebody knows', '5'),
    ],
    usual: [],
    proof: 'Break something on purpose on the test system and wait for the alert.',
  },
  {
    id: 'run-alarm',
    topic: 'operation',
    name: { en: 'Alarm for a run', de: 'Alarm für einen Lauf', fr: "Alerte d'un traitement" },
    systems: ['batch', 'data_platform'],
    question: 'When does somebody have to hear that a run is late, so that there is still time to act?',
    sentence: {
      en: 'IF {run} has not ended by {end} THEN THE {system} SHALL alert the person on duty within {limit} minutes',
      de: 'FALLS {run} um {end} Uhr nicht beendet ist, DANN MUSS {system} die diensthabende Person innerhalb von {limit} Minuten alarmieren',
      fr: "SI {run} n'est pas terminé à {end}, ALORS {system} DOIT alerter la personne d'astreinte en moins de {limit} minutes",
    },
    blanks: [text('run', 'Which run', 'the nightly run', 'der nächtliche Lauf', 'le traitement de nuit'), time('end', 'Latest end', '04:00'), number('limit', 'Minutes until somebody knows', '5')],
    usual: [],
    proof: 'Hold a run back on the test system and wait for the alert.',
  },
  {
    id: 'release-back',
    topic: 'operation',
    name: { en: 'Way back after a release', de: 'Rückweg nach einem Release', fr: 'Retour après une livraison' },
    systems: ALL,
    question: 'A new version is broken. How long until the one before runs again?',
    sentence: {
      en: 'IF a new version fails after the release THEN THE {system} SHALL run the version before within {time} minutes',
      de: 'FALLS eine neue Version nach dem Release ausfällt, DANN MUSS {system} innerhalb von {time} Minuten die Version davor ausführen',
      fr: 'SI une nouvelle version tombe en panne après la livraison, ALORS {system} DOIT exécuter la version précédente en moins de {time} minutes',
    },
    blanks: [number('time', 'Minutes until the version before runs', '15')],
    usual: [],
    proof: 'Go back once on the test system before each large release, and write down the time.',
  },
  {
    id: 'test-run',
    topic: 'maintenance',
    name: { en: 'Automatic tests', de: 'Automatische Tests', fr: 'Tests automatiques' },
    systems: ALL,
    question: 'Somebody who did not build it changes something in two years. How do they learn what they broke, and how soon?',
    sentence: {
      en: 'WHEN a change is proposed THEN THE test environment SHALL finish every automatic test within {time} minutes',
      de: 'WENN eine Änderung vorgeschlagen wird, MUSS die Testumgebung alle automatischen Tests innerhalb von {time} Minuten beenden',
      fr: "QUAND une modification est proposée, l'environnement de test DOIT terminer tous les tests automatiques en moins de {time} minutes",
    },
    blanks: [number('time', 'Longest time in minutes', '20')],
    usual: [],
    proof: 'The time of the last 20 test runs, read from the build system.',
  },
  {
    id: 'running-cost',
    topic: 'cost',
    name: { en: 'Cost of running it', de: 'Betriebskosten', fr: "Coût d'exploitation" },
    systems: WITH_PERSONAL_DATA,
    question: 'What may it cost in a month to run, at how much use?',
    sentence: {
      en: 'WHEN a month has {number} {things} THEN THE {system} SHALL cost at most {amount} {currency} to run in that month',
      de: 'WENN ein Monat {number} {things} hat, MUSS {system} in diesem Monat höchstens {amount} {currency} Betriebskosten haben',
      fr: 'QUAND un mois compte {number} {things}, {system} DOIT coûter au plus {amount} {currency} en exploitation ce mois-là',
    },
    blanks: [
      number('number', 'Use in the month', '50000'),
      text('things', 'What is counted', 'orders', 'Bestellungen', 'commandes'),
      number('amount', 'Highest cost in the month', '4000', 0.01),
      text('currency', 'Currency', 'EUR', 'EUR', 'EUR'),
    ],
    usual: [],
    proof: 'The bills of the month, divided as in the target. Before there are any: the prices of the provider for the load test.',
  },
];
