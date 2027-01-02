# The words of the company map

One word for one thing, on every page, in every answer and in every guide of the company map (#2424). This page is the list: for people who write a text, a guide, a tool or the instructions of an agent, and for people who read one and want to know what a word means. A test reads the tables of this page and looks at every text that belongs to the map (`scripts/company-map-words.ts`, `bun run test:guards`).

- **Take the word of the list**, also in the middle of a sentence. Is a word missing, add a row here in the same push.
- **Words of Studio stay** where they mean the same: kinds, states and decisions are the ones of the [business map](../agents/business-map.md) of a project.
- **Texts of the app** that belong to the map have a key that begins with `companyMap.` (`packages/shared/src/i18n/locales/en.json`). The test looks at all of them, and at every guide whose name begins with `company-map`.
- **Names in code** (fields, kinds, routes) are not texts. They stand in the last column where they differ.

## What the map holds

| English | Not | German | Nicht | What it means |
| --- | --- | --- | --- | --- |
| company map | ontology, semantic layer, knowledge graph, data catalogue, data catalog | Unternehmenskarte | Ontologie, Firmenkarte, Datenkatalog | What the data of an organisation means, once for all of it. In the app it is called **Map** (Karte) |
| business map | | Geschäftskarte | | The map of one project in Studio. It takes entries from the company map and gives some to it |
| entry | item, node, element | Eintrag | Knoten, Element | One meaning in the map. Each one is of a kind, and is decided on its own |
| kind | entity type | Art | Entitätstyp | What an entry is: a thing, an object, a link, a number, a word, a rule, a lookup, an action or an example |
| thing | entity, concept, master record, golden record | Ding | Entität, Konzept, Stammsatz | What the company knows in one or several sources and means as one: the customer, the order. Made of parts (`thing`) |
| part | | Teil | | Where a thing stands in one source: its object and its key there |
| object | dataset | Objekt | Geschäftsobjekt, Entität | One table of one source in the words of people: the customer table of the ERP. In Studio it is also called "business object" (`object`) |
| field | attribute, property | Feld | Attribut, Eigenschaft | One column of an object, with what it means |
| link | relation, relationship, edge, association | Beziehung | Verknüpfung, Relation, Kante | How two things or objects belong together: an order is placed by a customer (`link`) |
| number | metric, KPI, indicator | Zahl | Kennzahl, Metrik, KPI, Messgröße | A number that is counted in one way for everybody: turnover. Studio calls it "Number with one meaning" (`number`) |
| word | glossary term, vocabulary, synonym | Wort | Glossarbegriff, Synonym, Fachbegriff | What people say, what it means, and which thing or number it stands for (`word`) |
| business year | financial year, accounting year | Geschäftsjahr | Fiskaljahr, Wirtschaftsjahr | The twelve months by which a company counts, when they do not begin in January. One word of the map says in which month they begin |
| working day | bank day | Arbeitstag | Werktag, Geschäftstag | A day on which the company works. One word of the map says which days of the week those are, and which holidays are left out |
| other words | aliases, alias | andere Wörter | Alias | What people also say for the same entry. On a page: "People also say" |
| rule | policy | Regel | Richtlinie | How something is decided (`rule`) |
| lookup | read action | Abfrage | | What an agent may look up in a system. It changes nothing (`read`) |
| action | | Aktion | | What an agent may change in a system (`action`) |
| example | sample query, golden query | Beispiel | Musterabfrage | A question whose answer was right (`example`) |
| area | domain, subject area | Bereich | Domäne, Themengebiet | A part of the company, such as sales or finance. Not the area of a Runtime |

## Sources and keys

| English | Not | German | Nicht | What it means |
| --- | --- | --- | --- | --- |
| source | data source, datasource, backend | Quelle | Datenquelle | A system of the company that can be asked: a CRM, an ERP, a warehouse. A name that people gave it, whoever reaches it |
| way | route to the source | Weg | | How a question gets to a source: over a database of Cowork or a connection of a Runtime |
| row | tuple | Zeile | Tupel | One line of a table. Rows stay in their source |
| record | | Datensatz | | One customer or one order as a source has it, when a person looks at it |
| key | identifier, primary key | Schlüssel | Identifikator, Primärschlüssel | The field that is different in each row: the customer number |
| key rule | normalisation, normalization, transformation, mapping rule | Schlüsselregel | Normalisierung, Transformation | How the key of a source becomes the common one: "take C- off, no zeros in front" |
| leads, leading | authoritative, source of truth, system of record | führt, führend | maßgeblich | Which source counts when two say something else about the same field |
| match | entity resolution, deduplication, record linkage | Abgleich | Dublettenprüfung, Entitätsauflösung | Finding the records that are the same without a common number, by name and address |
| pair | duplicate | Paar | Dublette | Two records of two sources that are the same, or may be |
| partner | counterpart | Partner | Gegenstück | The record on the other side of a link or a match. "3 customers have no partner in the ERP" |

## Questions and answers

| English | Not | German | Nicht | What it means |
| --- | --- | --- | --- | --- |
| question | query | Frage | | What a person or an agent wants to know, in words |
| plan | query plan, execution plan | Plan | Abfrageplan, Ausführungsplan | Which source is asked for what, and in which order, before anything is asked |
| step | | Schritt | | One line of a plan: one source that is asked, or the putting together at the end |
| put together | join tables, federate, federated, blend | zusammensetzen | föderiert, verschneiden | What our closed process does with the rows of several sources. Nothing of it is kept |
| closed process | sandbox | geschlossener Prozess | Sandbox | The program that puts rows together. It reaches no file and no network, and ends with the answer |
| statement | SQL query | Anweisung | SQL-Abfrage | What is sent to a database, as text |
| answer | response, result set | Antwort | Ergebnismenge | What comes back: the number, its unit, its time, and what it rests on |
| checked number | certified metric, trusted number | geprüfte Zahl | zertifizierte Kennzahl | A number that was counted with an approved entry of the map |
| known answer | expected result, ground truth | bekannte Antwort | Sollwert | The right value for a time that is over. A person wrote it, and a check looks whether it still comes out |
| missing | incomplete | es fehlt | unvollständig | What did not find a partner or could not be asked. It stands beside the number |
| refuse | reject the query | ablehnen | | No number is given, with the reason and what can be asked instead |

## Deciding

| English | Not | German | Nicht | What it means |
| --- | --- | --- | --- | --- |
| proposal | suggestion, recommendation | Vorschlag | Empfehlung | An entry or a change that waits for a decision, whoever wrote it |
| evidence | proof, justification | Beleg | Nachweis | What a proposal rests on: how many keys agree, a sentence of a handbook, and what speaks against it |
| how sure | confidence, score, probability | wie sicher | Konfidenz, Wahrscheinlichkeit | A number from 0 to 1, set by measuring. "Sure" is 0.92 and more |
| approve | accept, certify, sign off | freigeben | akzeptieren, genehmigen, zertifizieren | A person says: this counts. Agents, tokens and programs never do |
| reject | decline, deny, dismiss | ablehnen | verwerfen | A person says: this is not right, and why |
| take out | delete, remove, archive | herausnehmen | löschen, entfernen, archivieren | The entry does not count any more. It can be brought back |
| who is responsible | steward, data owner, who answers for it | wer zuständig ist | Datenverantwortlicher, Eigentümer | The person or role that decides about an entry. Not "Owner": that is a role of the organisation |
| risk | severity, criticality | Risiko | Kritikalität | What a wrong entry can do: high, middle or low. High is decided alone, never with others |
| version | revision | Version | Revision | The whole map after an approval, with a number. Each one can be read again |
| use | dependency, consumer, lineage | Verwendung | Abhängigkeit, Konsument | A place that works with an entry: a project, a kept answer, a schedule, a goal |

**The states of an entry** are the four of Studio, and "taken out":

| English | Not | German | Nicht | What it means |
| --- | --- | --- | --- | --- |
| Draft | pending, unapproved | Entwurf | ausstehend | Written, and nothing uses it |
| Checked, not approved | validated, verified | Geprüft, nicht freigegeben | validiert, verifiziert | The automatic checks found nothing wrong. Short: **Checked** (`tested`) |
| Approved | certified, signed off | Freigegeben | zertifiziert, genehmigt | It counts, everywhere |
| Outdated | deprecated, stale | Veraltet | überholt | Its source changed or its last day is over. Nobody gets an answer out of it |
| Taken out | deleted, removed, archived | Herausgenommen | gelöscht, entfernt | It is not in the map. What a program finds there later stays out too |

**To decide** (Zu entscheiden) is no state. It is the filter, the count and the mark for everything that waits for a yes or a no.

## Pages and buttons

| English | German | Where |
| --- | --- | --- |
| Map | Karte | the top row, beside Home, Cowork, Specs and Studio |
| Graph | Graph | the map as a picture |
| Entries | Einträge | the map as a list, and each entry |
| Sources | Quellen | which systems there are, and what changed in them |
| Ask | Fragen | one line for a question |
| Drafts | Entwürfe | what the agent drafts or drafted, step by step |
| Versions | Versionen | the map of before, what changed, and who uses it |
| Quality | Qualität | how many questions come out right |
| Let the agent draft | Agenten entwerfen lassen | begins a draft over the sources that somebody chooses |
| New entry | Neuer Eintrag | writes one by hand |
| Approve · Change · Reject · Give to somebody else · Later | Freigeben · Ändern · Ablehnen · Weitergeben · Später | the five ways to decide |
| Take out · Bring back | Herausnehmen · Zurückholen | |
| Draw a link · Join · Split | Beziehung ziehen · Zusammenlegen · Aufteilen | in the graph |
| Undo · Redo · Save | Zurücknehmen · Wiederholen · Speichern | |
| Ask · Keep · Go on in Cowork · This is wrong | Fragen · Behalten · In Cowork weitermachen · Das stimmt nicht | an answer |
| Try again | Erneut versuchen | after something failed |

## Right as it is

A text may hold a word of the columns "Not" and "Nicht" in these phrases, because it means something else there:

- `delete this question`, `delete what you asked`, `delete what they asked`, `deletes what the person asked`, `delete the pair`, `delete all pairs`: what is really deleted
- `diese Frage löschen`, `Paar löschen`, `Paare löschen`
- `semantic model`, `semantic view`, `metric view`, `measure of Power BI`, `semantisches Modell`: what other programs call their own files
- `primary key of the table`: when a database is asked for it
- `query of Salesforce`: the language of that system
- `work item`: one of Specs

## How to write

- Say what the person gets, not how it is made: "Support did not answer, so there is no number", not "query failed".
- Numbers with their unit and their time. Never "about" in front of a counted one.
- A refusal has one sentence why, and one that helps on.
- Names of systems as the company gave them. The kind of system stands beside it once: "ERP, SQL Server".
- In German the app says "du", and the Console says "Sie".
- **Made-up names** in guides, pictures and tests are those of Lumina Lamps, the made-up company of the plan, and of the seeded test people.
