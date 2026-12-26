/**
 * The topics that a product's documents should say something about (SCP-12, docs/specs/missing-topics.md): accounts and
 * rights, admin screens, accessibility, data deletion, outages of others and the rest that nobody misses until it is
 * built. A review of a text cannot find what is not there, so the agent goes through this list instead.
 *
 * - Data only, beside the catalogue of quality targets (`quality-catalogue.ts`), whose kinds of system it uses. That
 *   catalogue asks for numbers, this one asks whether anybody thought of a topic at all; `quality_targets` is where the
 *   two meet.
 * - `words` are how a word that belongs to the topic begins, in each language a document can have. The server looks for
 *   them all in every document and hands the agent the passages (`topic-passages.ts`), so that a topic is not called
 *   missing because it was not looked for. A passage with such a word can still be about something else: that is for the
 *   agent to read. Leave out a word that begins another one in one of the languages (`import`: important).
 * - A topic's `id` is stored in projects: never reuse or rename one.
 */
import type { SpecLanguage } from './ears-languages.ts';
import { QUALITY_SYSTEMS, type QualitySystem } from './quality-catalogue.ts';

export interface ProjectTopic {
  id: string;
  name: string;
  question: string;
  /** Two sentences as a document could have them. */
  examples: readonly [string, string];
  /** The kinds of system it matters for. */
  systems: readonly QualitySystem[];
  words: Readonly<Record<SpecLanguage, readonly string[]>>;
  /**
   * Words that speak of the case itself. One of them has to stand in the passages that prove the topic, or it is partly covered at
   * most: "the sum of the durations" reads like an answer, and does not say what two at the same time give.
   */
  provedBy?: Readonly<Record<SpecLanguage, readonly string[]>>;
  /** Where the project holds the answers beside its documents' text: the quality targets (SCP-5) or the Integrations of its designs (DSI-3). */
  seeAlso?: 'quality' | 'integrations';
}

const ALL = QUALITY_SYSTEMS;
const except = (...without: readonly QualitySystem[]): readonly QualitySystem[] => ALL.filter((s) => !without.includes(s));
const WITH_SCREENS: readonly QualitySystem[] = ['web_shop', 'internal_tool', 'mobile_app', 'data_platform'];

