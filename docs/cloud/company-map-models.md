# Bring in a model that the company has

Somebody has written down already what a table, a link and a number mean: in dbt, in Power BI, in a semantic view of Snowflake, in a metric view of Databricks, or in an open semantic file (Ossie). The [company map](company-map.md) reads that model and makes drafts of it, so nobody writes it a second time. What it cannot say is listed with the reason, and nothing is translated by a guess.

It belongs to the company map (#2424) and stands behind its switch, `cloud.company_map`, which is off. The words of this page are those of [the word list](company-map-words.md).

## For who looks after the map

**What you need.** The right to write in the map (`company_map.write`), and the files of the model. The model says what things mean and not where the data is, so its numbers can be tried only where the map knows the [source](company-map-sources.md) already.

| You have | Bring in |
| --- | --- |
| dbt | the YAML files with your `semantic_models` and `metrics`, one by one or the whole `models` folder. Or `target/semantic_manifest.json`, which dbt writes itself: in it dbt has filled in its macros and variables, so more numbers can be translated |
| Power BI | the folder of the project (`.pbip` with its `.tmdl` files), or `model.bim`. A `.pbix` is not read: open it in Power BI Desktop and save it as a project (File, Save as, Power BI project files) |
| Snowflake | the YAML of a semantic view: `select system$read_yaml_from_semantic_view('<database>.<schema>.<view>');` |
| Databricks | the YAML of a metric view, from its definition in Catalog Explorer, or the `.sql` file with `CREATE VIEW … WITH METRICS LANGUAGE YAML` |
| An open semantic file | the `.yaml` or `.json` file of the Ossie format, also called OSI |

The files come from your computer (single files, a folder or a `.zip`) or from a folder of a repository that is connected and that you may read at its Git server. They are read, and nothing in them is run: no macro, no variable, no connection and no address in them is followed. The files themselves are not kept.

**What comes in.** Each table becomes an object, each join a link, and each measure, in dbt also each of its `metrics`, a number with its formula. Names, descriptions and other words for the same thing come along. An object lies in the connected source that has a table with its name. If two have one, you say which it is. If none has it, the object comes in without a source, and its numbers can be tried as soon as somebody connects it.

**What does not come in.** Below the numbers stands every one that could not be translated, with its formula, the reason, and what you can do: write it yourself, ask it as a question, or bring in another file. The map counts over the rows of one table with sums, averages, medians and other shares of all (what nine of ten stay below), smallest, largest and counts. So a growth against last month, a running total or a number over fields of two tables is listed and not guessed. So is a place that is counted by another rule, such as `PERCENTILE.EXC` of Power BI or `percentile_disc`. Where the model only estimates a median, the map works it out of all rows, and the draft says so. Rules about who sees what are listed as well and never taken over: who may ask what is decided here.

**When the map has a number of that name already**, you see both and say:

- **Keep ours:** nothing changes. You are not asked again, until the model says something else there.
- **Take theirs:** the number of the map says what the model says, as a draft. If ours was approved, it counts on until somebody approves the new one.
- **Two numbers:** both stand in the map, and the new one has the name of the model behind its own.

If both say the same, there is nothing to choose.

**Everything is a draft.** Also when the file says that something is approved. Each number is tried in its source with your rights, and you see what it comes to, so that somebody can compare it with the other program before they approve it. Where a source gives each person [only their own rows](data-rows.md), the value is over yours, and the page says so. What it came to is shown to you and kept nowhere. Somebody else than you approves, as everywhere in the map.

**A newer file.** Bring it in under the same name. Only what changed in it is proposed. What somebody wrote or approved here stays, and the other content waits beside it. What the file does not have any more stays in the map, because others may use it.

## Why a number was not tried

Beside the number stands **Could not be tried**, with the reason.

| It says | What it means |
| --- | --- |
| its table is in no source that you can ask | No source that is connected and open for you has the table. One that you may not ask is said in the same words |
| only a Runtime in your network reaches its source | The source can be asked by agents in the house, and not from this page |
| its source cannot be asked at the moment | The database is paused, was not checked yet, or does not answer |
| its source does not show this table any more | The database does not show the table to questions, or has it no more |
| it counts a column that is closed in the source | Somebody closed the column there |
| it would read more than the limits of the source allow | The [limits](data-connections.md) of the database are smaller than what the number has to read |
| its formula does not fit its object | The object or the formula has a mistake, with the sentence that says which |
| the source did not take the question | The database, or the check in front of it, refused it |
| the source gave no answer | There was none in time. Try it again |

A number over a personal field, such as a salary, is checked and its value is not shown.

## For who builds on it

| What | Where |
| --- | --- |
| The readers and the translation | `packages/agent-ontology/src/from-models/` (`readModel`, `draftFromModel`), without a file system and without a network: the page runs them in the browser |
| Why a part stays out | `why.ts` there: a code for each reason, with what a person can do instead |
| The routes | `companyMapModels.*` in `packages/platform-client/src/schemas/company-map-models.ts`, under `/api/v1/orgs/:orgId/company-map/models` |
| What they do | `apps/platform-api/src/company-map/models/` |
| What is kept | `company_map_models` ([database](database.md)): the name of the model, where it came from, how many numbers came in, and what somebody said about a number that the map had already |

- The five formats, what each of them can say and where its documents are, with the decisions about them: [ADR 0057](../adr/0057-own-readers-for-models-of-other-programs.md).
- A program brings in drafts of its own with `companyMap.drafts` ([the company map](company-map.md)), and no token uses the routes of this page.
- The only way to a database is `ask()` of its [connection](data-connections.md): the check of the statement, the hidden columns, the limits and the record count for these questions as for every other one. The value is in the answer of `companyMapModels.try` and in no row, log or audit entry.
- Limits: 25 MB of files, 3,000 files of a folder, 5,000 tables, 500 models of an organisation, and five numbers for each request of `companyMapModels.try`.
