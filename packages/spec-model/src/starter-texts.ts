/**
 * LNG-3: the words of a spec's starting texts, in each language a project can write in (`ears-languages.ts` has the
 * headings and patterns that the checks read). `starter-documents.ts` and the builders it calls put them together, so
 * every language has the same documents with the same sections. A new language needs an entry here; the type names
 * what it holds, and a test compares the sections of every document with the English ones.
 *
 * What a program reads stays as it is in every language: the keys of `tasks.md` (`_Requirements:_`, `_Depends:_`), the
 * file names, and the column names of a data migration's tables (`data-migration.ts`).
 */
import { EARS_LANGUAGES, type EarsPart, type SpecLanguage } from './ears-languages.ts';

/** A heading with the hint under it. */
export type StarterSection = readonly [heading: string, hint: string];

/** The sections of a feature's page, in the order of our template (DPH-2). */
export const FEATURE_PAGE_SECTIONS = ['overview', 'words', 'requirements', 'rules', 'outside'] as const;
export type FeaturePageSection = (typeof FEATURE_PAGE_SECTIONS)[number];

/** A feature nobody has, to show what a template looks like once somebody wrote it. */
export interface MadeUpFeature {
  title: string;
  /** What stands in the place of the guidance of each section that is not made of requirements. */
  texts: Readonly<Record<Exclude<FeaturePageSection, 'requirements'>, string>>;
  requirement: string;
  /** The parts of the user story, in the order they are written. */
  story: readonly [role: string, capability: string, benefit: string];
  parts: Readonly<Record<EarsPart, string>>;
}

export interface StarterTexts {
  requirements: {
    /** The introduction's hint, given the feature's name. */
    introduction: (name: string) => string;
    /** What the Terminology section starts with (GRN-9); the checks list the placeholders until they are filled in. */
    terminology: string;
    /** What the Behaviour and rules section starts with (GRN-9). */
    behaviourRules: string;
  };
  design: {
    title: string;
    /** The usual design's sections. */
    sections: readonly string[];
    /** A High-Level or Low-Level design: the line that says so, and its sections. */
    'high-level': { level: string; sections: readonly StarterSection[] };
    'low-level': { level: string; sections: readonly StarterSection[] };
  };
  tasks: { title: string; note: string };
  /** A feature document: its five sections with the line of guidance under each, and the name of one without a title. */
  feature: { untitled: string; sections: readonly StarterSection[] };
  /**
   * DPH-2: the page of a feature as its template has it (`feature-template.ts`): what stands under each of its five
   * sections in this order, {@link FEATURE_PAGE_SECTIONS}, and a made-up feature that the settings show it with.
   */
  featurePage: { sections: Readonly<Record<FeaturePageSection, StarterSection>>; madeUp: MadeUpFeature };
  bugfix: {
    summary: StarterSection;
    steps: string;
    step: string;
    current: string;
    /** The parts of the expected behaviour's criterion. */
    expected: { trigger: string; response: string };
    unchanged: string;
    rootCause: string;
  };
  fixDesign: { title: string; sections: readonly StarterSection[]; testPlan: string; tests: readonly [string, string] };
  fixTasks: { reproduce: string; steps: string; fix: string; guard: string; run: string };
  migration: {
    introduction: string;
    term: string;
    moves: { heading: string; columns: readonly [string, string, string]; row: readonly [string, string, string] };
    history: StarterSection;
    cleaning: {
      title: string;
      story: string;
      /** The system the criteria are about, as the event pattern names it. */
      system: string;
      list: string;
      wrong: string;
      report: string;
    };
    rules: string;
    checks: { heading: string; note: string; row: readonly [string, string, string, string, string] };
    personalData: StarterSection;
    signs: { heading: string; columns: readonly [string, string]; row: readonly [string, string] };
    design: {
      overview: StarterSection;
      mapping: { heading: string; note: string; row: readonly [string, string, string, string, string, string] };
      sections: readonly StarterSection[];
    };
    tasks: { take: string; move: string; clean: string; count: string; checks: string; rehearse: string; cutOver: string };
  };
}