export const PROJECT_TOPICS: readonly ProjectTopic[] = [
  {
    id: 'accounts_rights',
    name: 'Accounts and rights',
    question: 'Who can sign in, and what can each role see and do?',
    examples: ['A clerk sees the orders of their own branch only.', 'Somebody who leaves the company loses access on the same day.'],
    systems: ALL,
    words: {
      en: ['account', 'sign in', 'signs in', 'signed in', 'signing in', 'log in', 'logs in', 'login', 'role', 'permission', 'access to', 'has access', 'loses access', 'password', 'api key', 'second factor', 'authenticat', 'authoris', 'authoriz'],
      de: ['konto', 'konten', 'anmeld', 'angemeldet', 'rolle', 'berechtig', 'zugriffsrecht', 'passwort', 'kennwort'],
      fr: ['compte', 'connexion', 'connecter', 'rôle', 'droit d', 'autorisation', 'mot de passe', 'authentif'],
    },
  },
  {
    id: 'admin_screens',
    name: 'Admin screens',
    question: 'What do the people who run the product see and change without a developer?',
    examples: ['An administrator finds an order and corrects its delivery address.', 'The office changes the opening hours itself.'],
    systems: except('machine_control'),
    words: {
      en: ['admin', 'back office', 'backoffice', 'operator', 'manage the', 'maintain the', 'configuration', 'settings page'],
      de: ['admin', 'verwalt', 'pflege', 'einstellungsseite', 'konfigur', 'sachbearbeit'],
      fr: ['admin', 'back-office', 'gestionnaire', 'gérer les', 'configuration', 'paramétr'],
    },
  },
  {
    id: 'accessibility',
    name: 'Accessibility',
    question: 'Can people use it with a keyboard, a screen reader, large text and without seeing colours?',
    examples: ['Every step of the checkout works with the keyboard alone.', 'An error is said in words, not only by a red border.'],
    systems: [...WITH_SCREENS, 'machine_control'],
    words: {
      en: ['accessib', 'wcag', 'screen reader', 'keyboard', 'contrast', 'colour-blind', 'color-blind', 'disabilit'],
      de: ['barrierefrei', 'wcag', 'screenreader', 'tastatur', 'kontrast', 'farbenblind', 'behinder'],
      fr: ['accessibilit', 'wcag', 'rgaa', "lecteur d'écran", 'clavier', 'contraste', 'daltonien', 'handicap'],
    },
  },
  {
    id: 'wrong_input',
    name: 'Wrong input',
    question: 'What happens when somebody enters or sends something that cannot be right, or asks for something that does not exist?',
    examples: ['A post code with letters is refused, and the message names the field.', 'An order number that nobody has given out is answered with “not found”, not with an empty list.'],
    systems: ALL,
    words: {
      en: ['invalid', 'not valid', 'validat', 'wrong input', 'incorrect', 'malformed', 'refuse', 'reject', 'error message', 'mandatory', 'required field', 'not exist', 'not found', 'unknown'],
      de: ['ungültig', 'gültig', 'validier', 'falsche eingabe', 'fehlermeldung', 'plausib', 'pflichtfeld', 'ablehn', 'weist', 'nicht gefunden', 'gibt es nicht', 'unbekannt'],
      fr: ['invalide', 'non valide', 'validat', 'saisie incorrecte', 'erronée', "message d'erreur", 'champ obligatoire', 'refuse', 'rejet', "n'existe pas", 'introuvable', 'inconnu'],
    },
  },
  {
    id: 'empty_first_use',
    name: 'Empty and first use',
    question: 'What do people see on the first day, when there is nothing yet?',
    examples: ['An empty cart says so and leads back to the products.', 'A new customer is shown how to place the first order.'],
    systems: WITH_SCREENS,
    words: {
      en: ['empty', 'first time', 'first use', 'first visit', 'onboarding', 'no results', 'nothing yet', 'getting started', 'introduction tour'],
      de: ['leer', 'zum ersten mal', 'erstmal', 'erste nutzung', 'einführungstour', 'keine ergebnisse', 'keine treffer', 'noch keine'],
      fr: ['est vide', 'panier vide', 'liste vide', 'première fois', 'première utilisation', 'prise en main', 'aucun résultat', 'pas encore de'],
    },
  },
  {
    id: 'undo',
    name: 'Undo and cancel',
    question: 'What can be taken back, by whom, and for how long?',
    examples: ['A customer cancels an order until it is packed.', 'A deleted customer can be restored for 30 days.'],
    systems: except('api', 'machine_control'),
    words: {
      en: ['undo', 'undone', 'cancel', 'restore', 'revert', 'take back', 'recycle bin', 'withdraw'],
      de: ['rückgängig', 'stornier', 'abbrech', 'wiederherstell', 'zurücknehm', 'papierkorb', 'widerruf'],
      fr: ['annul', 'restaur', 'rétabli', 'corbeille', 'revenir en arrière', 'rétract'],
    },
  },
  {
    id: 'deletion_keeping',
    name: 'Deletion and keeping',
    question: 'How long is each kind of data kept, and what is deleted when a person or a contract goes?',
    examples: ['Invoices are kept for ten years, then deleted.', 'When a customer deletes their account, their name goes and the orders stay without it.'],
    systems: ALL,
    words: {
      en: ['delete', 'deletion', 'erase', 'erasure', 'retention', 'retain', 'is kept for', 'are kept for', 'keeps', 'archiv', 'gdpr'],
      de: ['lösch', 'aufbewahr', 'archivier', 'dsgvo', 'anonymisier', 'speicherdauer'],
      fr: ['supprim', 'suppression', 'effac', 'conservation', 'conservé', 'archiv', 'rgpd', 'anonymis'],
    },
  },
  {
    id: 'export',
    name: 'Export',
    question: 'Which data can people take out, and in which format?',
    examples: ['The list of orders downloads as a CSV file with the filters that are set.', 'A customer gets all their own data as a file.'],
    systems: WITH_SCREENS,
    words: {
      en: ['export', 'download', 'csv', 'excel', 'spreadsheet'],
      de: ['export', 'herunterlad', 'csv', 'excel', 'tabellenkalkulation'],
      fr: ['export', 'télécharg', 'csv', 'excel', 'tableur'],
    },
  },
  {
    id: 'search',
    name: 'Search',
    question: 'How does somebody find one thing among many?',
    examples: ['A clerk finds an order by its number, the name or the date.', 'A list of more than 50 entries has filters and pages.'],
    systems: except('batch', 'machine_control'),
    words: {
      en: ['search', 'filter', 'find a', 'finds a', 'sort by', 'sorted', 'pagination', 'page of results'],
      de: ['suche', 'sucht', 'filter', 'sortier', 'findet', 'treffer', 'seitenweise'],
      fr: ['recherch', 'filtr', 'trier', 'trié', 'pagination', 'trouve'],
    },
  },
  {
    id: 'notifications',
    name: 'Notifications',
    question: 'Who is told about what, in which way, and how do they turn it off?',
    examples: ['The customer gets an email when the parcel leaves.', 'A failed nightly run sends a message to the team on duty.'],
    systems: ALL,
    words: {
      en: ['notif', 'email', 'an email', 'e-mail', 'an e-mail', 'sms', 'push message', 'reminder', 'alert', 'webhook', 'informs', 'alarm'],
      de: ['benachrichtig', 'e-mail', 'sms', 'erinner', 'webhook', 'informier', 'alarm', 'meldung an'],
      fr: ['notifi', 'e-mail', 'courriel', 'sms', 'rappel', 'alerte', 'webhook', 'informe', 'alarme'],
    },
  },
  {
    id: 'times_zones',
    name: 'Times and time zones',
    question: 'In which time zone are times stored and shown, and what happens when the clocks change?',
    examples: ['The delivery day is shown in the time zone of the shop.', 'A nightly run at 02:30 runs once on the day the clocks change.'],
    systems: ALL,
    words: {
      en: ['time zone', 'timezone', 'utc', 'local time', 'daylight saving', 'summer time', 'clocks change', 'date format'],
      de: ['zeitzone', 'utc', 'ortszeit', 'sommerzeit', 'zeitumstellung', 'datumsformat'],
      fr: ['fuseau', 'utc', 'heure locale', "heure d'été", "changement d'heure", 'format de date'],
    },
  },
  {
    id: 'money_rounding',
    name: 'Money and rounding',
    question: 'Which currencies and taxes are there, and where is an amount rounded?',
    examples: ['VAT is rounded once for each invoice, not for each line.', 'Prices are in euros and Swiss francs, each with two decimals.'],
    systems: except('machine_control'),
    words: {
      en: ['round', 'currency', 'currencies', 'vat', 'sales tax', 'decimal', 'exchange rate', 'cents'],
      de: ['rundet', 'rundung', 'währung', 'mehrwertsteuer', 'umsatzsteuer', 'nachkommastelle', 'wechselkurs'],
      fr: ['arrond', 'devise', 'monnaie', 'tva', 'décimale', 'taux de change', 'centime'],
    },
  },
  {
    id: 'languages',
    name: 'Languages',
    question: 'Which languages are the screens, emails and documents in, and who translates them?',
    examples: ['The shop and its emails are in German and French.', 'A text that has no translation yet is shown in English.'],
    systems: [...WITH_SCREENS, 'machine_control'],
    words: {
      en: ['language', 'translat', 'multilingual', 'locali', 'in german', 'in french', 'in english'],
      de: ['sprache', 'mehrsprachig', 'übersetz', 'auf deutsch', 'auf französisch', 'auf englisch', 'lokalisier'],
      fr: ['langue', 'multilingue', 'tradui', 'traduction', 'en allemand', 'en français', 'en anglais', 'localis'],
    },
  },
  {
    id: 'printing',
    name: 'Printing',
    question: 'What is printed or saved as a PDF, and how does it look on paper?',
    examples: ['The delivery note prints on one A4 page, without the menu.', 'An invoice is a PDF with the address in the window of the envelope.'],
    systems: ['web_shop', 'internal_tool'],
    words: {
      en: ['print', 'pdf', 'on paper', 'letterhead', 'label printer'],
      de: ['druck', 'pdf', 'auf papier', 'briefkopf', 'etikett'],
      fr: ['imprim', 'impression', 'pdf', 'sur papier', 'en-tête', 'étiquette'],
    },
  },
  {
    id: 'limits',
    name: 'Limits',
    question: 'What is the largest number, the longest text and the biggest file, and what happens beyond it?',
    examples: ['A cart holds at most 100 lines; the next one is refused with a message.', 'A photo of more than 10 MB is refused before it is sent.'],
    systems: ALL,
    words: {
      en: ['at most', 'maximum', 'more than', 'limit', 'too large', 'too many', 'too long', 'quota', 'exceed', 'up to'],
      de: ['höchstens', 'maxim', 'grenze', 'zu groß', 'zu viele', 'zu lang', 'kontingent', 'überschreit', 'bis zu', 'mehr als'],
      fr: ['au plus', 'maxim', 'limite', 'trop grand', 'trop de', 'trop long', 'quota', 'dépass', "jusqu'à", 'plus de'],
    },
  },
  {
    id: 'several_at_once',
    name: 'Several at once',
    question: 'What happens when two people change the same thing, or when one sends it twice?',
    examples: ['A second click on Pay does not pay twice.', 'Whoever saves later is told that somebody changed the record meanwhile.'],
    systems: ALL,
    words: {
      en: ['at the same time', 'simultaneous', 'concurren', 'twice', 'double click', 'duplicate', 'conflict', 'locked', 'idempoten', 'meanwhile', 'last one'],
      de: ['gleichzeitig', 'zweimal', 'doppel', 'konflikt', 'gesperrt', 'idempoten', 'inzwischen', 'zur selben zeit'],
      fr: ['en même temps', 'simultan', 'deux fois', 'double clic', 'doublon', 'conflit', 'verrouill', 'idempoten', 'entre-temps'],
    },
  },
  {
    id: 'outages_of_others',
    name: 'Outages of others',
    question: 'What happens while a system of somebody else is slow, gives a wrong answer or is down?',
    examples: ['While the payment service is down, the shop keeps the cart and says when to try again.', 'A message to the warehouse that fails is sent again for 24 hours.'],
    systems: ALL,
    words: {
      en: ['unavailable', 'not available', 'is down', 'outage', 'does not answer', 'does not respond', 'timeout', 'time out', 'retry', 'retries', 'try again', 'tries again', 'fails', 'not reachable', 'unreachable'],
      de: ['nicht verfügbar', 'nicht erreichbar', 'ausfall', 'fällt aus', 'antwortet nicht', 'zeitüberschreitung', 'erneut', 'fehlschl', 'störung'],
      fr: ['indisponib', 'injoignable', 'panne', 'ne répond pas', 'délai dépassé', 'réessay', 'nouvelle tentative', 'échou', 'échec'],
    },
    seeAlso: 'integrations',
  },
  {
    id: 'support',
    name: 'Support',
    question: 'Where do people turn when something goes wrong, and what can support see and do?',
    examples: ['Every error message has a number that support can look up.', 'The page Help names a phone number and its hours.'],
    systems: ALL,
    words: {
      en: ['support', 'help desk', 'helpdesk', 'help page', 'contact form', 'customer service', 'on call', 'on duty', 'error number', 'hotline'],
      de: ['support', 'hilfeseite', 'helpdesk', 'kundendienst', 'kundenservice', 'kontaktformular', 'bereitschaft', 'fehlernummer', 'hotline'],
      fr: ['support', 'assistance', "page d'aide", 'service client', 'formulaire de contact', 'astreinte', "numéro d'erreur", 'hotline'],
    },
  },
  {
    id: 'reports',
    name: 'Reports and figures',
    question: 'Which figures does somebody need each week or month, and where do they come from?',
    examples: ['Sales sees the turnover of each month by country.', 'Accounting gets the list of refunds on the first working day.'],
    systems: WITH_SCREENS,
    words: {
      en: ['report', 'statistic', 'dashboard', 'key figure', 'kpi', 'analytic', 'turnover', 'chart'],
      de: ['bericht', 'auswertung', 'statistik', 'dashboard', 'kennzahl', 'umsatz', 'diagramm'],
      fr: ['rapport', 'statistique', 'tableau de bord', 'indicateur', "chiffre d'affaires", 'graphique'],
    },
  },
  {
    id: 'counting_figures',
    name: 'How figures are counted',
    question: 'What does each figure count when something is still open, and when something crosses the end of the period?',
    examples: ['An order that is not paid yet is in no total and stands in a list of its own.', 'An order of 31 January that is paid in February counts in January.'],
    systems: except('machine_control'),
    words: {
      en: ['sum of', 'total', 'average', 'added up', 'adds up', 'counted', 'counts as', 'counts in', 'median', 'percentile'],
      de: ['summe', 'insgesamt', 'gesamt', 'durchschnitt', 'addier', 'zusammengezähl', 'gezählt', 'median'],
      fr: ['somme de', 'au total', 'total', 'moyenne', 'additionn', 'compté', 'médian', 'cumul'],
    },
  },
  {
    id: 'counting_overlaps',
    name: 'Totals of things at the same time',
    question: 'When two things run at the same time, does a total count their time or amount once or twice?',
    examples: ['Two approvals that wait side by side for the same hour are one hour of waiting for their release.', 'Two people who work on one order for an hour are two hours of work.'],
    systems: except('machine_control'),
    words: {
      en: ['overlap', 'at the same time', 'side by side', 'in parallel', 'simultaneous', 'concurrent', 'counted once', 'counted twice', 'sum of', 'added up', 'adds up', 'total'],
      de: ['überschneid', 'überlapp', 'gleichzeitig', 'nebeneinander', 'parallel', 'einmal gezählt', 'doppelt', 'summe', 'addier', 'zusammengezähl', 'insgesamt', 'gesamt'],
      fr: ['chevauch', 'en même temps', 'en parallèle', 'simultané', 'une seule fois', 'deux fois', 'somme de', 'additionn', 'au total', 'cumul'],
    },
    provedBy: {
      en: ['overlap', 'same time', 'same moment', 'same hour', 'side by side', 'parallel', 'simultaneous', 'concurrent', 'once', 'twice', 'double', 'on its own', 'independent'],
      de: ['überschneid', 'überlapp', 'gleichzeitig', 'selben zeit', 'gleichen zeit', 'nebeneinander', 'parallel', 'einmal', 'zweimal', 'doppelt', 'mehrfach', 'für sich', 'unabhängig'],
      fr: ['chevauch', 'même temps', 'même moment', 'même heure', 'côte à côte', 'parallèle', 'simultané', 'une fois', 'une seule fois', 'deux fois', 'double', 'séparément', 'indépend'],
    },
  },
  {
    id: 'audit',
    name: 'Audit record',
    question: 'Which actions are recorded with person and time, who reads that record, and how long is it kept?',
    examples: ['Each change of a price is recorded with who, when and the old value.', 'The record of access to customer data is kept for one year.'],
    systems: ALL,
    words: {
      en: ['audit', 'history of', 'who changed', 'is recorded', 'are recorded', 'records who', 'traceab', 'event log', 'is logged', 'are logged'],
      de: ['audit', 'protokoll', 'historie', 'wer geändert', 'aufgezeichnet', 'nachvollziehbar', 'änderungsverlauf'],
      fr: ['audit', 'journal', 'historique', 'qui a modifié', 'enregistr', 'traçab', 'est consigné'],
    },
  },
  {
    id: 'moving_data',
    name: 'Moving old data',
    question: 'Which data is taken over from what is used today, and who checks that it is right?',
    examples: ['Customers and open orders of the old shop are taken over; closed orders stay in the archive.', 'Accounting compares the totals before and after.'],
    systems: except('api', 'machine_control'),
    words: {
      en: ['migrat', 'old system', 'old shop', 'legacy', 'taken over', 'take over', 'imported', 'imports', 'import of', 'initial load', 'cut-over', 'cutover'],
      de: ['migrat', 'altsystem', 'alten system', 'alten shop', 'übernahme', 'übernommen', 'importier', 'altdaten', 'umstellung'],
      fr: ['migrat', 'ancien système', 'ancienne boutique', 'reprise', 'repris de', 'importe', 'bascul'],
    },
  },
  {
    id: 'switching_off',
    name: 'Switching off',
    question: 'How is the product, or an old version of it, switched off one day, and what happens to its users and data?',
    examples: ['Callers of version 1 are told twelve months before it is switched off.', 'When the shop closes, customers can still download their invoices for a year.'],
    systems: ALL,
    words: {
      en: ['switch off', 'switched off', 'switching off', 'shut down', 'shutdown', 'end of life', 'decommission', 'deprecat', 'sunset', 'retire', 'end of support'],
      de: ['abschalt', 'abgeschaltet', 'stilllegung', 'stillgelegt', 'lebensende', 'eingestellt', 'abkündig', 'außer betrieb'],
      fr: ['arrêt définitif', 'mise hors service', 'fin de vie', 'désactiv', 'dépréci', 'abandonné', 'retrait de', 'fermeture'],
    },
  },
  {
    id: 'quality_targets',
    name: 'Speed, load and the other quality targets',
    question: 'Are there numbers for speed, load, availability and recovery?',
    examples: ['95 of 100 pages are shown within 800 ms, with 500 customers at once.', 'After an outage the shop is back within 4 hours, with at most 15 minutes of data lost.'],
    systems: ALL,
    words: {
      en: ['within', 'millisecond', 'seconds', 'availab', 'response time', 'performance', 'per second', 'at once', 'recovery', 'percent', '%'],
      de: ['innerhalb', 'millisekunden', 'sekunden', 'verfügbarkeit', 'antwortzeit', 'pro sekunde', 'wiederanlauf', 'prozent', '%'],
      fr: ['en moins de', 'millisecondes', 'secondes', 'disponibilité', 'temps de réponse', 'par seconde', 'reprise après', 'pour cent', '%'],
    },
    seeAlso: 'quality',
  },
];

/** The topics that matter for a product of these kinds, in the order of the list; for no kind, all of them. */
export function topicsFor<T extends Pick<ProjectTopic, 'systems'>>(systems: readonly QualitySystem[], topics: readonly T[]): T[] {
  return topics.filter((t) => systems.length === 0 || t.systems.some((s) => systems.includes(s)));
}
