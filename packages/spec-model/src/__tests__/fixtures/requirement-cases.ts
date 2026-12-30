/**
 * DPH-3: 60 made-up requirements and the cases that have nothing to ask of each, as a person decided them by reading: who
 * starts it, what it lists, takes in, changes, limits, dates and needs from other systems. `other_ways` always applies.
 */
import type { RequirementCaseId, RequirementWords } from '../../requirement-cases.ts';

/** What a page that only shows one thing has nothing to say about. */
const ONLY_SHOWS = ['two_at_once', 'done_twice', 'taken_back', 'recorded_told'] as const satisfies readonly RequirementCaseId[];
/** What a job that runs by itself has nothing to say about. */
const RUNS_ALONE = ['no_right', 'fields_buttons', 'two_at_once'] as const satisfies readonly RequirementCaseId[];

export interface MadeUpRequirement extends RequirementWords {
  /** The cases that do not apply. */
  not: readonly RequirementCaseId[];
}

export const MADE_UP_REQUIREMENTS: readonly MadeUpRequirement[] = [
  // ---- invoices ----
  { title: 'Approve an invoice', story: 'As an approver, I want to approve an invoice of my cost centre, so that it is paid in time.', criteria: ['WHEN an approver approves an invoice THEN THE system SHALL show it as Approved'], not: ['nothing_yet', 'wrong_input', 'outside_fails', 'limits'] },
  { title: 'Second approval above a limit', story: 'As a head of finance, I want a second approval for invoices over 10,000 euros, so that large amounts are seen by two people.', not: ['nothing_yet', 'wrong_input', 'outside_fails'] },
  { title: 'Reject with a reason', story: 'As an approver, I want to reject an invoice and write why, so that the clerk can repair it.', not: ['nothing_yet', 'outside_fails', 'limits'] },
  { title: 'My open invoices', story: 'As an approver, I want one list of the invoices that wait for me, so that I miss none.', not: ['wrong_input', 'outside_fails', 'limits', ...ONLY_SHOWS] },
  { title: 'Upload a scanned invoice', story: 'As a clerk, I want to upload a PDF of up to 20 MB, so that I do not have to type it.', not: ['nothing_yet', 'outside_fails'] },
  { title: 'Match an invoice with its order', story: 'As a clerk, I want each invoice matched with its order within a tolerance of 2 percent, so that I look at the others only.', not: ['nothing_yet', 'outside_fails'] },
  { title: 'Remind the approver', story: 'As a clerk, I want an approver to get an email after 3 days, so that nothing is forgotten.', not: ['nothing_yet', 'wrong_input', 'two_at_once', 'taken_back'] },
  { title: 'Nightly import from the accounting system', story: 'As the system, I want to import the suppliers every night, so that the names are right.', not: ['nothing_yet', 'limits', ...RUNS_ALONE] },
  { title: 'Stand in for a colleague', story: 'As an approver, I want to choose somebody who decides for me until a date, so that my holiday stops nobody.', not: ['nothing_yet', 'outside_fails'] },
  { title: 'History of an invoice', story: 'As an auditor, I want to see who did what with an invoice and when, so that I can follow each decision.', not: ['wrong_input', 'outside_fails', 'limits', ...ONLY_SHOWS] },
  { title: 'Export the invoices of a month', story: 'As an accountant, I want to download all invoices of a month as a CSV file, so that I can check them in a spreadsheet.', not: ['wrong_input', 'outside_fails', 'limits', ...ONLY_SHOWS] },
  { title: 'Pay approved invoices', story: 'As an accountant, I want to send approved invoices to the bank, so that suppliers get their money.', not: ['nothing_yet', 'limits'] },
  // ---- shop ----
  { title: 'Try the payment again', story: 'As a customer, I want to try again with the same or another card, so that I do not lose my order.', criteria: ['WHEN the bank refuses a card THEN THE shop SHALL keep the order for 30 minutes'], not: ['nothing_yet'] },
  { title: 'Cancel in time', story: 'As a customer, I want to cancel an order until it is paid, so that I do not wait for nothing.', not: ['nothing_yet', 'outside_fails', 'wrong_input'] },
  { title: 'Search the catalogue', story: 'As a visitor, I want to search products by their name, so that I find one among many.', not: ['outside_fails', 'limits', 'dates_languages', ...ONLY_SHOWS] },
  { title: 'Saved basket', story: 'As a customer, I want my basket to be kept for 30 days, so that I can go on tomorrow.', not: ['outside_fails', 'wrong_input'] },
  { title: 'Redeem a voucher', story: 'As a customer, I want to enter the code of a voucher, so that I pay less.', criteria: ['IF the voucher has expired THEN THE shop SHALL refuse it with the message "This voucher has expired"'], not: ['nothing_yet', 'outside_fails'] },
  { title: 'Change the delivery address', story: 'As a customer, I want to change the address of an order before it is packed, so that the parcel arrives.', not: ['nothing_yet', 'outside_fails', 'dates_languages'] },
  { title: 'Track a parcel', story: 'As a customer, I want to see where my parcel is, so that I am at home when it comes.', criteria: ['WHEN the customer opens an order THEN THE shop SHALL show the last place that the parcel service named'], not: ['nothing_yet', 'wrong_input', 'limits', 'dates_languages', ...ONLY_SHOWS] },
  { title: 'Reserve the stock', story: 'As the system, I want to reserve the stock of an order for 15 minutes, so that nobody else buys it.', not: ['nothing_yet', 'wrong_input', 'outside_fails', ...RUNS_ALONE] },
  { title: 'Write a review', story: 'As a customer, I want to write a review of up to 1,000 letters, so that others know.', not: ['nothing_yet', 'outside_fails', 'dates_languages'] },
  { title: 'Return an item', story: 'As a customer, I want to return an item within 14 days, so that I get my money back.', not: ['nothing_yet', 'wrong_input', 'outside_fails'] },
  { title: 'Order confirmation', story: 'As a customer, I want an email with my order, so that I have it in writing.', not: ['nothing_yet', 'wrong_input', 'limits', 'two_at_once', 'taken_back'] },
  { title: 'Compare two products', story: 'As a visitor, I want to see two products side by side, so that I can decide.', not: ['nothing_yet', 'wrong_input', 'limits', 'outside_fails', 'dates_languages', ...ONLY_SHOWS] },
  { title: 'Low stock report', story: 'As a buyer, I want a report of all products with fewer than 10 pieces, so that I order in time.', not: ['wrong_input', 'outside_fails', ...ONLY_SHOWS] },
  { title: 'Change a price', story: 'As a shop manager, I want to change the price of a product from a day on, so that a sale begins by itself.', not: ['nothing_yet', 'outside_fails', 'limits'] },
  // ---- people and rights ----
  { title: 'Reset a forgotten password', story: 'As a person who is signed out, I want a link by email that works for one hour, so that I can sign in again.', not: ['nothing_yet'] },
  { title: 'Invite a colleague', story: 'As an administrator, I want to invite a colleague by their email address, so that they can work with us.', not: ['nothing_yet', 'limits'] },
  { title: 'Remove a member', story: 'As an administrator, I want to remove a person who left, so that they lose access at once.', not: ['nothing_yet', 'wrong_input', 'outside_fails', 'limits', 'dates_languages'] },
  { title: 'Sign in with the company account', story: 'As an employee, I want to sign in with the identity provider of my company, so that I need no second password.', not: ['nothing_yet', 'limits', 'two_at_once', 'taken_back', 'done_twice', 'recorded_told', 'dates_languages'] },
  { title: 'Choose the language', story: 'As a person, I want to choose the language of the screens, so that I understand them.', not: ['nothing_yet', 'outside_fails', 'limits', 'two_at_once', 'recorded_told', 'done_twice', 'taken_back'] },
  // ---- work and time ----
  { title: 'Book a room', story: 'As an employee, I want to book a room for at most 4 hours, so that the meeting has a place.', not: ['nothing_yet', 'outside_fails'] },
  { title: 'Record working hours', story: 'As an employee, I want to enter my hours of a day, so that I am paid for them.', not: ['nothing_yet', 'outside_fails'] },
  { title: 'Approve a leave request', story: 'As a team lead, I want to approve or decline a request for leave, so that the plan of the team is right.', not: ['nothing_yet', 'wrong_input', 'outside_fails', 'limits', 'dates_languages'] },
  { title: 'Dashboard of the team', story: 'As a team lead, I want to see on one page how many tickets are open, so that I notice when they pile up.', not: ['wrong_input', 'outside_fails', 'limits', 'dates_languages', ...ONLY_SHOWS] },
  { title: 'Assign a ticket', story: 'As a dispatcher, I want to assign a ticket to somebody, so that one person feels responsible.', not: ['nothing_yet', 'wrong_input', 'outside_fails', 'limits', 'dates_languages'] },
  { title: 'Attach a photo', story: 'As a technician, I want to attach a photo to a report, so that the office sees the damage.', not: ['nothing_yet', 'outside_fails', 'limits', 'dates_languages'] },
  { title: 'Work without a network', story: 'As a technician, I want what I type to be kept while I have no network, so that I lose nothing.', not: ['nothing_yet', 'outside_fails', 'limits', 'dates_languages', 'two_at_once', 'taken_back', 'recorded_told', 'done_twice'] },
  { title: 'Delete old records', story: 'As the system, I want to delete records after 10 years every night, so that we keep nothing longer than we may.', not: ['nothing_yet', 'wrong_input', 'outside_fails', ...RUNS_ALONE] },
  { title: 'Send figures to a partner', story: 'As the service, I want to send the figures of the day to the partner over an interface, so that both sides have the same.', not: ['nothing_yet', 'limits', ...RUNS_ALONE] },
  // ---- German ----
  { title: 'Rechnung freigeben', story: 'Als Freigebende möchte ich eine Rechnung freigeben, damit sie rechtzeitig bezahlt wird.', not: ['nothing_yet', 'wrong_input', 'outside_fails', 'limits'] },
  { title: 'Liste der offenen Bestellungen', story: 'Als Einkäufer möchte ich eine Liste der offenen Bestellungen sehen, damit ich keine vergesse.', not: ['wrong_input', 'outside_fails', 'limits', 'dates_languages', ...ONLY_SHOWS] },
  { title: 'Termin verschieben', story: 'Als Patientin möchte ich meinen Termin bis 24 Stunden vorher verschieben, damit ich nicht anrufen muss.', not: ['nothing_yet', 'wrong_input', 'outside_fails'] },
  { title: 'Datei hochladen', story: 'Als Mitarbeiter möchte ich eine Datei mit höchstens 10 MB hochladen, damit andere sie lesen.', not: ['nothing_yet', 'outside_fails', 'dates_languages'] },
  { title: 'Nächtlicher Abgleich', story: 'Als System möchte ich die Kundendaten jede Nacht mit dem ERP abgleichen, damit beide gleich sind.', criteria: ['WENN der Import endet, MUSS das System die Zahl der geänderten Kunden speichern'], not: ['nothing_yet', 'limits', ...RUNS_ALONE] },
  { title: 'Passwort ändern', story: 'Als Nutzerin möchte ich mein Passwort ändern, damit mein Konto sicher bleibt.', not: ['nothing_yet', 'outside_fails', 'limits', 'dates_languages'] },
  { title: 'Bestand anzeigen', story: 'Als Verkäufer möchte ich den Bestand eines Artikels sehen, damit ich Auskunft geben kann.', not: ['nothing_yet', 'wrong_input', 'outside_fails', 'dates_languages', ...ONLY_SHOWS] },
  { title: 'Mahnung senden', story: 'Als Buchhalter möchte ich nach 30 Tagen eine Mahnung per E-Mail senden, damit der Kunde zahlt.', not: ['nothing_yet'] },
  { title: 'Kommentar löschen', story: 'Als Verfasserin möchte ich meinen Kommentar löschen, damit ein Fehler nicht stehen bleibt.', not: ['nothing_yet', 'wrong_input', 'outside_fails', 'limits', 'dates_languages'] },
  { title: 'Umsatz im Monat', story: 'Als Geschäftsführer möchte ich den Umsatz jedes Monats in einer Tabelle sehen, damit ich früh reagiere.', not: ['wrong_input', 'outside_fails', 'limits', ...ONLY_SHOWS] },
  // ---- French ----
  { title: 'Approuver une facture', story: 'En tant qu’approbateur, je veux approuver une facture, afin qu’elle soit payée à temps.', not: ['nothing_yet', 'wrong_input', 'outside_fails', 'limits'] },
  { title: 'Rechercher un client', story: 'En tant que vendeur, je veux rechercher un client par son nom, afin de le trouver vite.', not: ['outside_fails', 'limits', 'dates_languages', ...ONLY_SHOWS] },
  { title: 'Annuler une commande', story: 'En tant que client, je veux annuler une commande avant son envoi, afin de ne pas la payer.', not: ['nothing_yet', 'wrong_input', 'outside_fails', 'dates_languages'] },
  { title: 'Rappel par courriel', story: 'En tant que patient, je veux un courriel 24 heures avant mon rendez-vous, afin de ne pas l’oublier.', not: ['nothing_yet', 'wrong_input', 'two_at_once', 'taken_back'] },
  { title: 'Ajouter une photo', story: 'En tant que technicien, je veux ajouter une photo au rapport, afin que le bureau voie les dégâts.', not: ['nothing_yet', 'outside_fails', 'limits', 'dates_languages'] },
  { title: 'Synchronisation des stocks', story: 'En tant que système, je veux synchroniser les stocks toutes les heures avec le fournisseur, afin que les quantités soient justes.', not: ['nothing_yet', 'limits', ...RUNS_ALONE] },
  { title: 'Tableau de bord des ventes', story: 'En tant que directrice, je veux un tableau de bord des ventes du mois, afin de réagir tôt.', not: ['wrong_input', 'outside_fails', 'limits', ...ONLY_SHOWS] },
  { title: 'Modifier un prix', story: 'En tant que gérant, je veux modifier le prix d’un produit, afin de suivre le marché.', not: ['nothing_yet', 'outside_fails', 'limits'] },
  { title: 'Supprimer un compte', story: 'En tant qu’administrateur, je veux supprimer un compte, afin que la personne perde son accès.', not: ['nothing_yet', 'wrong_input', 'outside_fails', 'limits', 'dates_languages'] },
  { title: 'Saisir ses heures', story: 'En tant qu’employé, je veux saisir mes heures de la semaine, afin d’être payé.', not: ['nothing_yet', 'outside_fails'] },
];
