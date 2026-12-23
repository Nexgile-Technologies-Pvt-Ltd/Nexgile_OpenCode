/**
 * RPL-9: the usual points of closing an old system (docs/specs/close-old-system.md), in each language a project can write
 * in: the name of each, and what has to be done, which the work item of the point says. Pure and browser-safe.
 */
import type { SpecLanguage } from './ears-languages.ts';

export const CLOSING_TEMPLATE_KINDS = ['data_keep', 'data_delete', 'account', 'job', 'interface', 'certificate', 'licence', 'monitoring', 'document', 'test_system'] as const;
export type ClosingTemplateKind = (typeof CLOSING_TEMPLATE_KINDS)[number];

export interface ClosingTexts {
  points: Record<ClosingTemplateKind, { name: string; todo: string }>;
  /** The title of a point's work item. */
  item: (system: string, point: string) => string;
  /** What is kept of a point in its work item, before the text it stands for. */
  unknown: string;
  otherSide: string;
  why: string;
  where: string;
  readers: string;
  /** Of an interface, from its sheet. */
  contract: string;
  contractEnd: string;
  costs: string;
  /** Nobody on the other side is named. */
  nobodyThere: string;
  keep: (years: number) => string;
  /** The later dates of data that is kept. */
  readSample: (point: string) => string;
  delete: (point: string) => string;
}

