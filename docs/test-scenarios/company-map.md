# The company map: going through all of it

For whoever tries the [company map](../cloud/company-map.md) by hand before it is turned on for an organisation, and for whoever wants to know which test holds what. The six walks are made by tests
again and again ([how to run them](../cloud/walks.md#the-company-map)). Going through them by hand takes about three hours.

## Before you begin

```sh
bun run cloud:dev --detach
bun run admin flags set cloud.company_map --allow-org acme-dev    # the map
bun run admin flags set cloud.data_agent --allow-org acme-dev     # databases, without which nobody can ask
```

Sign in at http://localhost:5180 with one of the test people of `acme-dev`. You need two databases that the stack can reach and that hold made-up rows only, and an AI connection with a model. Without a
database of your own, press **Open the made-up company** on the first page of the map. Everything can be tried there, and it touches nothing of yours.

## The six walks by hand

| | Do this | This has to happen |
| --- | --- | --- |
| **1. From nothing to the first answer** | As Olivia, open **Map**. Connect both databases, one after the other. Press **Begin the draft**, answer what it asks, read the proposals and approve them. Then ask for a number that needs both databases. | The first page names the next step each time. No proposal counts before it is approved. The number is the one that you counted in the databases, and **How it was worked out** names both. All of it took under 60 minutes. |
| **2. The same question in every place** | Ask the question of the first walk again: under **Ask**, in a chat of Cowork, in Slack or Teams, at a requirement of Specs, over the API with a token, and from another AI tool. Then take one of the databases away from Mia and let her ask in the same places. | The same number everywhere. Mia gets none, and no place names the database that she may not ask. |
| **3. Turnover gets another meaning** | As Eddie, change the formula of a number that Mia has used. As Adam, look at what it does and approve it. Ask again. Then open **Versions** and go back to the one before. | Until Adam approves, everybody gets the old number. Afterwards every place says the new one, Mia hears of it within some minutes, and after going back the old one is there again. |
| **4. Something breaks** | Give a column of a connected table another name. Stop the other database. Press **This is wrong** under an answer. | No answer has a wrong number: it has none, and says why. The page **Sources** says what changed and what it hits, and one press repairs it. Whoever said that an answer was wrong gets the right one. |
| **5. Somebody without rights** | Look at each page as Mia, who may ask one of the two databases, as Victor, who may only look, and as Grace from another company. | Mia finds no name, no count and no state of the other database. Victor finds no button that changes something. Grace finds nothing, not even that the company is there. |
| **6. A customer's own house** | `bun scripts/company-map/own-house.ts` | The questions have the same numbers without any network. |

## What to try beside them

Each line has its tests. Try them by hand where you changed something near.

| Try | Tests (`apps/web/e2e`) |
| --- | --- |
| In German, on a phone, with the keyboard alone | `company-map-walk-first-answer`, `company-map-keys`, `company-map-for-all` |
| In a personal space, where nobody else is | `company-map-walk-first-answer`, and a test "a personal space" in the file of each page |
| An update of the platform while somebody types, while the agent drafts and while a question is asked | `company-map-walk-corners` |
| Only one of the two switches on | `company-map-walk-corners` |
| 500 people, 300 sources, 1,000 and 20,000 entries | `company-map-corners`, `company-map-sources`, `company-map-screens`, `company-map-large` |
| Nothing there yet, and exactly one | `company-map-first-page`, `company-map-proposals-corners`, `company-map-graph` |
| Names of 200 letters, in Arabic, with emoji and with `<b>` | `company-map-around`, `company-map-changes`, `company-map-ask-corners`, `company-map-versions` |
| Pressed twice, Back and Forward, a reload, two tabs | `company-map-ask-corners`, `company-map-quality-corners`, `company-map-versions` |
| The server fails, is slow, or the line is gone. The sign-in ends while somebody types | `company-map-every-request` (each question of each page fails once), `company-map-typed`, `company-map-ask-corners`, `company-map-proposals-corners` |
| Somebody loses a right or leaves in the middle | `company-map-corners`, `company-map-graph-change`, `company-map-walk-rights` |
| Ways around what the map keeps | [The tries](../security/company-map-tries.md) |

## What no test shows

- **A real account of a vendor.** Snowflake, BigQuery, Databricks, Redshift and the systems that are no databases were tried against made-up servers that speak as theirs do
  ([which ones](../cloud/company-map-sources.md)). Slack and Teams too.
- **A real company's questions.** How often the answers are right was measured with made-up companies ([the measurements](../cloud/company-map-quality.md)).
- **How the texts sound** to somebody whose language it is. German was written and read by the developers, the other seven languages were made by a program and checked by another one
  ([translations](../translations.md)).
