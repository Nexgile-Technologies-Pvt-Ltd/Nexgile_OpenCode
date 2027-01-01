# Data across

What one question over several sources needs (the plan #2424). It keeps no rows: what lives for the time of an answer is gone after it.

| Folder | What it does |
| --- | --- |
| `src/plan` | The plan of a question: which source gets which part, in which order (ACR-1) |
| `src/join` | The closed process that puts the parts together (ACR-2) |
| `src/match` | Records of two sources without a common number: which of them mean the same customer, and how sure that is (ONE-3) |
| `bench` | Made-up lists whose truth is known, and the measurements on them |

It imports `@nexgile/agent-spec` and `@nexgile/agent-ontology` alone, because the Runtime loads it in a customer's network
(`scripts/ci/agent-packages-scope.ts`).
