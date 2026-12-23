/**
 * IMP-11: what is written for retiring a feature (docs/specs/features.md), in each language a project can write in: the
 * spec that holds the work, and the work item for each part the feature leaves behind. Pure and browser-safe.
 */
import type { SpecLanguage } from './ears-languages.ts';

export type RetirementPartKind = 'code' | 'flags' | 'data' | 'documentation' | 'tests' | 'contracts';

export interface RetirementTexts {
  /** The name of the spec. */
  spec: (feature: string) => string;
  reason: string;
  day: string;
  replacedBy: string;
  touched: string;
  told: string;
  /** The title of a part's work item, and what has to be done. */
  parts: Record<RetirementPartKind, { item: (feature: string) => string; todo: string }>;
}

export const RETIREMENT_TEXTS: Record<SpecLanguage, RetirementTexts> = {
  en: {
    spec: (feature) => `Retire ${feature}`,
    reason: 'Why',
    day: 'Retired on',
    replacedBy: 'Replaced by',
    touched: 'Who is touched',
    told: 'How they are told',
    parts: {
      code: { item: (f) => `Remove the code of ${f}`, todo: 'Remove the code that nothing else uses. The page of the feature lists what is left of it until it is gone.' },
      flags: { item: (f) => `Remove the flags and settings of ${f}`, todo: 'Remove feature flags, settings, permissions and scheduled jobs that only this feature uses.' },
      data: { item: (f) => `Decide about the data of ${f}`, todo: 'Say for each kind of data whether it is kept and for how long, moved, or deleted, in the backups too.' },
      documentation: { item: (f) => `Remove ${f} from the documentation`, todo: 'Change help pages, training material and links that describe the feature, and say what to use now.' },
      tests: { item: (f) => `Remove the tests of ${f}`, todo: 'Remove the automatic tests of the feature, and set its test cases to Deprecated.' },
      contracts: { item: (f) => `End the interfaces of ${f}`, todo: 'Mark the operations, events and messages as ended in their contracts, and tell the teams and customers who call them.' },
    },
  },
  de: {
    spec: (feature) => `${feature} abschaffen`,
    reason: 'Warum',
    day: 'Abgeschafft am',
    replacedBy: 'Ersetzt durch',
    touched: 'Wen es betrifft',
    told: 'Wie sie es erfahren',
    parts: {
      code: { item: (f) => `Code entfernen: ${f}`, todo: 'Entfernen Sie den Code, den nichts anderes nutzt. Die Seite der Funktion zeigt, was noch da ist, bis alles weg ist.' },
      flags: { item: (f) => `Schalter und Einstellungen entfernen: ${f}`, todo: 'Entfernen Sie Feature-Flags, Einstellungen, Berechtigungen und geplante Jobs, die nur diese Funktion nutzt.' },
      data: { item: (f) => `Über die Daten entscheiden: ${f}`, todo: 'Legen Sie für jede Art von Daten fest, ob sie bleibt und wie lange, umzieht oder gelöscht wird, auch in den Sicherungen.' },
      documentation: { item: (f) => `Aus der Dokumentation entfernen: ${f}`, todo: 'Ändern Sie Hilfeseiten, Schulungsunterlagen und Links, die die Funktion beschreiben, und schreiben Sie, was jetzt zu nutzen ist.' },
      tests: { item: (f) => `Tests entfernen: ${f}`, todo: 'Entfernen Sie die automatischen Tests der Funktion, und setzen Sie ihre Testfälle auf „Deprecated“.' },
      contracts: { item: (f) => `Schnittstellen beenden: ${f}`, todo: 'Kennzeichnen Sie Operationen, Ereignisse und Nachrichten in ihren Verträgen als beendet, und sagen Sie es den Teams und Kunden, die sie aufrufen.' },
    },
  },
  fr: {
    spec: (feature) => `Retirer ${feature}`,
    reason: 'Pourquoi',
    day: 'Retirée le',
    replacedBy: 'Remplacée par',
    touched: 'Qui est concerné',
    told: 'Comment ces personnes sont prévenues',
    parts: {
      code: { item: (f) => `Supprimer le code : ${f}`, todo: "Supprimez le code que rien d'autre n'utilise. La page de la fonctionnalité liste ce qui reste jusqu'à ce que tout ait disparu." },
      flags: { item: (f) => `Supprimer les indicateurs et réglages : ${f}`, todo: 'Supprimez les indicateurs de fonctionnalité, réglages, permissions et tâches planifiées que seule cette fonctionnalité utilise.' },
      data: { item: (f) => `Décider du sort des données : ${f}`, todo: 'Indiquez pour chaque type de données si elles sont gardées et combien de temps, déplacées ou supprimées, sauvegardes comprises.' },
      documentation: { item: (f) => `Retirer de la documentation : ${f}`, todo: "Modifiez les pages d'aide, supports de formation et liens qui décrivent la fonctionnalité, et dites quoi utiliser maintenant." },
      tests: { item: (f) => `Supprimer les tests : ${f}`, todo: 'Supprimez les tests automatiques de la fonctionnalité et passez ses cas de test à « Deprecated ».' },
      contracts: { item: (f) => `Mettre fin aux interfaces : ${f}`, todo: 'Marquez les opérations, événements et messages comme terminés dans leurs contrats, et prévenez les équipes et clients qui les appellent.' },
    },
  },
};