export const CLOSING_TEXTS: Record<SpecLanguage, ClosingTexts> = {
  en: {
    points: {
      data_keep: { name: 'Data that must be kept', todo: 'Say for each kind of data how long it is kept, why, where, and who can read it. Proof: somebody read a sample from the archive.' },
      data_delete: { name: 'Data to delete', todo: 'Delete it, in the backups too. Proof: the record of the deletion, or who saw that it is gone.' },
      account: { name: 'Accounts and keys', todo: 'Close the accounts of people and programs in the old system, and take back its keys and passwords.' },
      job: { name: 'Jobs that run by themselves', todo: 'Switch off nightly runs, reports and clean-ups, and say what does the work of each now.' },
      interface: { name: 'Interfaces to other systems', todo: 'Tell the people of the other side, and switch the connection off on both sides.' },
      certificate: { name: 'Certificates and addresses', todo: 'Let certificates and domains end, or send their address on to the new system.' },
      licence: { name: 'Licences and contracts', todo: 'End hosting, software and maintenance in time.' },
      monitoring: { name: 'Monitoring and backups', todo: 'Switch off what watches the old system, so that nobody is called at night for it.' },
      document: { name: 'Documents and links', todo: 'Mark what describes the old system, and change what links to it.' },
      test_system: { name: 'Test and training systems', todo: 'They often hold copies of real data: delete them with their databases.' },
    },
    item: (system, point) => `Close ${system}: ${point}`,
    unknown: 'Nobody knows yet',
    otherSide: 'The other side',
    why: 'Why it is kept',
    where: 'Where',
    readers: 'Who can read it',
    contract: 'Contract',
    contractEnd: 'The contract ends',
    costs: 'Costs',
    nobodyThere: 'Whom to tell on the other side.',
    keep: (years) => (years === 1 ? 'Keep for 1 year' : `Keep for ${years} years`),
    readSample: (point) => `Read a sample from the archive: ${point}`,
    delete: (point) => `Delete: ${point}`,
  },
  de: {
    points: {
      data_keep: { name: 'Daten, die bleiben müssen', todo: 'Für jede Art von Daten festhalten, wie lange sie bleiben, warum, wo, und wer sie lesen kann. Nachweis: Jemand hat eine Stichprobe aus dem Archiv gelesen.' },
      data_delete: { name: 'Daten, die gelöscht werden', todo: 'Löschen, auch in den Sicherungen. Nachweis: das Protokoll der Löschung, oder wer gesehen hat, dass sie weg sind.' },
      account: { name: 'Konten und Schlüssel', todo: 'Die Konten von Menschen und Programmen im alten System schließen, seine Schlüssel und Passwörter zurückziehen.' },
      job: { name: 'Jobs, die von selbst laufen', todo: 'Nächtliche Läufe, Berichte und Aufräumjobs abschalten und festhalten, was ihre Arbeit jetzt macht.' },
      interface: { name: 'Schnittstellen zu anderen Systemen', todo: 'Der anderen Seite Bescheid geben und die Verbindung auf beiden Seiten abschalten.' },
      certificate: { name: 'Zertifikate und Adressen', todo: 'Zertifikate und Domains auslaufen lassen, oder ihre Adresse auf das neue System umleiten.' },
      licence: { name: 'Lizenzen und Verträge', todo: 'Hosting, Software und Wartung rechtzeitig kündigen.' },
      monitoring: { name: 'Überwachung und Sicherungen', todo: 'Abschalten, was das alte System überwacht, damit nachts niemand seinetwegen angerufen wird.' },
      document: { name: 'Dokumente und Links', todo: 'Kennzeichnen, was das alte System beschreibt, und ändern, was darauf verweist.' },
      test_system: { name: 'Test- und Schulungssysteme', todo: 'Sie enthalten oft Kopien echter Daten: mit ihren Datenbanken löschen.' },
    },
    item: (system, point) => `${system} schließen: ${point}`,
    unknown: 'Noch weiß es niemand',
    otherSide: 'Die andere Seite',
    why: 'Warum sie bleiben',
    where: 'Wo',
    readers: 'Wer sie lesen kann',
    contract: 'Vertrag',
    contractEnd: 'Der Vertrag endet',
    costs: 'Kosten',
    nobodyThere: 'Wer auf der anderen Seite Bescheid bekommt.',
    keep: (years) => (years === 1 ? '1 Jahr aufbewahren' : `${years} Jahre aufbewahren`),
    readSample: (point) => `Eine Stichprobe aus dem Archiv lesen: ${point}`,
    delete: (point) => `Löschen: ${point}`,
  },
  fr: {
    points: {
      data_keep: { name: 'Données à conserver', todo: 'Dire pour chaque type de données combien de temps il est conservé, pourquoi, où, et qui peut le lire. Preuve : quelqu’un a lu un échantillon de l’archive.' },
      data_delete: { name: 'Données à supprimer', todo: 'Les supprimer, dans les sauvegardes aussi. Preuve : le procès-verbal de la suppression, ou qui a vu qu’elles ont disparu.' },
      account: { name: 'Comptes et clés', todo: 'Fermer les comptes des personnes et des programmes dans l’ancien système, et retirer ses clés et mots de passe.' },
      job: { name: 'Tâches qui tournent seules', todo: 'Arrêter les traitements de nuit, les rapports et les nettoyages, et dire ce qui fait leur travail maintenant.' },
      interface: { name: 'Interfaces avec d’autres systèmes', todo: 'Prévenir l’autre partie, et couper la connexion des deux côtés.' },
      certificate: { name: 'Certificats et adresses', todo: 'Laisser expirer les certificats et les domaines, ou renvoyer leur adresse vers le nouveau système.' },
      licence: { name: 'Licences et contrats', todo: 'Résilier à temps l’hébergement, les logiciels et la maintenance.' },
      monitoring: { name: 'Surveillance et sauvegardes', todo: 'Arrêter ce qui surveille l’ancien système, pour que personne ne soit appelé la nuit pour lui.' },
      document: { name: 'Documents et liens', todo: 'Signaler ce qui décrit l’ancien système, et changer ce qui y renvoie.' },
      test_system: { name: 'Systèmes de test et de formation', todo: 'Ils contiennent souvent des copies de données réelles : les supprimer avec leurs bases de données.' },
    },
    item: (system, point) => `Fermer ${system} : ${point}`,
    unknown: 'Personne ne le sait encore',
    otherSide: 'L’autre partie',
    why: 'Pourquoi elles sont conservées',
    where: 'Où',
    readers: 'Qui peut les lire',
    contract: 'Contrat',
    contractEnd: 'Fin du contrat',
    costs: 'Coûts',
    nobodyThere: 'Qui prévenir de l’autre côté.',
    keep: (years) => (years === 1 ? 'À conserver 1 an' : `À conserver ${years} ans`),
    readSample: (point) => `Lire un échantillon de l’archive : ${point}`,
    delete: (point) => `Supprimer : ${point}`,
  },
};

/** The same day so many years later; the 29th of February becomes the 28th where a year has none. */
export function yearsLater(day: string, years: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y + years, m - 1, d));
  if (at.getUTCMonth() !== m - 1) at.setUTCDate(0);
  return at.toISOString().slice(0, 10);
}

/** The next day a date comes back, after `today`: every so many years, counted from the day it was due. */
export function nextDue(due: string, everyYears: number, today: string): string {
  let n = 1;
  while (yearsLater(due, n * everyYears) <= today) n++;
  return yearsLater(due, n * everyYears);
}
