/**
 * LNG-3: the starting texts of system design documents in German and French, for a project whose documents are in that
 * language. The English ones are in `project-docs.ts`. The front matter (`inclusion`, `kind`, `scope`) is the same in
 * every language, and so is what a Mermaid diagram's syntax needs.
 */
import type { TranslatedLanguage } from './ears-languages.ts';
import type { DesignTemplate, TemplateDesignScope } from './project-docs.ts';

const diagram = (lines: readonly string[]): string => ['```mermaid', ...lines, '```'].join('\n');

export const TRANSLATED_DESIGN_TEMPLATES: Readonly<Record<TranslatedLanguage, Readonly<Record<TemplateDesignScope, DesignTemplate>>>> = {
  de: {
    overview: {
      intro: '_Das ganze System auf einen Blick: wer es nutzt, aus welchen Diensten es besteht und wo seine Daten liegen._',
      sections: [
        { heading: 'Kontext', body: '_Wer und was das System nutzt, und was davon gebraucht wird._' },
        {
          heading: 'Dienste',
          body: [
            '| Dienst | Aufgabe | Technik | Verantwortlich |',
            '| --- | --- | --- | --- |',
            '| _Einen Dienst nennen._ | _Was er tut._ | _Sprache, Framework, Plattform._ | _Das Team, das ihn betreibt._ |',
          ].join('\n'),
        },
        { heading: 'Datenspeicher', body: '_Jede Datenbank, Warteschlange und Ablage: was darin liegt, und welcher Dienst hineinschreibt._' },
        { heading: 'Fremde Systeme', body: '_Die Systeme, die dieses aufruft oder von denen es aufgerufen wird, und was die Grenze überquert._' },
        { heading: 'Diagramm', body: diagram(['flowchart LR', '  users([Benutzer]) --> web[Web-App]', '  web --> api[API]', '  api --> db[(Datenbank)]']) },
        { heading: 'Entscheidungen', body: '_Die Entscheidungen, die das System geprägt haben: jede mit ihrem Grund und ihrem Datum._' },
      ],
    },
    service: {
      intro: '_Ein Dienst: wofür er zuständig ist, wie andere mit ihm sprechen und wie er betrieben wird._',
      sections: [
        { heading: 'Aufgabe', body: '_Was dieser Dienst tut, und was er anderen überlässt._' },
        { heading: 'Schnittstellen', body: '_Die APIs, die er anbietet, und die Ereignisse, die er sendet oder liest, mit Links zu ihrer Definition._' },
        { heading: 'Eigene Daten', body: '_Die Tabellen, Ablagen und Warteschlangen, in die nur dieser Dienst schreibt._' },
        { heading: 'Abhängigkeiten', body: '_Die Dienste und fremden Systeme, die er aufruft, und was er tut, wenn eines ausfällt._' },
        { heading: 'Betrieb', body: '_Wie er ausgeliefert und skaliert wird, und welche Alarme jemanden rufen._' },
        { heading: 'Diagramm', body: diagram(['flowchart LR', '  client([Aufrufer]) --> service[Dieser Dienst]', '  service --> store[(Seine Daten)]']) },
      ],
    },
    module: {
      intro: '_Ein Modul in einem Dienst: was es tut, was andere nutzen dürfen und wo sein Code liegt._',
      sections: [
        { heading: 'Aufgabe', body: '_Was dieses Modul tut, und was es bewusst nicht tut._' },
        { heading: 'Öffentliche Schnittstelle', body: '_Die Funktionen, Typen oder Endpunkte, die anderer Code nutzen darf._' },
        { heading: 'Wo es liegt', body: '_Links zu seinen Ordnern und wichtigsten Dateien im Repository._' },
        { heading: 'Genutzt von', body: '_Die Module und Dienste, die es aufrufen._' },
        { heading: 'Tests', body: '_Wo seine Tests liegen, und was sie abdecken._' },
      ],
    },
    feature: {
      intro: '_Wie diese Funktion heute innen arbeitet: woraus sie besteht, und was in welcher Reihenfolge geschieht. Jede fertige Spec, die die Funktion ändert, bringt es auf den neuen Stand._',
      sections: [
        { heading: 'Wie sie arbeitet', body: '_Was vom Anfang bis zum Ende geschieht, Schritt für Schritt, mit dem Teil, der jeden Schritt tut._' },
        { heading: 'Teile, die sie nutzt', body: '_Jeder Teil und jedes Stück des Systems, das mitwirkt, je eine Zeile, mit einem Link zu seinem Design und dem, was es hier tut._' },
        { heading: 'Daten', body: '_Was gespeichert wird, wo, in welcher Form und wie lange._' },
        { heading: 'Wenn etwas ausfällt', body: '_Was jeder Teil tut, wenn ein anderer langsam oder nicht da ist oder Unsinn antwortet._' },
        { heading: 'Entscheidungen', body: '_Was auf dem Weg entschieden wurde und an den Teilen nicht zu sehen ist, je mit dem Grund._' },
      ],
    },
    decision: {
      intro: '_Eine Entscheidung: was entschieden wurde, warum, und was daraus folgt._',
      sections: [
        { heading: 'Kontext', body: '_Die Lage und die Kräfte, die eine Entscheidung nötig gemacht haben._' },
        { heading: 'Entscheidung', body: '_Was entschieden wurde, in ein oder zwei Sätzen._' },
        { heading: 'Folgen', body: '_Was dadurch leichter oder schwerer wird, und was als Nächstes geschehen muss._' },
        { heading: 'Status', body: 'Vorgeschlagen' },
        { heading: 'Datum', body: '{{today}}' },
      ],
    },
  },
  fr: {
    overview: {
      intro: "_Tout le système d'un coup d'œil : qui l'utilise, de quels services il est fait et où se trouvent ses données._",
      sections: [
        { heading: 'Contexte', body: "_Qui et quoi utilise le système, et ce qu'ils en attendent._" },
        {
          heading: 'Services',
          body: [
            '| Service | Responsabilité | Technologie | Responsable |',
            '| --- | --- | --- | --- |',
            "| _Nommer un service._ | _Ce qu'il fait._ | _Langage, framework, plateforme._ | _L'équipe qui l'exploite._ |",
          ].join('\n'),
        },
        { heading: 'Stockage des données', body: '_Chaque base de données, file et espace de stockage : ce qui s\'y trouve, et quel service y écrit._' },
        { heading: 'Systèmes extérieurs', body: "_Les systèmes que celui-ci appelle ou qui l'appellent, et ce qui passe la frontière._" },
        { heading: 'Diagramme', body: diagram(['flowchart LR', '  users([Utilisateurs]) --> web[Application web]', '  web --> api[API]', '  api --> db[(Base de données)]']) },
        { heading: 'Décisions', body: '_Les choix qui ont formé le système : chacun avec sa raison et sa date._' },
      ],
    },
    service: {
      intro: '_Un service : ce dont il est responsable, comment les autres lui parlent et comment il est exploité._',
      sections: [
        { heading: 'Responsabilité', body: "_Ce que fait ce service, et ce qu'il laisse aux autres._" },
        { heading: 'Interfaces', body: "_Les API qu'il offre et les événements qu'il publie ou lit, avec des liens vers leur définition._" },
        { heading: 'Ses données', body: '_Les tables, espaces de stockage et files où seul ce service écrit._' },
        { heading: 'Dépendances', body: "_Les services et systèmes extérieurs qu'il appelle, et ce qu'il fait quand l'un d'eux est en panne._" },
        { heading: 'Exploitation', body: "_Comment il est déployé et mis à l'échelle, et les alertes qui appellent quelqu'un._" },
        { heading: 'Diagramme', body: diagram(['flowchart LR', '  client([Appelant]) --> service[Ce service]', '  service --> store[(Ses données)]']) },
      ],
    },
    module: {
      intro: "_Un module dans un service : ce qu'il fait, ce que les autres peuvent utiliser et où est son code._",
      sections: [
        { heading: 'Responsabilité', body: "_Ce que fait ce module, et ce qu'il ne fait pas volontairement._" },
        { heading: 'Interface publique', body: "_Les fonctions, types ou points d'accès que d'autre code peut utiliser._" },
        { heading: 'Où il se trouve', body: '_Des liens vers ses dossiers et ses fichiers principaux dans le dépôt._' },
        { heading: 'Utilisé par', body: "_Les modules et services qui l'appellent._" },
        { heading: 'Tests', body: "_Où sont ses tests, et ce qu'ils couvrent._" },
      ],
    },
    feature: {
      intro: "_Comment cette fonctionnalité marche à l'intérieur aujourd'hui : de quoi elle est faite, et ce qui se passe dans quel ordre. Chaque spec terminée qui la modifie la met à jour._",
      sections: [
        { heading: 'Comment elle marche', body: "_Ce qui se passe du début à la fin, étape par étape, avec la partie qui fait chaque étape._" },
        { heading: "Parties qu'elle utilise", body: "_Chaque partie et chaque pièce du système qui y prend part, une par ligne, avec un lien vers sa conception et ce qu'elle fait ici._" },
        { heading: 'Données', body: "_Ce qui est enregistré, où, sous quelle forme et pour combien de temps._" },
        { heading: 'Quand quelque chose échoue', body: "_Ce que fait chaque partie quand une autre est lente, absente ou répond n'importe quoi._" },
        { heading: 'Décisions', body: "_Ce qui a été décidé en chemin et qui ne se voit pas dans les parties, chacune avec sa raison._" },
      ],
    },
    decision: {
      intro: "_Une décision : ce qui a été décidé, pourquoi, et ce qui en découle._",
      sections: [
        { heading: 'Contexte', body: '_La situation et les forces en jeu : ce qui a rendu une décision nécessaire._' },
        { heading: 'Décision', body: '_Ce qui a été décidé, en une ou deux phrases._' },
        { heading: 'Conséquences', body: '_Ce qui devient plus facile ou plus difficile, et ce qui doit se passer ensuite._' },
        { heading: 'Statut', body: 'Proposée' },
        { heading: 'Date', body: '{{today}}' },
      ],
    },
  },
};
