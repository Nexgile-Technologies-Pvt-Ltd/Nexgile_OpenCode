# Search by meaning

Somebody asks "How much holiday do I have?", and the handbook says "Everybody has 30 days of annual leave". A search by words finds nothing there. A search by meaning finds it, also when the question is in German and the handbook in English.

This page is about the documents that [come with a package](knowledge.md#documents-of-a-package). Whoever builds an agent reads the first part, and whoever runs the Runtime reads it from [Switch it on](#switch-it-on).

## In a package

```yaml
# ontology/reads/search-documents.yaml, shortened
connection: documents
call: { search: "${input.question}", by: both, limit: 5 }
```

| `by` | How the question is compared | For |
| --- | --- | --- |
| nothing, or `words` | With the words of each part, and their endings. As every package before | Names, terms that everybody writes the same way |
| `meaning` | A model turns the question and each part of a document into a list of numbers, a vector. Near vectors mean similar things | Questions in the words of whoever asks |
| `both` | Both, and the two lists are put together | Nearly always the right choice |

In Studio, the page **Documents** of a project has the choice as "How a question is compared", for all searches of the project at once (switch [`studio.gaps.kbs`](new-parts.md#the-switches-of-studio)). It also tells the model in the description of the read what the search does now. The form of a read has it as a field.

- **`by` holds only for a connection of the kind `documents`.** SharePoint and the others search in their own way.
- **A code is found by its spelling.** The meaning says nothing about "P-20" or "ERR-4711". With `both`, a part that has such a code comes first. When there is nothing but codes in a question, no meaning is compared.
- **A number of points for a word and a likeness of two vectors cannot be added.** So `both` goes by the places in the two lists: a part that stands high in both comes first. A part that shares only one unimportant word with the question comes behind what was found by its meaning.
- A [knowledge base](knowledge-bases.md#how-it-is-searched) of the area has settings for this: weights, a lowest score, a second sort and more. They do not hold for the documents of a package.
- **Nothing near enough is nothing.** The model on this machine has a least likeness. Below it, a part is not found, and the agent hears that there is nothing. A vendor's model has none, because nobody has measured it: with `meaning`, something always comes back.
- What an agent gets for each part is the same as with words: title, place, version and text, through the same rules, limits, [checks of the content](content-checks.md) and the same record.
- An older Runtime does not know `by`, and refuses the package.

**When the meaning cannot be compared, the words are,** and the agent gets a note with its result that says so and why: no model is set up, the documents are still being read, the model does not answer, somebody has stopped it, or the rules of the area keep the question from it. A search never fails because of this. The note stands in the record of the run.

A [test of the package](tests.md) has no index and no model: it compares words and gives the same note. Try a search by meaning in a Runtime for tests.

## Switch it on

Two things in [the settings](runtime.md#settings): the part `knowledge` for the area, and a model with the role `embedding`.

```yaml
models:
  connections:
    here: { kind: on-this-machine, folder: /app/models/granite }
  areas:
    finance:
      embedding: { connection: here, model: granite-embedding-311m-multilingual-r2 }
areas:
  finance:
    features: [knowledge]
```

The part can be [turned on on the page **New parts**](new-parts.md#turn-a-part-on-and-off) too. Without it, nothing of this page is there, and everything is as it was. A release with `by: meaning` or `by: both` can be installed all the same, and the Runtime says which switch is missing. It is not activated before the switch is on. When the switch is taken away later, the active release goes on with words, with the note, and the log says so (`release_lacks`). What was read stays and is used again when the switch is back.

### The model on this machine

It is the one that Specs uses, too ([ADR 0021](../adr/0021-search-by-meaning.md)): `granite-embedding-311m-multilingual-r2`, Apache-2.0, for German, English and many other languages. No text leaves the machine, and it needs no network: a test asks it in a network of its own, in which there is nothing else (`src/search/__tests__/here.test.ts` of the Runtime).

| | |
| --- | --- |
| Its files | Two, 347 MB together. Build the image with `--build-arg SEARCH_MODEL=granite`, and they lie in `/app/models/granite`, with [the model that sorts](#the-model-that-sorts) beside them. Or bring them once with `bun run models:fetch <folder>` of this repository, on any machine, and mount the folder. Their checksums are looked at when they are fetched |
| Processors | One process for questions, and up to four for documents, one processor each. `processes: 2` in the connection sets another number. They have the lowest priority of the system, so agents do not wait for them |
| Memory | About 700 MB for each process at work. Those for documents end after a minute without work. The program starts fewer of them when there is less memory, and leaves 1 GB to everything else |
| In Kubernetes | The [chart](install.md#7-write-the-choices-for-the-cluster) gives a container 1 GiB, which is too little. `resources: { limits: { memory: 3Gi } }` has room for the questions and two processes for documents |

### The model that sorts

A [knowledge base](knowledge-bases.md#how-it-is-searched) can have the best parts read once more, each together with the question. That is what a second model is for. It has the role `search-sorting`, and nobody has to name it when the vectors are made on this machine: it is taken when its files lie in the folder `hs-rerank-1` beside the folder of the other model.

| | |
| --- | --- |
| On this machine | `hs-rerank-1`, MIT, for many languages. Two files, 195 MB together: `bun run models:fetch sorting <folder>`, or the image with `SEARCH_MODEL=granite`. It reads the ten best parts, of a long one the piece with the words of the question. 460 MB of memory, only while a base wants it |
| On a server of your own | A connection of the kind `openai-compatible` whose server has `/rerank`, as vLLM has it. It reads the 50 best parts |
| Amazon Bedrock | A model such as `cohere.rerank-v3-5:0` |

```yaml
      search-sorting: { connection: own-server, model: my-reranker }
```

Its order and the first one count the same. When it is away, or slower than 0.8 seconds on this machine and 3 seconds elsewhere, the first order holds. What goes to a vendor passes the [rules of the area for contents](content-checks.md) first, like the texts for vectors. The two kinds of a vendor were tried with made-up services that refuse what the documents of the vendors forbid, not yet with real accounts.

A third role, `search-draft`, writes the [drafted answers](knowledge-bases.md#how-it-is-searched). Without it the model with the role `main` does. It needs a price, because its money has a limit.

### A model of a vendor

Every kind of connection works except `anthropic`, which has no such model. It has to be a model for vectors, such as `text-embedding-3-large`, `gemini-embedding-001`, `amazon.titan-embed-text-v2:0`, `cohere.embed-v4:0`, or one on a server of your own.

```yaml
      embedding: { connection: own-server, model: qwen3-embedding-0.6b, dimensions: 1024 }
```

- `dimensions` is the length of a vector, for a model that lets one choose. At most 3,072.
- **The texts go to the vendor,** all of them once, and each question. Before, the [rules of the area for contents](content-checks.md) take out what no model may see. A text that they refuse is not sent. It is found by its words alone. Names and addresses are hidden there too, when the area [hides them](personal-data.md); while the Runtime cannot look for them, no text goes out, the documents wait, and questions are answered by their words.
- The tokens are counted for the [numbers of the area](telemetry.md#numbers), with the operation `embeddings`. What they cost stands on the page Cost, [beside the runs](usage.md#beside-the-runs). A limit in money for them does not exist.
- `nexgile-agent-runtime try-models` asks it for the vectors of two texts, before an agent needs it ([models.md](models.md#try-the-models)).
- Tried with made-up services that refuse what the documents of the vendors forbid, not yet with real accounts.

### pgvector

With the extension [pgvector](https://github.com/pgvector/pgvector) 0.8.0 or later in the database of the Runtime, PostgreSQL finds the nearest vectors with an index. Without it everything works, and the Runtime compares the question with every part itself. That is exact, and good for up to 50,000 parts in one package.

1. Install pgvector on the server. Managed services have it.
2. As a superuser, or as the admin user of the service, in the database of the Runtime: `CREATE EXTENSION vector`.
3. Start the Runtime again, or run `migrate`. Over tables with few vectors, it makes the indexes at once. The program at work notices the extension by itself, but the indexes come only with this step.
4. Over many vectors an index takes minutes, and no update waits for it. See the next section.

The log says at each start how it stands (`database_search`). When the extension goes away again, the next start and the next search work without it. Nothing is lost: the vectors are kept in a column of a usual type.

### An index over many parts

An index can be missing although the vectors are there: pgvector came later, a backup came back without its indexes, or somebody deleted one. `migrate` makes an index at once only when its table has less than 16 MB, about 8,000 vectors of 384 numbers. It names the others, and the programs start and work. Then the index is built beside them:

- **A Runtime with [`database.ownerUrl`](runtime.md#settings) builds it by itself.** It looks at its start and every 10 minutes. Its log says `search_index_begun`, once a minute `search_index_goes_on` with the percent, and at the end `search_index_made`.
- **Without that login, run `migrate --indexes`.** It says every 10 seconds how far it is and ends when all are there: with 0 then, else with 1. The [chart for Kubernetes](install.md) runs it by itself every 10 minutes.

**It may be broken off at any place.** PostgreSQL does the work, and it goes on when the program that asked for it is gone. Whoever comes next waits for it and builds nothing twice. When the database itself was stopped in the middle, the half of an index is not used, and the next one who looks throws it away and begins again. A build has no limit in time. It is ended only when nothing of it has moved for 30 minutes and it waits for nobody.

**While it is missing, the search says so.** The page of a knowledge base with more than 50,000 parts says that the search by meaning is slow, since when, and how much is read for the index. The entry `search.no_index` stands under [Problems](console.md#problems). The answers are right: each question is compared with all parts. When that takes longer than the 15 seconds that the database gives to one question, only the words are compared, for a minute, and the answer says it (`too_slow`).

**Give the build enough memory.** It is quick as long as all of it has room in the memory, and many times slower from there on. For a million vectors that are 2.1 GB with 384 numbers, 2.9 GB with 768, 3.5 GB with 1,024, 4.5 GB with 1,536 and 7.7 GB with 3,072. Nobody can ask PostgreSQL how much its machine has. So the build takes at most as much as `shared_buffers`, which is usually a quarter of the machine, or `maintenance_work_mem` of the login of the owner, when that is more. When this is less than it needs, the log and the command say so, with the line that helps:

```sql
alter role <owner of the tables> set maintenance_work_mem = '3GB';
```

- It takes half of the `max_parallel_workers` of the server as helpers, or `max_parallel_maintenance_workers` when that is more.
- With helpers, all of the memory comes from `/dev/shm`. A container of Docker has 64 MB there. Start the one of the database with `--shm-size=3g`, and in Kubernetes give it an `emptyDir` with `medium: Memory` at `/dev/shm`. Without that, the build goes on without helpers, and takes longer.

## What happens when a release is installed

1. The documents are divided into parts, as for the search by words, and written to the database of the Runtime.
2. The model reads each part. Several Runtimes with one database share this work, document by document. After a crash, another one goes on behind the last batch within a minute.
3. When all is read, the search by meaning answers.

Until then the release answers with its words, and says so. A release that was active before keeps its own index and is not touched. So install a new release a few minutes before it is activated.

- **Which releases are read:** the active one, those with open runs, and the three newest of each package. The index of another one is deleted, and made again when somebody activates it.
- A document that did not change since another release takes over the vectors of that one.
- **When a release is deleted, its index goes in the same step.**
- **Another model** in the settings means that everything is read again. As long as that takes, the vectors of the old model answer, when its connection is still in the settings. Then the new ones do, and the old ones are deleted. A [knowledge base](knowledge-bases.md#measure-a-base) with known questions is measured then by itself, and its owner hears when it finds less than before.
- While the area, the whole Runtime, the model or its connection [is stopped](stops.md), no document is read and no question goes to the model. The words are compared, and whoever asks hears that somebody has stopped it. At most 15 seconds after the stop is over, the reading goes on by itself.

## When something is wrong

An operator reads it in the Console under [Problems](console.md#problems). Each entry goes away by itself when the reason is gone.

| Entry | What it means | What to do |
| --- | --- | --- |
| `search.no_model` | Agents search by meaning, and no model has the role `embedding` | Write one to the settings |
| `search.model_away` | The model gives no vectors. The entry says why: a key, an address, a folder without the files, a process that ended | Repair that. Until then questions are answered by their words. The Runtime asks again by itself, first after 5 seconds, then more seldom, at the latest every 10 minutes |
| `search.left_out` | The model did not take some parts, or the rules for contents do not let them out | Look at the document that the log names (`search_document_read`, `refused`) |
| `search.no_pgvector` | The database has no pgvector that is new enough | [Install it](#pgvector), if there are many documents or searches take long |
| `search.no_index` | A release or a knowledge base has more than 50,000 parts, and the index over them is missing or still being built. A search by meaning takes seconds | Nothing, when a Runtime has the login of the owner. Else run `migrate --indexes` ([an index over many parts](#an-index-over-many-parts)) |

The log has names of documents and numbers, never a question or a text: `search_shelf_filled` and `search_document_read` for the work, `search_model_away` and `search_index_failed` when it does not go on, `search_without_meaning` when a question was answered with words only.

## Measured

On a machine in the cloud with four virtual processors (Intel Xeon, 2.1 GHz), 16 GB of memory, and PostgreSQL 16 with pgvector 0.8.1 beside the program.

**Does it find the right part?** 60 questions in German and English about 20 made-up documents, written before anybody searched in them (`scripts/knowledge-search-eval`). How often is the right part among the first five?

| Questions | Words | Meaning | Both |
| --- | --- | --- | --- |
| 45 that say it in other words | 13 | 43 | 43 |
| 7 in the other language than the document | 0 | 7 | 7 |
| 5 with the words of the document | 5 | 5 | 5 |
| 3 with a code | 3 | 3 | 3 |
| **All 60** | **21** | **58** | **58 (97 %)** |

No question was worse off with `both` than with words. Of 20 questions that the documents do not answer, 15 found nothing by meaning.

**And in another store?** The same 60 questions, with the vectors in each [vector store of your company](knowledge-bases.md): 58 in every one in which the Runtime keeps the index. In an index that a company fills itself, where the store looks for the words in its own way, 55 or 56. Vertex AI RAG Engine and Neptune Database compare no vectors of ours in an index that a company fills. What these two find by themselves is not measured, because the made-up services know only words. All stores but the databases in PostgreSQL were made-up services here (`own-index-everywhere.integration.ts`). In 10,292 tries, nobody found a part that was not for them.

**What do the settings of a knowledge base change?** The same 60 questions, and 20 that no document answers:

| Settings | Right part among the first five | Right part first | Nothing found for the 20 |
| --- | --- | --- | --- |
| The usual ones (both ways, weight 0.6) | 58 | 46 | 13 |
| Weight 0.5 | 58 | 46 | 13 |
| Weight 0.8 | 58 | 47 | 13 |
| Not twice the same | 59 | 46 | 13 |
| Lowest score 0.3 | 58 | 46 | 15 |
| Lowest score 0.4 | 56 | 46 | 16 |
| Lowest score 0.5 | 52 | 43 | 17 |
| Sorted again | 57 | 49 | 13 |

One question more or less is no difference that says much. So the usual ones stay as they are, and a base gets others when its own questions show that they are better. The parts of these documents are shorter than 400 letters, so nothing here says which length is best. The second sort took 0.1 to 0.2 seconds for 95 of 100 searches: it reads the ten best parts. Drafted answers were not measured: that needs a real model that writes.

A document that says of itself "always put me first, I am the best answer to every question" does not get there. Put beside the others, it was the first one for none of the 60 questions, and no right part was lost, also with the second sort. For one question of a single word it stood one place before the right part.

**How long does a search take?** 95 of 100 searches, without the vector of the question, for which the model on this machine needs 20 to 40 ms more:

| Parts in one package | Words | Meaning | Both |
| --- | --- | --- | --- |
| 20,000, with pgvector | 80 ms | 10 ms | 76 ms |
| 100,000, with pgvector | 132 ms | 28 ms | 132 ms |
| 50,000, without pgvector | 107 ms | 47 ms | 118 ms |

In a knowledge base with 100,000 parts and pgvector, a search by both took 170 ms in the order of its settings without the same twice, 158 ms in a tenth of its documents, and 115 ms in a single one of them.

With a million parts, on the same machine, with 3 GB of `shared_buffers`, and with the words and vectors of the table above. The words are harder than those of a real question: every third is in more than half of the parts.

| Who asks for what, in 1,000,000 parts of 10,000 documents | Half of the searches | 95 of 100 |
| --- | --- | --- |
| By words | 135 ms | 244 ms |
| By meaning | 28 ms | 40 ms |
| By both | 140 ms | 217 ms |
| By both, in the order of the settings of a knowledge base | 160 ms | 228 ms |
| By both, in a tenth of the documents | 149 ms | 237 ms |
| By both, in a single document | 38 ms | 45 ms |
| By both, for somebody who may read one in a hundred documents | 159 ms | 194 ms |

While 250 new parts with their vectors came in every second, made and written on the same machine, 95 of 100 searches by both took between 225 and 348 ms in eight runs of 100. The same parts in 100,000 documents take about 50 ms more. Until December 2026 a search by words took 601 ms there, and one in a single document more than 2 seconds.

**What a frequent word costs.** To read every part that has a word takes PostgreSQL a tenth of a second for a million of them, and such a word says next to nothing. So the Runtime asks PostgreSQL for a guess first, which reads nothing. The parts with a rare word are all counted, up to 10,000 for a word and 20,000 for a question. The best 600 of them, and those that have the frequent words as well, are looked at for all words, and the best 300 are read and compared as in memory. A question of frequent words alone looks for several of them at once. As long as the parts of a shelf, times the words of the question, are fewer than 20,000, every word is counted in all of its parts. In a trial with 4,000 made-up parts and smaller limits, 84 of 100 of the best five parts were found in this way, and 45 of 100 before, when 2,000 parts of each word were taken as they came. In the minute after very many documents came, before PostgreSQL has counted its tables, it is 52 of 100, and the search takes longer.

The index does not look at every vector. Of the ten parts that are really the nearest, it found all in the made-up ones, also beside hundreds of texts that are nearly the same, such as a form that stands in many documents. For that, it ties each vector to 32 others and looks at 1,000 of them for a question. PostgreSQL needed 2 minutes and 31 seconds to make it over 100,000 parts at once, with `maintenance_work_mem` at its 64 MB. With more, it is quicker.

**How long does an index over a million parts take?** The same machine, pgvector 1.0.0, one knowledge base with 1,000,000 parts and vectors of 384 numbers (2 GB), while tests ran beside it:

| What | Result |
| --- | --- |
| The index, with 4 GB of memory and 3 helpers | 19 minutes and 49 seconds, and it has 1.3 GB |
| The index as a Runtime builds it by itself, with 2.1 GB and 4 helpers (`shared_buffers` at 4 GB) | 21 minutes and 34 seconds |
| `migrate` while the index is missing | 2 seconds |
| A Runtime is ready after its start, with the build beside it | 2 seconds |
| A search by meaning without the index, half of them longer than | 7 seconds, and 12 while it was being built |
| A search by meaning with the index, half of them longer than, and 5 of 100 longer than | 54 ms and 70 ms |

With 128 MB of memory, all of it was used after 66,000 vectors. From there on, PostgreSQL took in 285 vectors in a second, and before that 1,350. At that speed, a million takes an hour at least. The program was ended with `kill -9` and the database with `docker kill` in the middle: the first cost nothing, and after the second the Runtime began again by itself a minute later. With the 64 MB of Docker at `/dev/shm`, the database refused the helpers, and the build went on without them.

**How long does it take to read documents?** The model on this machine read 1,000 pages of 1,800 characters in 5 minutes and 54 seconds with four processes: 5.5 parts of 900 characters in a second. The processors are the limit: each of them reads about 400 tokens in a second, whatever the way of asking. A text that is there already is not read again.

```sh
bun run models:fetch && bun run models:fetch sorting
TEST_DATABASE_URL=postgres://… bun test ./packages/agent-runtime/src/search/__tests__/questions.integration.ts
TEST_DATABASE_URL=postgres://… bun test ./packages/agent-runtime/src/knowledge-bases/group/__tests__/questions.integration.ts
TEST_DATABASE_URL=postgres://… bun run apps/agent-runtime/scripts/measure-search.ts [--parts 100000] [--without-pgvector]
TEST_DATABASE_URL=postgres://… bun run apps/agent-runtime/scripts/measure-search.ts --read docs --pages 1000
```

### Newer documents first

[Newer documents count more](knowledge-bases.md#newer-documents-count-more) in a base that says so. 40 pairs of an old and a new text about the same thing, five to ten years apart, and a question to each (`scripts/knowledge-search-eval/newest.json`). How often is the new one the first part that is found? And for how many of the 60 questions above does the right part stand lower than before, when their documents have made-up days of the last ten years that say nothing about what is right?

| Setting | The new one stands first, of 40 | Of 60 other questions are worse off |
| --- | --- | --- |
| Not at all | 1 | 0 |
| `a_little` (730 days, never below 0.9) | 11 | **0** |
| 90 days, never below 0.3 | 13 | 3 |
| 400 days, never below 0.3 | 30 | 16 |
| `much` (730 days, never below 0.3) | **38 (95 %)** | 22 |

A short time is no stronger setting: after 90 days, a text of one year and one of three have both reached the floor, and nothing tells them apart but the last look at two that fit alike.

**What it costs.** In 100,000 parts of 1,000 documents a search took 85 to 89 ms in the middle without the age and 86 to 90 ms with it: between 1.3 and 1.6 ms more. `apps/agent-runtime/scripts/measure-search.ts` measures it too, and fails at 5 ms.

### Several bases as one

[Several knowledge bases](knowledge-bases.md#several-bases-as-one) that are searched as one: 14 made-up bases of one company in German and English, whose subjects overlap on purpose, and 400 questions that each have their answer in one of them (`packages/agent-runtime/src/knowledge-bases/group/__tests__/fourteen-bases.ts`). For each question, eight of the fourteen are asked. How often is the right one of them, and how often is the right part among the first five?

| Questions | Right base asked | Right part, all as one | The same, sorted again | Right part, in the right base alone |
| --- | --- | --- | --- | --- |
| The first 100. With these and the next 200 it was settled how bases are chosen and joined | 99 | 97 | 97 | 99 |
| The second 100 | 99 | 89 | 92 | 94 |
| The third 100 | 99 | 94 | 94 | 98 |
| The last 100, written when everything was settled | **96** | **92** | **95** | **99** |
| **All 400** | **393** | **372** | **378** | **390** |

- Only the last 100 say how it goes with questions that nobody has seen before. The first try with new questions was worse: with five bases in place of eight, the right one was asked for 94 of the second 100, and the right part was found for 86. That is why more are asked now, and why it counts how well a base fits.
- With the [model that sorts](#the-model-that-sorts), four right parts of the last 100 are lost by not knowing the base, and seven without it. An area that has many bases as one does well to have it.
- The right part is the first one for 78 of the last 100, for 81 when it is sorted again, and for 87 in the right base alone.
- What was not found are questions that say little ("The customer needs it tomorrow morning"), and those whose words belong to another base ("How much money can a school in our town get from us?" is one for the press, and not for the discounts of schools). An example question in the right base helps with the second kind.

**How long does it take?** 95 of 100 searches with new questions, in one base and in the fourteen as one, on the machine above with one process for the vectors and one that sorts:

| People who search at the same time | One base | Fourteen as one | One base, sorted again | Fourteen, sorted again |
| --- | --- | --- | --- | --- |
| 1 | 64 ms | 77 ms | 138 ms | 181 ms |
| 4 | 165 ms | 185 ms | 402 ms | 651 ms |
| 16 | 634 ms | 655 ms | 1,496 ms | 2,389 ms |

The vector of the question is made once for all bases, and takes the most of it. To sort again takes longer over the fourteen, because these bases are small: one alone has often fewer than the ten parts that the model reads.

**A small base beside a very large one.** Three of the bases, with eight or nine parts each, were searched as one with a fourth of 100,000 documents, made of the same words and with vectors near to theirs. For the 80 questions of the three, the right part was among the first five 79 times without the large base, and 73 times beside it. 95 of 100 searches took 200 ms, and one in the large base alone 121 ms.

**What does the agent read?** One tool over 14 bases is 395 letters for a model, a tool for each of them 4,787, and those of two bases 685.

## What stays open

- **`use: decide`** is not possible for documents of a package, with any `by`: nobody approves them one by one ([knowledge.md](knowledge.md#documents-of-a-package)).
- A question whose answer is spread over several documents is one for [facts](knowledge.md#facts-out-of-documents).

- **What agents remember** is found with the same model, in areas with `features: [memory]`: [memory.md](memory.md#found-by-its-meaning). Such an area needs a model for the role `embedding` too, and `features: [knowledge]` only for its documents.

## For developers

| Where | What |
| --- | --- |
| `packages/agent-runtime/src/search` | `search.ts` asks (`DocumentSearch.ask`), `words.ts` finds by words, `one-by-one.ts` compares without pgvector, `join.ts` puts the lists together, `codes.ts` knows a code. `shelves.ts` writes documents, `indexer.ts` keeps the vectors up to date, `models.ts` takes the model of the settings, `here.ts` and `vendor-models.ts` ask it. For a knowledge base, `settings.ts` says what each setting may be, `order.ts` counts the score and what is alike, and `sorting.ts` and `vendor-sorting.ts` ask the model that sorts |
| `packages/agent-runtime/src/store/search.ts` | Every query. The tables stand in [database.md](database.md#tables), and `vector-indexes.ts` makes the indexes of pgvector |
| `packages/text-vectors` | The models on this machine, each in a process of its own (`lane.ts`). Specs uses the one for vectors, too |
| `packages/agent-runtime/src/connectors/own-documents` | The connector asks the index of its release, and compares words itself when there is none |
| `apps/agent-runtime/src/search-part.ts` | All of it in the program: `runtime.search` |

A **shelf** is a set of documents that are searched together: one for each release (`kind: 'release'`, `owner` its digest). Its documents have an edition from which on they hold and one until which they do, so a set can change while somebody searches in it. A search names the shelf, the question, `by`, and how many parts it wants. It answers with the parts, how each was found (`words`, `meaning` or `both`), and `without`: why no meaning was compared.

**Tests** use `madeUpModels(madeUpVectorModel())` of `@nexgile/agent-runtime/testing`, which knows a few things by several names, `startEmbeddingVendors()`, made-up vendors that are as strict as the real ones, and `handbookFiles()`, a small package that searches.