export const STARTER_TEXTS: Readonly<Record<SpecLanguage, StarterTexts>> = {
  en: {
    requirements: {
      introduction: (name) => `<What ${name} is, who it is for and why it is needed.>`,
      terminology: '- **<term>**: <what it means in this feature, where a reader could take it another way>',
      behaviourRules: '<How the requirements behave together: defaults, limits, order and the edge cases that apply across them.>',
    },
    design: {
      title: 'Design Document',
      sections: ['Overview', 'Architecture', 'Components and Interfaces', 'Data Models', 'Error Handling', 'Testing Strategy'],
      'high-level': {
        level: '_Level: High-Level Design_',
        sections: [
          ['Overview', '<What is being built and the approach in a few sentences.>'],
          ['Architecture', '<Main parts and how they fit together. A mermaid diagram helps.>'],
          ['Components', '<Each component: responsibility and what it talks to.>'],
          ['Data Flow', '<How data moves through the system for the main scenarios.>'],
          ['Key Decisions', '<Choices made, alternatives and trade-offs.>'],
          ['Risks and Non-Functional Requirements', '<Performance, security, scalability and how they are met.>'],
        ],
      },
      'low-level': {
        level: '_Level: Low-Level Design_',
        sections: [
          ['Overview', '<What is being built and the approach in a few sentences.>'],
          ['Modules and Files', '<Every file to add or change, and what changes in it.>'],
          ['Interfaces', '<Function, class, API and event signatures with their types.>'],
          ['Data Models', '<Types, schemas, tables and their fields.>'],
          ['Algorithms and Logic', '<Step-by-step logic for the non-trivial parts.>'],
          ['Error Handling', '<Each failure, how it is detected and what the user sees.>'],
          ['Testing Strategy', '<Unit, integration and end-to-end tests to write.>'],
        ],
      },
    },
    tasks: {
      title: 'Implementation Plan',
      note: '<!-- Numbered checkbox tasks with sub-tasks and requirement references, e.g. "- [ ] 1. Set up …" then "  - [ ] 1.1 …" and "_Requirements: 1.1_" -->',
    },
    feature: {
      untitled: 'Untitled feature',
      sections: [
        ['Overview', '_What the feature is for, who uses it and where it starts. Write it so that someone who was not in the room could build the feature as it works today._'],
        ['Terminology', '_The words this feature uses, and what each one means here._'],
        ['Requirements', '_What the feature does today, one requirement a line. Each finished spec that changes the feature adds or changes lines here._'],
        ['Behaviour and rules', '_How it behaves in each case: limits, errors, who may do what, and what happens at the edges._'],
        ['Out of scope', '_What the feature deliberately does not do._'],
      ],
    },
    featurePage: {
      sections: {
        overview: ['Overview', '_Who uses it, what for, and where it starts._'],
        words: ['Words', '_Terms that a reader could take another way._'],
        requirements: ['Requirements', '_One part like the one below for each thing that somebody can do here. Its number never changes._'],
        rules: ['Rules', '_Limits, amounts, times and rights that hold for all of them._'],
        outside: ['Not part of this', '_What a reader might expect and will not find._'],
      },
      madeUp: {
        title: 'Return an order',
        texts: {
          overview: 'A customer who does not want to keep something sends it back. It starts on the page of the order, with **Return something**.',
          words: '- **Return time**: the days after the delivery in which a customer can send something back.',
          rules: '- The return time is 30 days.\n- A return that weighs up to 5 kg costs the customer nothing.',
          outside: '- Another size or colour instead: that is a new order.',
        },
        requirement: 'Ask for a return',
        story: ['customer', 'to send back one item of my order', 'I pay only for what I keep'],
        parts: {
          trigger: 'a customer asks for a return 30 days or less after the delivery',
          state: 'a return is on its way',
          condition: 'the return time is over',
          feature: 'the order was a gift',
          system: 'shop',
          response: 'show a label with the address of the warehouse',
        },
      },
    },
    bugfix: {
      summary: ['Summary', '<Describe the bug in one or two sentences.>'],
      steps: 'Steps to Reproduce',
      step: '<What is done in this step>',
      current: '<What happens today, with exact steps to reproduce, the environment, and any error output.>',
      expected: { trigger: '<the steps above are followed>', response: '<correct response>' },
      unchanged: '<Behaviour that must keep working exactly as it does now, so the fix does not cause regressions.>',
      rootCause: '<Why the bug happens: the file and function, and the faulty logic or assumption.>',
    },
    fixDesign: {
      title: 'Fix Design',
      sections: [
        ['Root Cause Analysis', '<Confirmed cause, with the code path that produces the current behaviour.>'],
        ['Fix Approach', '<The change, the files and functions it touches, and why it fixes the cause rather than the symptom.>'],
        ['Alternatives Considered', '<Other fixes and why they were not chosen.>'],
        ['Regression Risk', '<What else uses this code, and how the Unchanged Behaviour stays intact.>'],
      ],
      testPlan: 'Test Plan',
      tests: ['A test that reproduces the bug and fails before the fix', 'Tests that guard each item of Unchanged Behaviour'],
    },
    fixTasks: {
      reproduce: 'Write a failing test that reproduces the bug',
      steps: 'Follow the Steps to Reproduce in bugfix.md',
      fix: 'Fix the root cause',
      guard: 'Add tests that guard the Unchanged Behaviour',
      run: 'Run the full test suite and confirm the expected behaviour',
    },
    migration: {
      introduction: '<Which data moves from which old system to which new one, and why now.>',
      term: '- **<term>**: <what it means in the old system, and in the new one>',
      moves: { heading: 'What moves and what does not', columns: ['Old table or file', 'Moves', 'Reason'], row: ['<old table>', '<yes, in part or no>', '<why>'] },
      history: ['History and cut-off date', '<The day from which the new system holds the truth, how many years of history move, and how records changed after that day reach the new system.>'],
      cleaning: {
        title: 'Cleaning rules',
        story: 'As a person who answers for the old data, I want wrong records corrected by rules we have signed, so that the new system starts with data we can trust.',
        system: 'migration',
        list: ', and list the record.',
        wrong: 'IF a record is wrong and no other rule corrects it THEN THE migration SHALL leave it out and list it for the person who answers for it.',
        report: 'WHEN a run ends THEN THE migration SHALL report the number of records each rule corrected and the number left out, zero included.',
      },
      rules: '<The order in which the cleaning rules apply, and what happens to a record more than one of them fits.>',
      checks: {
        heading: 'Checks that must hold',
        note: '_One row for each count or sum that must be the same in both systems. A rehearsal is compared with these rows. Keep the column names._',
        row: ['<number of customers>', '<what is counted or summed in the old system>', '<what is counted or summed in the new system>', '<0>', '<why a difference is allowed>'],
      },
      personalData: ['Personal data and deletion', '<Which personal data moves, on what legal ground, what is deleted instead of moved, and when the copies made for rehearsals are deleted.>'],
      signs: { heading: 'Who signs', columns: ['Who', 'Signs for'], row: ['<who answers for these tables>', '<the tables, cleaning rules and checks>'] },
      design: {
        overview: ['Overview', '<How the data gets from the old system to the new one: the tools, the copies in between, and who runs it.>'],
        mapping: {
          heading: 'Mapping',
          note: '_One row for each field. Type is the old type, an arrow and the new type, with “required” for a new field that may not be empty. An old field that does not move has no new field and a Rule that says why. Keep the column names._',
          row: ['<old_table.field>', '<new_table.field>', '<varchar(100) → varchar(120), required>', '<how the value is made>', '<old value → new value>', '<what is wrong today, and what happens to it>'],
        },
        sections: [
          ['Order of the run', '<Which tables are loaded first, what runs in batches, and how a run that stopped is started again without moving a record twice.>'],
          ['Rehearsals', '<On which copy a rehearsal runs, how long it may take, and who enters its values on this spec.>'],
          ['Cut-over and the way back', '<The steps of the change of systems, the point after which there is no way back, and how to go back before it.>'],
        ],
      },
      tasks: {
        take: 'Take the old data as of the cut-off date',
        move: 'Move each table by the mapping of the design',
        clean: 'Apply the cleaning rules',
        count: 'Count what each rule corrected and left out',
        checks: 'Work out both values of every check that must hold',
        rehearse: 'Rehearse on a copy, and enter the rehearsal on this spec',
        cutOver: 'Prepare the cut-over and the way back',
      },
    },
  },

  de: {
    requirements: {
      introduction: (name) => `<Was ${name} ist, für wen es gedacht ist und warum es gebraucht wird.>`,
      terminology: '- **<Begriff>**: <was er in dieser Funktion bedeutet, wo er auch anders verstanden werden könnte>',
      behaviourRules: '<Wie die Anforderungen zusammenwirken: Standardwerte, Grenzen, Reihenfolge und die Grenzfälle, die für alle gelten.>',
    },
    design: {
      title: 'Designdokument',
      sections: ['Überblick', 'Architektur', 'Komponenten und Schnittstellen', 'Datenmodelle', 'Fehlerbehandlung', 'Teststrategie'],
      'high-level': {
        level: '_Ebene: Grobentwurf_',
        sections: [
          ['Überblick', '<Was gebaut wird und der Ansatz in wenigen Sätzen.>'],
          ['Architektur', '<Die wichtigsten Teile und wie sie zusammenspielen. Ein Mermaid-Diagramm hilft.>'],
          ['Komponenten', '<Jede Komponente: ihre Aufgabe und womit sie spricht.>'],
          ['Datenfluss', '<Wie Daten in den wichtigsten Abläufen durch das System gehen.>'],
          ['Wichtige Entscheidungen', '<Getroffene Entscheidungen, Alternativen und Abwägungen.>'],
          ['Risiken und nichtfunktionale Anforderungen', '<Leistung, Sicherheit und Skalierbarkeit, und wie sie erreicht werden.>'],
        ],
      },
      'low-level': {
        level: '_Ebene: Feinentwurf_',
        sections: [
          ['Überblick', '<Was gebaut wird und der Ansatz in wenigen Sätzen.>'],
          ['Module und Dateien', '<Jede Datei, die dazukommt oder sich ändert, und was sich darin ändert.>'],
          ['Schnittstellen', '<Signaturen von Funktionen, Klassen, APIs und Ereignissen mit ihren Typen.>'],
          ['Datenmodelle', '<Typen, Schemas, Tabellen und ihre Felder.>'],
          ['Algorithmen und Logik', '<Die Logik der schwierigeren Teile, Schritt für Schritt.>'],
          ['Fehlerbehandlung', '<Jeder Fehler, woran er erkannt wird und was der Benutzer sieht.>'],
          ['Teststrategie', '<Die Unit-, Integrations- und End-to-End-Tests, die geschrieben werden.>'],
        ],
      },
    },
    tasks: {
      title: 'Umsetzungsplan',
      note: '<!-- Nummerierte Aufgaben zum Abhaken mit Teilaufgaben und Verweisen auf Anforderungen, z. B. "- [ ] 1. … einrichten", dann "  - [ ] 1.1 …" und "_Requirements: 1.1_" -->',
    },
    feature: {
      untitled: 'Funktion ohne Titel',
      sections: [
        ['Überblick', '_Wofür die Funktion da ist, wer sie benutzt und wo sie beginnt. So geschrieben, dass jemand, der nicht dabei war, die Funktion bauen könnte, wie sie heute arbeitet._'],
        ['Begriffe', '_Die Wörter, die diese Funktion benutzt, und was jedes hier bedeutet._'],
        ['Anforderungen', '_Was die Funktion heute tut, eine Anforderung je Zeile. Jede fertige Spec, die die Funktion ändert, ergänzt oder ändert hier Zeilen._'],
        ['Verhalten und Regeln', '_Wie sie sich in jedem Fall verhält: Grenzen, Fehler, wer was darf, und was in Grenzfällen geschieht._'],
        ['Nicht im Umfang', '_Was die Funktion bewusst nicht tut._'],
      ],
    },
    featurePage: {
      sections: {
        overview: ['Überblick', '_Wer sie benutzt, wofür, und wo sie beginnt._'],
        words: ['Begriffe', '_Wörter, die jemand anders verstehen könnte._'],
        requirements: ['Anforderungen', '_Für jede Sache, die jemand hier tun kann, ein Teil wie der folgende. Seine Nummer ändert sich nie._'],
        rules: ['Regeln', '_Grenzen, Beträge, Zeiten und Rechte, die für alle gelten._'],
        outside: ['Gehört nicht dazu', '_Was jemand erwarten könnte und hier nicht findet._'],
      },
      madeUp: {
        title: 'Bestellung zurückgeben',
        texts: {
          overview: 'Eine Kundin, die etwas nicht behalten will, schickt es zurück. Das beginnt auf der Seite der Bestellung mit **Etwas zurückgeben**.',
          words: '- **Rückgabefrist**: die Tage nach der Lieferung, in denen eine Kundin etwas zurückgeben kann.',
          rules: '- Die Rückgabefrist beträgt 30 Tage.\n- Eine Rückgabe bis 5 kg kostet die Kundin nichts.',
          outside: '- Eine andere Größe oder Farbe stattdessen: Das ist eine neue Bestellung.',
        },
        requirement: 'Rückgabe anmelden',
        story: ['Kundin', 'einen Artikel meiner Bestellung zurückgeben', 'ich nur bezahle, was ich behalte'],
        parts: {
          trigger: 'eine Kundin höchstens 30 Tage nach der Lieferung eine Rückgabe anmeldet',
          state: 'eine Rückgabe unterwegs ist',
          condition: 'die Rückgabefrist vorbei ist',
          feature: 'die Bestellung ein Geschenk war',
          system: 'der Shop',
          response: 'einen Aufkleber mit der Adresse des Lagers anzeigen',
        },
      },
    },
    bugfix: {
      summary: ['Zusammenfassung', '<Den Fehler in ein oder zwei Sätzen beschreiben.>'],
      steps: 'Schritte zum Nachstellen',
      step: '<Was in diesem Schritt getan wird>',
      current: '<Was heute passiert, mit den genauen Schritten zum Nachstellen, der Umgebung und allen Fehlermeldungen.>',
      expected: { trigger: '<die Schritte oben ausgeführt werden>', response: '<richtige Reaktion>' },
      unchanged: '<Verhalten, das genau so bleiben muss wie heute, damit die Korrektur nichts anderes kaputt macht.>',
      rootCause: '<Warum der Fehler auftritt: die Datei und die Funktion, und die falsche Logik oder Annahme.>',
    },
    fixDesign: {
      title: 'Korrekturentwurf',
      sections: [
        ['Ursachenanalyse', '<Die bestätigte Ursache mit dem Codepfad, der das aktuelle Verhalten erzeugt.>'],
        ['Lösungsansatz', '<Die Änderung, die betroffenen Dateien und Funktionen, und warum sie die Ursache behebt und nicht das Symptom.>'],
        ['Geprüfte Alternativen', '<Andere Lösungen und warum sie nicht gewählt wurden.>'],
        ['Regressionsrisiko', '<Was diesen Code sonst noch nutzt, und wie das unveränderte Verhalten erhalten bleibt.>'],
      ],
      testPlan: 'Testplan',
      tests: ['Ein Test, der den Fehler nachstellt und vor der Korrektur fehlschlägt', 'Tests, die jeden Punkt des unveränderten Verhaltens absichern'],
    },
    fixTasks: {
      reproduce: 'Einen Test schreiben, der den Fehler nachstellt und fehlschlägt',
      steps: 'Den Schritten zum Nachstellen in bugfix.md folgen',
      fix: 'Die Ursache beheben',
      guard: 'Tests hinzufügen, die das unveränderte Verhalten absichern',
      run: 'Alle Tests ausführen und das erwartete Verhalten bestätigen',
    },
    migration: {
      introduction: '<Welche Daten aus welchem alten System in welches neue umziehen, und warum jetzt.>',
      term: '- **<Begriff>**: <was er im alten System bedeutet, und was im neuen>',
      moves: { heading: 'Was umzieht und was nicht', columns: ['Alte Tabelle oder Datei', 'Zieht um', 'Grund'], row: ['<alte Tabelle>', '<ja, teilweise oder nein>', '<warum>'] },
      history: ['Historie und Stichtag', '<Der Tag, ab dem das neue System gilt, wie viele Jahre Historie umziehen, und wie Datensätze ins neue System kommen, die sich nach diesem Tag geändert haben.>'],
      cleaning: {
        title: 'Bereinigungsregeln',
        story: 'Als Verantwortlicher für die alten Daten möchte ich, dass falsche Datensätze nach unterschriebenen Regeln korrigiert werden, damit das neue System mit verlässlichen Daten startet.',
        system: 'die Migration',
        list: ' und den Datensatz auflisten.',
        wrong: 'FALLS ein Datensatz falsch ist und keine andere Regel ihn korrigiert, DANN MUSS die Migration den Datensatz auslassen und für die verantwortliche Person auflisten.',
        report: 'WENN ein Lauf endet, MUSS die Migration für jede Regel die Zahl der korrigierten und die Zahl der ausgelassenen Datensätze melden, auch wenn sie null ist.',
      },
      rules: '<Die Reihenfolge, in der die Bereinigungsregeln gelten, und was mit einem Datensatz geschieht, auf den mehrere passen.>',
      checks: {
        heading: 'Prüfungen, die stimmen müssen',
        note: '_Eine Zeile für jede Anzahl oder Summe, die in beiden Systemen gleich sein muss. Ein Probelauf wird mit diesen Zeilen verglichen. Die Spaltennamen bleiben, wie sie sind._',
        row: ['<Anzahl der Kunden>', '<was im alten System gezählt oder summiert wird>', '<was im neuen System gezählt oder summiert wird>', '<0>', '<warum eine Abweichung erlaubt ist>'],
      },
      personalData: ['Personenbezogene Daten und Löschung', '<Welche personenbezogenen Daten umziehen, auf welcher Rechtsgrundlage, was gelöscht wird statt umzuziehen, und wann die Kopien der Probeläufe gelöscht werden.>'],
      signs: { heading: 'Wer unterschreibt', columns: ['Wer', 'Unterschreibt für'], row: ['<wer für diese Tabellen verantwortlich ist>', '<die Tabellen, Bereinigungsregeln und Prüfungen>'] },
      design: {
        overview: ['Überblick', '<Wie die Daten vom alten ins neue System kommen: die Werkzeuge, die Kopien dazwischen, und wer den Umzug ausführt.>'],
        mapping: {
          heading: 'Zuordnung',
          note: '_Eine Zeile für jedes Feld. Type ist der alte Typ, ein Pfeil und der neue Typ, mit „required“ für ein neues Feld, das nicht leer sein darf. Ein altes Feld, das nicht umzieht, hat kein neues Feld und unter Rule den Grund. Die Spaltennamen bleiben, wie sie sind._',
          row: ['<alte_tabelle.feld>', '<neue_tabelle.feld>', '<varchar(100) → varchar(120), required>', '<wie der Wert entsteht>', '<alter Wert → neuer Wert>', '<was heute falsch ist, und was damit geschieht>'],
        },
        sections: [
          ['Reihenfolge des Laufs', '<Welche Tabellen zuerst geladen werden, was in Blöcken läuft, und wie ein abgebrochener Lauf neu startet, ohne einen Datensatz zweimal zu übertragen.>'],
          ['Probeläufe', '<Auf welcher Kopie ein Probelauf läuft, wie lange er dauern darf, und wer seine Werte in dieser Spec einträgt.>'],
          ['Umstellung und Weg zurück', '<Die Schritte der Umstellung, der Punkt, ab dem es keinen Weg zurück gibt, und wie es davor zurückgeht.>'],
        ],
      },
      tasks: {
        take: 'Die alten Daten zum Stichtag übernehmen',
        move: 'Jede Tabelle nach der Zuordnung im Design übertragen',
        clean: 'Die Bereinigungsregeln anwenden',
        count: 'Zählen, was jede Regel korrigiert und ausgelassen hat',
        checks: 'Beide Werte jeder Prüfung ermitteln, die stimmen muss',
        rehearse: 'Auf einer Kopie proben und den Probelauf in dieser Spec eintragen',
        cutOver: 'Die Umstellung und den Weg zurück vorbereiten',
      },
    },
  },

  fr: {
    requirements: {
      introduction: (name) => `<Ce qu'est ${name}, à qui il s'adresse et pourquoi il est nécessaire.>`,
      terminology: "- **<terme>**: <ce qu'il veut dire dans cette fonctionnalité, là où on pourrait le comprendre autrement>",
      behaviourRules: "<Comment les exigences fonctionnent ensemble : valeurs par défaut, limites, ordre et cas limites communs à toutes.>",
    },
    design: {
      title: 'Document de conception',
      sections: ["Vue d'ensemble", 'Architecture', 'Composants et interfaces', 'Modèles de données', 'Gestion des erreurs', 'Stratégie de test'],
      'high-level': {
        level: '_Niveau : conception générale_',
        sections: [
          ["Vue d'ensemble", "<Ce qui est construit et l'approche en quelques phrases.>"],
          ['Architecture', "<Les parties principales et comment elles s'assemblent. Un diagramme mermaid aide.>"],
          ['Composants', '<Chaque composant : sa responsabilité et avec quoi il communique.>'],
          ['Flux de données', '<Comment les données traversent le système dans les scénarios principaux.>'],
          ['Décisions importantes', '<Les choix faits, les autres options et les compromis.>'],
          ['Risques et exigences non fonctionnelles', '<Performance, sécurité, montée en charge, et comment elles sont assurées.>'],
        ],
      },
      'low-level': {
        level: '_Niveau : conception détaillée_',
        sections: [
          ["Vue d'ensemble", "<Ce qui est construit et l'approche en quelques phrases.>"],
          ['Modules et fichiers', '<Chaque fichier à ajouter ou à modifier, et ce qui y change.>'],
          ['Interfaces', "<Signatures des fonctions, classes, API et événements, avec leurs types.>"],
          ['Modèles de données', '<Types, schémas, tables et leurs champs.>'],
          ['Algorithmes et logique', '<La logique des parties difficiles, étape par étape.>'],
          ['Gestion des erreurs', "<Chaque erreur, comment elle est détectée et ce que voit l'utilisateur.>"],
          ['Stratégie de test', "<Les tests unitaires, d'intégration et de bout en bout à écrire.>"],
        ],
      },
    },
    tasks: {
      title: 'Plan de réalisation',
      note: '<!-- Tâches numérotées à cocher, avec des sous-tâches et des références aux exigences, p. ex. "- [ ] 1. Mettre en place …", puis "  - [ ] 1.1 …" et "_Requirements: 1.1_" -->',
    },
    feature: {
      untitled: 'Fonctionnalité sans titre',
      sections: [
        ["Vue d'ensemble", "_À quoi sert la fonctionnalité, qui l'utilise et où elle commence. Écrit pour que quelqu'un qui n'était pas présent puisse construire la fonctionnalité telle qu'elle marche aujourd'hui._"],
        ['Terminologie', '_Les mots que cette fonctionnalité emploie, et ce que chacun veut dire ici._'],
        ['Exigences', "_Ce que la fonctionnalité fait aujourd'hui, une exigence par ligne. Chaque spec terminée qui change la fonctionnalité ajoute ou modifie des lignes ici._"],
        ['Comportement et règles', '_Comment elle se comporte dans chaque cas : limites, erreurs, qui peut faire quoi, et ce qui se passe aux limites._'],
        ['Hors périmètre', '_Ce que la fonctionnalité ne fait volontairement pas._'],
      ],
    },
    featurePage: {
      sections: {
        overview: ["Vue d'ensemble", "_Qui l'utilise, pour quoi faire, et où elle commence._"],
        words: ['Termes', "_Les mots qu'un lecteur pourrait comprendre autrement._"],
        requirements: ['Exigences', "_Une partie comme celle ci-dessous pour chaque chose que quelqu'un peut faire ici. Son numéro ne change jamais._"],
        rules: ['Règles', '_Les limites, les montants, les délais et les droits qui valent pour toutes._'],
        outside: ["Ce qui n'en fait pas partie", "_Ce qu'un lecteur pourrait attendre et ne trouvera pas ici._"],
      },
      madeUp: {
        title: 'Retourner une commande',
        texts: {
          overview: 'Une cliente qui ne veut pas garder un article le renvoie. Cela commence sur la page de la commande, avec **Retourner un article**.',
          words: '- **Délai de retour** : les jours après la livraison pendant lesquels une cliente peut renvoyer un article.',
          rules: '- Le délai de retour est de 30 jours.\n- Un retour de 5 kg au plus ne coûte rien à la cliente.',
          outside: "- Une autre taille ou une autre couleur à la place : c'est une nouvelle commande.",
        },
        requirement: 'Demander un retour',
        story: ['cliente', 'renvoyer un article de ma commande', 'ne payer que ce que je garde'],
        parts: {
          trigger: 'une cliente demande un retour 30 jours au plus après la livraison',
          state: 'un retour est en route',
          condition: 'le délai de retour est passé',
          feature: 'la commande était un cadeau',
          system: 'la boutique',
          response: "afficher une étiquette avec l'adresse de l'entrepôt",
        },
      },
    },
    bugfix: {
      summary: ['Résumé', '<Décrire le bug en une ou deux phrases.>'],
      steps: 'Étapes pour reproduire',
      step: '<Ce qui est fait à cette étape>',
      current: "<Ce qui se passe aujourd'hui, avec les étapes exactes pour le reproduire, l'environnement et les messages d'erreur.>",
      expected: { trigger: '<les étapes ci-dessus sont suivies>', response: '<bonne réponse>' },
      unchanged: "<Le comportement qui doit rester exactement comme aujourd'hui, pour que la correction ne casse rien d'autre.>",
      rootCause: "<Pourquoi le bug se produit : le fichier et la fonction, et la logique ou l'hypothèse fausse.>",
    },
    fixDesign: {
      title: 'Conception de la correction',
      sections: [
        ['Analyse de la cause', '<La cause confirmée, avec le chemin du code qui produit le comportement actuel.>'],
        ['Approche de la correction', '<Le changement, les fichiers et fonctions touchés, et pourquoi il corrige la cause et non le symptôme.>'],
        ['Autres options examinées', "<Les autres corrections et pourquoi elles n'ont pas été retenues.>"],
        ['Risque de régression', '<Ce qui utilise aussi ce code, et comment le comportement inchangé est préservé.>'],
      ],
      testPlan: 'Plan de test',
      tests: ['Un test qui reproduit le bug et échoue avant la correction', 'Des tests qui protègent chaque point du comportement inchangé'],
    },
    fixTasks: {
      reproduce: 'Écrire un test qui reproduit le bug et échoue',
      steps: 'Suivre les étapes pour reproduire de bugfix.md',
      fix: 'Corriger la cause',
      guard: 'Ajouter des tests qui protègent le comportement inchangé',
      run: 'Lancer tous les tests et confirmer le comportement attendu',
    },
    migration: {
      introduction: '<Quelles données passent de quel ancien système à quel nouveau, et pourquoi maintenant.>',
      term: "- **<terme>**: <ce qu'il veut dire dans l'ancien système, et dans le nouveau>",
      moves: { heading: 'Ce qui est transféré et ce qui ne l\'est pas', columns: ['Ancienne table ou ancien fichier', 'Transféré', 'Raison'], row: ['<ancienne table>', '<oui, en partie ou non>', '<pourquoi>'] },
      history: ['Historique et date de bascule', "<Le jour à partir duquel le nouveau système fait foi, combien d'années d'historique sont transférées, et comment les enregistrements modifiés après ce jour arrivent dans le nouveau système.>"],
      cleaning: {
        title: 'Règles de nettoyage',
        story: 'En tant que responsable des anciennes données, je veux que les enregistrements faux soient corrigés selon des règles signées, afin de démarrer le nouveau système avec des données fiables.',
        system: 'la migration',
        list: " et lister l'enregistrement.",
        wrong: "SI un enregistrement est faux et qu'aucune autre règle ne le corrige, ALORS la migration DOIT l'écarter et le lister pour la personne responsable.",
        report: "QUAND un passage se termine, la migration DOIT indiquer pour chaque règle le nombre d'enregistrements corrigés et le nombre d'enregistrements écartés, même s'il est nul.",
      },
      rules: "<L'ordre dans lequel les règles de nettoyage s'appliquent, et ce qui arrive à un enregistrement concerné par plusieurs d'entre elles.>",
      checks: {
        heading: 'Contrôles à respecter',
        note: "_Une ligne pour chaque nombre ou somme qui doit être identique dans les deux systèmes. Une répétition est comparée à ces lignes. Garder les noms des colonnes._",
        row: ['<nombre de clients>', "<ce qui est compté ou additionné dans l'ancien système>", '<ce qui est compté ou additionné dans le nouveau système>', '<0>', '<pourquoi un écart est permis>'],
      },
      personalData: ['Données personnelles et suppression', '<Quelles données personnelles sont transférées, sur quelle base légale, ce qui est supprimé au lieu d\'être transféré, et quand les copies des répétitions sont supprimées.>'],
      signs: { heading: 'Qui signe', columns: ['Qui', 'Signe pour'], row: ['<qui répond de ces tables>', '<les tables, les règles de nettoyage et les contrôles>'] },
      design: {
        overview: ["Vue d'ensemble", "<Comment les données passent de l'ancien système au nouveau : les outils, les copies intermédiaires, et qui lance le transfert.>"],
        mapping: {
          heading: 'Correspondance',
          note: "_Une ligne par champ. Type est l'ancien type, une flèche et le nouveau type, avec « required » pour un nouveau champ qui ne peut pas être vide. Un ancien champ qui n'est pas transféré n'a pas de nouveau champ, et Rule dit pourquoi. Garder les noms des colonnes._",
          row: ['<ancienne_table.champ>', '<nouvelle_table.champ>', '<varchar(100) → varchar(120), required>', '<comment la valeur est obtenue>', '<ancienne valeur → nouvelle valeur>', "<ce qui est faux aujourd'hui, et ce qu'on en fait>"],
        },
        sections: [
          ['Ordre du passage', '<Quelles tables sont chargées en premier, ce qui passe par lots, et comment relancer un passage arrêté sans transférer deux fois un enregistrement.>'],
          ['Répétitions', '<Sur quelle copie se fait une répétition, combien de temps elle peut durer, et qui saisit ses valeurs dans cette spec.>'],
          ['Bascule et retour en arrière', "<Les étapes de la bascule, le point après lequel on ne peut plus revenir, et comment revenir en arrière avant ce point.>"],
        ],
      },
      tasks: {
        take: 'Prendre les anciennes données à la date de bascule',
        move: 'Transférer chaque table selon la correspondance de la conception',
        clean: 'Appliquer les règles de nettoyage',
        count: 'Compter ce que chaque règle a corrigé et écarté',
        checks: 'Établir les deux valeurs de chaque contrôle à respecter',
        rehearse: 'Répéter sur une copie et saisir la répétition dans cette spec',
        cutOver: 'Préparer la bascule et le retour en arrière',
      },
    },
  },
};

/** Every heading the documents of a spec in `language` start with, as it is written (titles without the spec's name). */
export function starterHeadings(language: SpecLanguage): string[] {
  const { design, tasks, feature, bugfix, fixDesign, fixTasks, migration } = STARTER_TEXTS[language];
  const of = (sections: readonly StarterSection[]) => sections.map(([heading]) => heading);
  return [
    ...Object.values(EARS_LANGUAGES[language].headings).map((heading) => heading.text),
    design.title,
    ...design.sections,
    ...of(design['high-level'].sections),
    ...of(design['low-level'].sections),
    tasks.title,
    ...of(feature.sections),
    bugfix.summary[0],
    bugfix.steps,
    fixDesign.title,
    ...of(fixDesign.sections),
    fixDesign.testPlan,
    migration.moves.heading,
    migration.history[0],
    migration.checks.heading,
  ];
}
