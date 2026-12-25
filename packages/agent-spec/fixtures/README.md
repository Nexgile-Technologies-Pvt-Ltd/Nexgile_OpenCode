# Example packages of every version of the format

Each folder `v<n>` holds packages of that version. They stay forever: a test reads all of them, so that a new version of the reader never
loses an old package (`src/files/__tests__`). Add packages, and do not change old ones.

| Package | Shows |
| --- | --- |
| `v1/smallest` | One agent and nothing else |
| `v1/refund` | A complete small process: read, decide by a table, ask a person above a limit, book. It is the example of [the page about the format](../../../docs/agents/package-format.md) |
| `v1/credit` | A team: an agent that asks four helpers, one of which may write, with one budget for the case |
| `v1/everything` | Every field of the format at least once. Its content makes no sense as a process |
