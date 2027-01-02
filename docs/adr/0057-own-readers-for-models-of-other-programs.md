# 0057. Our own readers bring in the models of dbt, Power BI, Snowflake and Databricks, and the format of Apache Ossie is the fifth

- Status: Accepted
- Date: 2027-01-01
- Decision: D57
- Decided by: dev172, in DRF-4, as the plan #2424 of the owner asks to look at the converters of Apache Ossie, to use one where it is right and its licence fits, and to write down what was taken and why; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2449

## Context

Many companies have defined their numbers in another program already. DRF-4 (#2449) brings them into the company map (#2424) as drafts, out of four formats: the semantic layer of dbt (YAML), semantic models of Power BI (TMDL and `model.bim`), semantic views of Snowflake and metric views of Databricks (YAML).

[Apache Ossie](https://ossie.apache.org/) (incubating, Apache-2.0, the former Open Semantic Interchange) defines one exchange format for such models, `0.3.0.dev0` today, and has converters between it and many programs. They were read at commit `3d3e69c` of `apache/ossie-converters` and `409d704` of `apache/ossie`:

| Converter | Written in | Needs | What it makes of a formula |
|---|---|---|---|
| dbt | Python 3.11, 4,225 lines | metricflow, sqlglot, pydantic, jinja2 | SQL |
| Databricks | Python 3.11, 2,814 lines | sqlglot, jsonschema | SQL |
| Snowflake | Python 3.11, 2,169 lines | sqlglot | SQL |
| Microsoft | Python 3.10, 8,850 lines; for a folder of TMDL also .NET 10 and Microsoft's own Tabular Object Model, which is not open | sqlglot | DAX stays DAX |

What we need differs from what they give. A number of the map is a formula of our own small language (`packages/agent-spec/src/expr`), with exact rules for empty values (`docs/agents/questions.md`), and the page has to say of each part that did not come in why, and where it stands in the file. The reading runs where the map is made: in platform-api (Bun), and for Studio in the Runtime of a customer, which starts no other program.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Run the converters, then read their result | Python and .NET in the image of platform-api and in every Runtime; a process for a file that somebody hands in | Four readers that others keep up to date | We still have to translate SQL and DAX to our language. What a converter drops is gone without a reason, and its places in the file are lost |
| B. Our own readers for the four, in TypeScript | About 3,000 lines that we keep up to date | One list of reasons, places in the file, no new program and no new library | A new version of a format needs work by us |
| C. B, and the format of Ossie as a fifth one | One more small reader, as its formulas are SQL too | Whoever has a model in any of the 30 other programs with a converter runs that converter and brings the result | The format is young and changes |

## Recommendation

C. The half that the converters leave to us, from SQL and DAX to our own language with a reason for each part that stays out, is the larger and the harder one. The half that they do is the reading of four small formats.

## Decision

C, on 2027-01-01. The readers are in `packages/agent-ontology/src/from-models`. They import `yaml`, which the package has already, and nothing else.

What was taken from Ossie: the format, as the chip **Open semantic file**; small models of its tests as examples that we did not write (`packages/agent-ontology/bench/models/public`, with source and licence). No code was taken.

## Consequences

- No new library and no new program. A file is read as data: no macro of dbt, no query of Power BI and no SQL in it is run.
- A formula that our language cannot say is listed with its reason. The list of reasons is `packages/agent-ontology/src/from-models/why.ts`, one for all formats.
- SQL of dbt, Snowflake, Databricks and Ossie goes through one translator (`from-models/sql`), and DAX through its own. Each is tried against a real database in `packages/agent-runtime/src/ontology-checks/__tests__/models.integration.ts`.
- dbt itself resolves macros: whoever uses them brings `target/semantic_manifest.json`, which `dbt parse` writes.
- A word of a newer version of a format that a reader does not know is listed as unknown, so that nothing vanishes until we have learned it.

## Issues this unblocks

DRF-4 (#2449).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When Ossie reaches a stable version and the four vendors write it themselves, readers that nobody uses any more can go. A changed decision gets a new ADR that supersedes this one.
