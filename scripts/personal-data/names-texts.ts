/**
 * Made-up texts in English, German and French for measuring a model that finds names (DSI-6, docs/adr/0020): 120
 * sentences of letters, minutes and tickets with their names, whose places are known, and 30 sentences of specs and
 * technical documents that name no person. `bun scripts/personal-data/names-texts.ts` prints them as JSON for
 * measure-names-model.py.
 */
import { FIRST_NAMES, fullName, pick, random, SURNAMES } from './made-up.ts'

export interface NamesText {
  language: 'en' | 'de' | 'fr'
  text: string
  /** Where the names stand; empty in a technical sentence. */
  names: Array<[number, number]>
}

/** `{n}` a full name, `{s}` a surname after a title, `{f}` a first name. */
const LETTERS: Readonly<Record<NamesText['language'], readonly string[]>> = {
  en: [
    'We spoke with {n} about the late delivery, and Mr {s} wants his money back.',
    'The contract was signed by {n} on 3 March.',
    'Please call {f} before noon; {n} is out until Monday.',
    'Ticket raised by {n}: the invoice shows the wrong address.',
    'According to Mrs {s}, the parcel never arrived.',
    '{n} reported that the refund was paid twice.',
    'Action for {f}: send the revised quote to {n}.',
    'The claim of {n} was refused because the policy had ended.',
  ],
  de: [
    'Wir haben mit {n} über die verspätete Lieferung gesprochen, und Herr {s} möchte sein Geld zurück.',
    'Der Vertrag wurde am 3. März von {n} unterschrieben.',
    'Bitte {f} vor zwölf anrufen; {n} ist bis Montag nicht da.',
    'Ticket von {n}: Auf der Rechnung steht die falsche Anschrift.',
    'Laut Frau {s} ist das Paket nie angekommen.',
    '{n} meldete, dass die Erstattung zweimal gezahlt wurde.',
    'Aufgabe für {f}: das neue Angebot an {n} senden.',
    'Der Antrag von {n} wurde abgelehnt, weil die Police abgelaufen war.',
  ],
  fr: [
    'Nous avons parlé avec {n} du retard de livraison, et M. {s} veut être remboursé.',
    'Le contrat a été signé par {n} le 3 mars.',
    "Merci d'appeler {f} avant midi ; {n} est absent jusqu'à lundi.",
    "Ticket ouvert par {n} : la facture porte la mauvaise adresse.",
    "Selon Mme {s}, le colis n'est jamais arrivé.",
    '{n} a signalé que le remboursement a été versé deux fois.',
    'À faire pour {f} : envoyer le nouveau devis à {n}.',
    'La demande de {n} a été refusée car la police avait expiré.',
  ],
}

const TECHNICAL: Readonly<Record<NamesText['language'], readonly string[]>> = {
  en: [
    'WHEN a customer cancels an order within 14 days THEN the system SHALL refund the full amount.',
    'The Order Service publishes OrderPlaced to Kafka; Billing consumes it and writes to PostgreSQL.',
    'Open the Admin Console, choose Settings and press Save Changes.',
    'Redis holds the session for 30 minutes; the Gateway checks it on each request.',
    'An Editor may add files, and a Viewer may only read them.',
    'Deploy the Helm chart to the Staging cluster before the Friday release.',
    'The Import Wizard maps each column of the Excel sheet to a field.',
    'Grafana shows the p95 of the Search API, and Loki keeps the logs for 30 days.',
    'Jenkins builds the Android app, and Jira tracks the release.',
    'If Stripe answers with an error, the Checkout page offers PayPal.',
  ],
  de: [
    'WENN eine Kundin innerhalb von 14 Tagen storniert, DANN MUSS das System den vollen Betrag erstatten.',
    'Der Bestelldienst schreibt nach Kafka, die Abrechnung liest mit und speichert in PostgreSQL.',
    'Öffnen Sie die Verwaltung, wählen Sie Einstellungen und drücken Sie Speichern.',
    'Redis hält die Sitzung 30 Minuten; das Gateway prüft sie bei jeder Anfrage.',
    'Ein Bearbeiter darf Dateien hinzufügen, ein Betrachter nur lesen.',
    'Das Helm-Chart vor der Freigabe am Freitag auf Staging ausrollen.',
    'Der Importassistent ordnet jede Spalte der Excel-Tabelle einem Feld zu.',
    'Grafana zeigt das p95 der Such-API, Loki behält die Protokolle 30 Tage.',
    'Jenkins baut die Android-App, Jira verfolgt die Freigabe.',
    'Antwortet Stripe mit einem Fehler, bietet die Kasse PayPal an.',
  ],
  fr: [
    'QUAND un client annule une commande sous 14 jours, ALORS le système DOIT rembourser le montant total.',
    'Le service Commande publie vers Kafka ; Facturation le lit et écrit dans PostgreSQL.',
    'Ouvrez la Console, choisissez Paramètres puis Enregistrer.',
    'Redis garde la session 30 minutes ; la passerelle la vérifie à chaque requête.',
    'Un Éditeur peut ajouter des fichiers, un Lecteur peut seulement les lire.',
    'Déployer le chart Helm sur Staging avant la livraison du vendredi.',
    "L'Assistant d'import associe chaque colonne de la feuille Excel à un champ.",
    "Grafana montre le p95 de l'API de recherche, Loki garde les journaux 30 jours.",
    "Jenkins construit l'application Android et Jira suit la livraison.",
    'Si Stripe répond par une erreur, la Caisse propose PayPal.',
  ],
}

export function namesTexts(): NamesText[] {
  const r = random(20261222)
  const out: NamesText[] = []
  for (const language of ['en', 'de', 'fr'] as const) {
    for (let i = 0; i < 40; i++) {
      const template = LETTERS[language][i % LETTERS[language].length]!
      const names: Array<[number, number]> = []
      let text = ''
      for (const part of template.split(/(\{[nsf]\})/)) {
        const name = part === '{n}' ? fullName(r) : part === '{s}' ? pick(r, SURNAMES) : part === '{f}' ? pick(r, FIRST_NAMES) : null
        if (name !== null) names.push([text.length, text.length + name.length])
        text += name ?? part
      }
      out.push({ language, text, names })
    }
    for (let i = 0; i < 20; i++) out.push({ language, text: TECHNICAL[language][i % 10]!, names: [] })
  }
  // the technical sentences stand there once: twice the same sentence measures nothing new
  return out.filter((t, i) => t.names.length > 0 || out.findIndex((o) => o.text === t.text) === i)
}

if (import.meta.main) console.log(JSON.stringify(namesTexts()))
