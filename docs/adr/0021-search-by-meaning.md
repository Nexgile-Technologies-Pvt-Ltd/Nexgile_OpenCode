# 0021. Search by meaning: Granite 311M on our own servers, in pgvector

- Status: Accepted
- Date: 2026-12-22
- Decision: D21
- Decided by: the owner in #850 (our own servers, a small open model, no migration that stops without pgvector); dev111 for the model, in LNG-1.1
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/945

## Context

Knowledge is searched by words (`apps/platform-api/src/knowledge/retrieve.ts`): a person's question finds a passage only if the passage holds every word of it, in one of its forms. "What is the refund limit for food on a business trip?" finds nothing where the policy says "reimbursement ceiling" and "meals". LNG-1 (#944) adds the passages that mean the same: a model turns each passage and each question into a list of numbers (a vector), and near vectors mean similar things.

The owner decided the place in the plan's tracker (#850): our own servers, with a small open model, so that no text leaves them, no question costs money, and organisations without an AI connection have it too. This record chooses the model and says where the vectors live.

**What exists.** PostgreSQL 16 runs from the official image, which does not hold the extension pgvector. Creating that extension needs a superuser (its control file does not mark it as trusted), and the role that runs the migrations is none.

**The measurement.** 60 made-up questions over 20 made-up files (11 English, 9 German, 127 passages), written before any search was run on them: 45 ask with other words than the passage, 7 ask in the other language, 5 use the passage's words and 3 are codes such as `ERR-4711`. `scripts/knowledge-search-eval.ts` counts how often the right passage is first and among the first five, with at most two passages a file, as the search gives them. Measured on 22 December 2026 on two threads of a cloud container (Intel Xeon at 2.30 GHz); each model as an 8-bit ONNX file, the words' list and the model's merged by reciprocal rank:

| | Weights | Licence | File | Numbers | Right passage first | Among the first five | Other language | A passage of 1,400 characters | A question |
|---|---|---|---|---|---|---|---|---|---|
| Today's search, by words | – | – | – | – | 8 (13 %) | 8 (13 %) | 0 of 7 | – | – |
| `multilingual-e5-small` | 118 million | MIT | 118 MB | 384 | 32 (53 %) | 44 (73 %) | 2 of 7 | 118 ms | 3 ms |
| `granite-embedding-97m-multilingual-r2` | 97 million | Apache-2.0 | 98 MB | 384 | 35 (58 %) | 49 (82 %) | 6 of 7 | 213 ms | 7 ms |
| `granite-embedding-311m-multilingual-r2` | 311 million | Apache-2.0 | 313 MB | 384 of 768 | 49 (82 %) | 59 (98 %) | 7 of 7 | 620 ms | 21 ms |
| `bge-m3` (the larger one) | 568 million | MIT | 570 MB | 1,024 | 46 (77 %) | 56 (93 %) | 7 of 7 | 440 ms | 22 ms |

A provider's embeddings were not compared: no key for one is in the environment this was measured in.

With 60 questions, one question is 1.7 points; a difference of two or three questions says little, one of ten does. The questions are ours and made up, so the numbers compare the models with each other and are no promise for a customer's documents.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. `multilingual-e5-small` (the plan's proposal) | The least computing time | 73 % among the first five | Misses LNG-1's target of 85 %. An English question ranks English passages first and misses the German one that answers it |
| B. `granite-embedding-97m-multilingual-r2` | Twice A's time | 82 % | Just under the target, and only 58 % first |
| C. `granite-embedding-311m-multilingual-r2`, the first 384 of its numbers | Five times A's time, 313 MB in the image, 260 to 420 MB of memory while it runs | 98 %, both languages | Filling in many old files takes hours on a small machine |
| D. `bge-m3` | 570 MB, over 800 MB of memory, 1,024 numbers a passage | 93 % | The largest index and the most memory, for no gain over C |
| E. A provider's embeddings | Money for each file and question, a contract, text that leaves our servers | Not measured | Ruled out by the owner's decision |

## Recommendation

Option C. It is the only one that passes the target with room to spare, its weights are published by their maker under Apache-2.0, and it still runs on two ordinary processor cores without a graphics card, which is what "small" was decided for. It was trained so that its first 384 numbers are a vector of their own, so a passage takes no more room than with A or B, and B can replace it without a change of the schema.

The time is paid once for each passage, in the background, while the file is already found by words. If a machine is too small for it, use B.

**The file.** `onnx/model_quint8_avx2.onnx` of the publisher's own repository, by revision and SHA-256. Its weights are unsigned, so processors with and without the VNNI instructions compute the same numbers. The faster variants with signed weights over the full range can overflow on processors without VNNI, and vectors made on one machine would not fit questions read on another.

**The place.** `onnxruntime-node` (MIT), in the extract service or its child process, never in the process that answers requests.

**The database.** pgvector 0.8.0 or later, the first with iterative index scans: a search leaves out what the person may not read, and without them the index would hand back too few of the rest.

## Decision

Accepted as recommended, on 22 December 2026, with these rules for the extension:

- Each environment's setup creates it: `infra/db/bootstrap-roles.sql` with the admin user; in development and test the migration runner, whose user is a superuser there.
- A database without it, or with one that is too old, stays correct. Every migration runs, search by meaning is off, and the migration task, the service at startup and `bun run local:dev --local-db` say which step is missing ([database.md](../cloud/database.md#search-by-meaning)).
- The local stack and CI run `pgvector/pgvector`, the extension's own image on top of the official `postgres:16-trixie`, by digest. A service container of GitHub Actions cannot be built in the job, and an image of our own would have to be published first. Staging's image stays the official one, with the extension's files copied from that same image. The backup job's image needs none: `pg_dump` and `pg_restore` leave the extension to the server.

## Consequences

- platform-api's image grows by the model (313 MB), its vocabulary (33 MB) and the runtime (46 MB).
- A server that computes vectors needs up to 950 MB more memory for each process of the model, and there are two: one for passages, and one for questions, which would otherwise wait for the passage being computed (LNG-1.2; the table above has the model alone).
- Restoring a dump needs a server with pgvector, once the source has it.
- A new model means new vectors for every passage. The table keeps the model's name with each vector, so the new ones are filled in beside the old ones.
- The similarity of a right passage was 0.81 or more, that of the best passage for a question without an answer 0.79 in the middle and up to 0.87: a least similarity removes most nonsense, not all of it. The search uses 0.81 (LNG-1.3), and an agent is told to read a passage found by meaning alone before it uses it.

## Issues this unblocks

LNG-1.2 (#946), LNG-1.3 (#947) and RPO-16 (#990).

## Until accepted

Search by words only. (Accepted with the measurement, so nothing waited.)

## How to revisit

Add a model to `scripts/knowledge-search-eval/embed.ts` and run `bun scripts/knowledge-search-eval.ts --models <folder>` with `TEST_DATABASE_URL`: it downloads the models once and prints the numbers of this table. Add questions of new kinds rather than changing old ones.
