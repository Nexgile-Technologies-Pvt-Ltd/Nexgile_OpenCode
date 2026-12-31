# A very large product, with forty people at work

What happens to Specs when a product has 1,000 features and forty people come in at ten in the morning (issue #2286, plan #2219).
A program plays the people, so anybody can walk it again:

```sh
export TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:5432/postgres
bun run load:run --scenario S1 --env local --scale 1 --duration 1h
```

[How it works](../../../../infra/load/README.md#a-very-large-product), and what it holds against which limit, stands beside the program.

## What is in it

| | |
| --- | --- |
| The product | 1,000 features with 12,000 requirements, 1,000 designs, 100 changes, 1,000 files in Knowledge, 20,000 messages with the agent, 5,000 work items. All of it is made up |
| The people | One owner, two admins, 31 who write and 6 who read. Each one does something every 10 to 30 seconds: opens a page, searches, comments, changes an item, moves a feature, writes in a document with others, asks the agent |
| The runs | Three long runs at the same time, one of them in the product, with up to six branches each. Together they write 160 pages |
| Beside them | Three people of another organisation in a small product, and a fourth who tries every address of the large one |
| The kills | The API, the worker, and the database for 30 seconds, while everybody goes on |

The API, the worker and PostgreSQL run on one machine with four cores (Linux, PostgreSQL 16). The API and the worker have one of the cores each,
PostgreSQL has two, and the people stay away from the core of the API.

## What it found, and what was done

| Found | Done |
| --- | --- |
| All connections ended at the same half hour, and twenty new ones had to learn some 900 statements each at the same time | Each connection lives for a time of its own, between 15 and 30 minutes |
| The tree of the product compared 2,300 documents with a list of 2,300 digests one by one: 99 ms | It asks for them as rows: 17 ms |
| A change woke the event streams of all forty pages at once, and took every connection of the API for it | Four of them read at the same moment, in turn, and what comes meanwhile is read with it |
| Each of the forty pages looked for news every 5 seconds although it is told of them | In a crowd every 30 seconds |
| Every page asked for the first steps of the project again after each change, also with the list closed | Only while it is open |
| What somebody typed in the seconds before the API was killed was stored, but stayed out of the readable copy that search, export and the agents use, until somebody opened the page again | The worker looks every minute for such pages and writes the copy (`specs.collab.copies`) |
| Two tests failed on a busy computer | They no longer rest on how fast it is |
