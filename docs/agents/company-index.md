# An index of your company

A [knowledge base](knowledge-bases.md) is usually searched in the database of the Runtime. It can also be searched in a vector store that your company runs or rents. There are two ways, and both change only where a search looks. Rights, limits, content checks and the record stay the same.

| `use` | For whom | What happens |
| --- | --- | --- |
| `read` | The company has an index already, with parts and vectors that another program made | The Runtime searches in it. It never writes there |
| `write` | The knowledge base has documents of its own, and their vectors are to lie in a store of the company | The Runtime makes an index for itself there, keeps it up to date, and takes it away again |

It needs the parts `knowledge` and `outside_index` in the area, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or from its [settings](runtime.md#new-parts-of-an-area), and `settings` when somebody wants to do it on a page. Without `outside_index` every base is searched in the database of the Runtime, also one that was connected before: an agent then finds nothing in a base that only read an index. What was connected is there again with the part.

## What can be connected

| `store` | Finds by | Signs in with | Writes |
| --- | --- | --- | --- |
| `pgvector`: PostgreSQL with [pgvector](https://github.com/pgvector/pgvector) | Meaning and words | Password, certificate, managed identity | Yes |
| `yugabytedb`: [YugabyteDB](https://docs.yugabyte.com/stable/additional-features/pg-extensions/extension-pgvector/) 2025.1 or later | Meaning and words | Password, certificate | Yes |
| `arangodb`: [ArangoDB](https://docs.arango.ai/arangodb/stable/indexes-and-search/indexing/working-with-indexes/vector-indexes/) 3.12.10 or later, started with `--vector-index true` | Meaning and words | Name and password, key | Yes |
| `singlestore`: [SingleStore](https://docs.singlestore.com/db/v10/reference/sql-reference/vector-functions/vector-indexing/) 9.0 or later | Meaning and words | Name and password | Yes |
| `neo4j`: [Neo4j](https://neo4j.com/docs/cypher-manual/current/indexes/semantic-indexes/vector-indexes/) 5.26 or later, also the hosted one (Aura) | Meaning and words | Name and password | Yes |
| `azure-ai-search`: [Azure AI Search](https://learn.microsoft.com/azure/search/vector-search-how-to-query) | Meaning and words | Managed identity, key, OAuth | Yes |
| `opensearch`: [OpenSearch](https://docs.opensearch.org/latest/) | Meaning and words | Signed requests of AWS, name and password | Yes |
| `elasticsearch`: [Elasticsearch](https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-knn-query) | Meaning and words | Key, name and password | Yes |
| `qdrant`: [Qdrant](https://qdrant.tech/documentation/search/search/) | Meaning. Words only as "has it or not" | Key | Yes |
| `weaviate`: [Weaviate](https://docs.weaviate.io/weaviate/api/graphql/migration) | Meaning and words | Key, OAuth | Yes |
| `milvus`: [Milvus](https://milvus.io/api-reference/restful/v2.6.x/v2/Vector%20(v2)/Search.md) | Meaning, and words where the collection has the function `BM25` | Name and password, key | Yes |
| `pinecone`: [Pinecone](https://docs.pinecone.io/reference/api/2026-10/data-plane/query) | Meaning, and words in an index with documents | Key | Yes |
| `mongodb-atlas`: [MongoDB Atlas](https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage/) | Meaning and words, each with a search index | Name and password, managed identity | Yes |
| `vertex-ai-search`: [Vertex AI Search](https://docs.cloud.google.com/generative-ai-app-builder/docs/introduction), which Google calls Agent Search, too | The whole question, in an order of its own | [Without a key, or the key file of a service account](#sign-in-at-google) | Yes |
| `rag-engine`: [RAG Engine](https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine) of Google | The whole question, by its meaning only | [Without a key, or the key file of a service account](#sign-in-at-google) | Yes, [as files](#a-corpus-of-our-own) |
| `neptune`: Neptune Database, for facts in a graph | Words only, as "has it or not" | Signed requests of AWS | No |
| `neptune-analytics`: [Neptune Analytics](https://docs.aws.amazon.com/neptune-analytics/latest/userguide/vectors.topK.byEmbedding.html) | Meaning. Words only as "has it or not" | Signed requests of AWS | No |

Where a store only says which parts have a word, the Runtime orders them by the words that stand in them. What an index cannot do, its test says in a sentence, before anybody works with it.

**How far this was tried.** Each store passes the same list of tests against a strict made-up service of ours (`infra/dev/fake-indexes`). PostgreSQL, YugabyteDB, ArangoDB, SingleStore, Neo4j, OpenSearch, Elasticsearch, Qdrant, Weaviate, Milvus, MongoDB Atlas and Pinecone pass it against the program itself, too, in a container on one machine. Azure AI Search, Neptune, Vertex AI Search and the RAG Engine have no such program: they were tried with a made-up service only, until somebody with an account has done the steps in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960) and [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

### What each store does itself

`there`: the store does it. `here`: the Runtime does it, because the store cannot, or because what it takes stays in the Runtime. `no`: nobody does it, and the test of the connection says so. The page **Where the index of a knowledge base lies** shows the same as **What each store can do**, as the Runtime says it (`does` in the answer of `GET …/knowledge-bases/<base>/index`).

- **Words** and **meaning**: finds the parts, and puts the best ones first.
- **Filter**: keeps to the conditions of a search, before it takes the best ones.
- **Rights**: leaves out what a person may not see, before it takes the best ones. Whoever does it, the Runtime compares what was found with the rights once more.
- **Rebuild**: an index of our own is made anew beside the one of before, which answers until the new one is whole. An index that is there already belongs to the program that writes it.

| Store | Words, `read` | Meaning, `read` | Filter, `read` | Rights, `read` | Words, `write` | Meaning, `write` | Filter, `write` | Rights, `write` | Rebuild, `write` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `pgvector` | there | there | there | there | here | there | here | there | no gap |
| `yugabytedb` | there | there | there | there | here | there | here | there | no gap |
| `singlestore` | there | there | there | there | here | there | here | there | no gap |
| `azure-ai-search` | there | there | there | there | here | there | here | there | no gap |
| `opensearch` | there | there | there | there | here | there | here | there | no gap |
| `elasticsearch` | there | there | there | there | here | there | here | there | no gap |
| `qdrant` | here | there | there | there | here | there | here | there | no gap |
| `weaviate` | there | there | there | there | here | there | here | there | no gap |
| `milvus` | there | there | there | there | here | there | here | there | no gap |
| `pinecone` | there | there | there | there | here | there | here | there | no gap |
| `mongodb-atlas` | there | there | there | there | here | there | here | there | no gap |
| `neo4j` | there | there | there | there | here | there | here | there | no gap |
| `arangodb` | there | there | there | there | here | there | here | there | no gap |
| `neptune` | here | no | there | there | – | – | – | – | – |
| `neptune-analytics` | here | there | there | there | – | – | – | – | – |
| `vertex-ai-search` | there | there | there | there | here | there | here | there | no gap |
| `rag-engine` | no | there | there | there | here | there | here | here | no gap |

In an index of our own lie only the vectors, the document they belong to and who may read it. So the Runtime looks for words in its own database, and turns the conditions of a search into the list of the documents that fit, which the store then keeps to.

## Connect one on a page

An administrator of the area does it under **Knowledge bases**, in the tab **Sources** of the base: **Where the index is kept**, then **Connect**. The area needs the part `settings` for that. Without it, the page shows what the settings file says and who can change it.

1. Choose the store on the page **Where the index of a knowledge base lies**. The first ones stand there as cards, and the last card shows the others. The table [**What each store can do**](#what-each-store-does-itself) stands beside the form, with two buttons below it: **Use an index that is there** and **Make a new one**. When the base has documents already, the page offers only what the Runtime can write into, because nobody would find these documents in an index of somebody else.
2. Write the address, how the Runtime signs in and the name of the index, and give the secret. The secret goes into the [vault](secrets.md) and is never shown again. With a managed identity or signed requests there is none.
3. Nobody knows the name of the index? For Vertex AI Search and the RAG Engine leave it out and press **Look at it**: the page lists what is there, up to 300 of them, and one press chooses one and tests it. Nothing is changed over there.
4. **Test it.** The Runtime reads ten parts and proposes which field is which. Above the fields the page shows how much is in the index, up to three titles of parts that you may see yourself, whether the store has an order of its own, who holds the rights by person, and what works differently there. The table shows for each of our fields what was found there. Choose another field where it is not right, and test again. For an index that the Runtime will write itself, the test makes a small one there, writes, searches, and deletes it.
5. Without a field for "Who may see it", tick that everybody may see all of it, and say why.
6. **Keep it**, with a reason for the record. This is possible only after a test in which a search found something, or that found an empty index, and with the settings as they were tested.

Agents and people search there within five seconds. In the base, **Sources** and **Documents** name the index, and **Test a search** shows what an agent would find for you. The connection itself, with its test and its record of changes, stands under **Connections**, too.

The first index of a base holds at once. Later, a second administrator has to agree when a change could show parts to other people, or leads somewhere else:

- another address, or another way to sign in,
- another field for the rights, something else in it, or another word for everybody,
- another index, while everybody may see all of it,
- the confirmation that everybody may see all of it,
- the confirmation that the texts of the documents may lie in the store, too,
- the tick **The store is there for tests**.

Until then the base is searched where it was before. **Take the index away** needs nobody else, and leads back to the database of the Runtime.

**Does the store do all of it?** [**Check everything**](check-a-connection.md#from-the-page-of-a-database-an-index-a-model-or-a-check-of-texts) on the page of the connection asks it step by step, and only reads. With the tick **The store is there for tests**, in an area for tests, it can also make an index of its own there with 10,000 parts, search in it, and take it away again.

**Try it on your machine.** `bun run agents:dev --features=knowledge,outside_index,settings` also starts a made-up Qdrant, Azure AI Search, OpenSearch, Vertex AI Search, RAG Engine, Neo4j, SingleStore and ArangoDB with the handbook of a help desk, cut into parts already. http://127.0.0.1:4180/_dev says what to type into the page. Two of the parts are for `finance-lead` and `finance-head` only, so sign in as different people and ask for the bonus of the sales team. With `bun run models:fetch` before it, the search by meaning works there, too.

The same is there as routes: `GET` and `PUT …/knowledge-bases/<base>/index`, `…/index/test`, `…/index/there` (which ones there are) and `…/index/take-away` ([runtime-openapi.json](runtime-openapi.json)).

## Read an index that is there already

A knowledge base that reads an index has no documents of its own. Make a new one for it, and give it its title, its owner and the roles that search in it as usual. Then [connect it on the page](#connect-one-on-a-page), or name the index in the settings file of the area:

```yaml
areas:
  finance:
    features: [knowledge, outside_index]
    connections:
      help-desk-index:
        kind: index
        settings:
          base: help-desk
          use: read
          store: azure-ai-search
          url: https://acme-search.search.example.com
          sign_in: machine
          index: help-desk-v3
          fields: { text: content, vector: content_vector, title: title, address: url, rights: groups, date: changed_at }
          rights: groups
          everybody: all-staff
```

| Setting | What it says |
| --- | --- |
| `base` | The knowledge base that is searched there. One base has one index |
| `url`, or `host`, `port`, `database` | Where the store is. A database has no address with `https:`, and is named by its machine |
| `user` | The account whose password is the secret |
| `sign_in` | `key`, `password`, `certificate`, `machine`, `none`, `{ machine: { identity, audience } }`, `{ oauth: { token_url, client_id } }` or `{ aws: { service, region } }`, as the store knows it. The secret itself stands beside the settings as `secret`, or an administrator gives it on the page ([secrets.md](secrets.md)) |
| `index` | Its name. In PostgreSQL a table or a view, with its schema or without. In OpenSearch and Elasticsearch it can also be one name for several indexes: then only fields that all of them have in the same way can be chosen. In MongoDB `database.collection`, in SingleStore a table or a view, with its database or without, in ArangoDB a collection, in Neo4j the label of the nodes that are the parts, in Milvus also `database.collection`, in Weaviate also `Collection/customer`, in Pinecone the namespace, in Neptune a label. In the RAG Engine it is the number of the corpus, which stands beside its name in the console of Google |
| `fields` | Which of its fields is which of ours: `text`, `vector`, `title`, `address` (where a person reads the whole of it), `rights` (who may see it) and `date` (when it was changed last). Only `text` has to be there. What lies in something else is named with points: `metadata.source`. In Neo4j `PART_OF.title` is the title of the one node to which the relation `PART_OF` of a part leads |
| `rights` | What stands in the field of the rights: `groups` of your sign-in service, `emails` of people, or `roles` of the area |
| `everybody` | The word that stands there when everybody may see a part, if there is one |
| `project`, `region` | Only at Google, in place of an address: the project, and where its data is. Vertex AI Search is in `global`, `eu` and `us`, and the RAG Engine in single regions such as `europe-west3`. Another one is refused before it is asked |
| `ask_as_person` | Only for Vertex AI Search. See [below](#vertex-ai-search) |
| `open_to_all` | Only without a field for the rights. See [below](#who-may-see-a-part) |
| `model` | The model that made the vectors, when it is not the one of the area: `{ connection, model, dimensions }`, as [models.md](models.md) names one |
| `texts` | Only with `use: write`. See [below](#the-texts-of-the-documents) |
| `tls`, `ca`, `at_once`, `per_second` | As for other [connections](http.md): the certificate of a company, and how many questions the store gets at the same time and within a second |

**A pooler in front of PostgreSQL**, such as PgBouncer, may give each transaction another connection: a search says all that it needs in its own transaction. With `pool_mode = statement` it does not work.

**A large table in PostgreSQL** needs three indexes: over the vectors (`hnsw` or `ivfflat`), over the words (`gin (to_tsvector('english', content))`, in the language of the texts) and over the field with the rights (`gin`). Tried on 29 December 2026 with 10 million parts: the three that a person might see were found in 31 ms, and a question whose words stand in every part took 1.4 seconds. Without an index for words, a table of more than 20,000 parts is searched by meaning only. A word that stands in more than 20,000 parts is left out while the question has a rarer one. A table in partitions and a view can be searched, too. A view has no index of its own, so a large one is searched by meaning only.

**YugabyteDB** is asked as PostgreSQL is, and these things are different. Its port is 5433 when the settings name none. The version 2024.2 has no index over vectors, so it is refused at the setup with the version that is needed. A vector has 32 bits for each number, and one with up to 16,000 of them has an index (`using ybhnsw`). A table of yours needs that index and, for words, one with `using ybgin (to_tsvector('english', content))`. An index with `ybgin` finds one word or one group at a time, so the Runtime asks for several of them one by one in the same question. For a condition that few parts fit, it finds these parts first and compares each one, which is exact.

**ArangoDB** is asked over HTTP, in one of its databases: `url` is the address of its coordinator or of the single server, and `database` the name. `index` is a collection. What it needs, and what it does:

- The version 3.12.10 or later. In an earlier one the index over vectors cannot be asked with a condition, so it is refused at the setup with the version that is needed. The program has to be started with `--vector-index true`; without it the test says so.
- A collection of yours has an index of the type `vector` over the field with the vectors, best one with `cosine`, and a view of the type `arangosearch` in which the field with the text has an analyzer that cuts it into words, such as `text_en`. Without an index the vectors are compared one by one, which is exact and slow for many of them. Without a view there is no search by words. An index over the field with the rights (`groups[*]`) makes a large collection quick.
- Up to 10,000 parts that fit are compared one by one. Beyond that the index finds them, and if its groups hold too few parts that this person may see, all are compared.
- The index of our own learns once how the vectors lie. So the Runtime makes it when there are more than 10,000 parts, and a new one beside it each time when there are four times as many. The older one goes when the new one is ready.
- The key is a token (JWT) of an account. ArangoDB lets it end, so an account of its own with a password is better for work that goes on.

**SingleStore** is asked as MySQL is, on the port 3306 when the settings name none, and with encryption unless `tls` says otherwise. What it needs, and what it does:

- The version 9.0 or a later one: the vendor does not look after the ones before it any more, and they are refused at the setup with the version that is needed. A MySQL is refused, too, because it has no index over vectors that the Runtime knows.
- A table of yours has a column of the type `VECTOR(n, F32)`, and a large one a `VECTOR INDEX` over it. With `DOT_PRODUCT` the vectors need the length 1. Columns with `F16` and `F64` are read, too, and ones with whole numbers (`I8` to `I64`) are not. Without an index the vectors are compared one by one, which is exact and slow for many of them.
- For words, the column with the text has a `FULLTEXT` index, best one `USING VERSION 2`. The older kind of it works, too. A new row is found by its words after a moment, and at once after `OPTIMIZE TABLE … FLUSH`.
- The groups of a part lie in a column of the type `JSON`, as a list, or in a text when there is only one. "Legal" and "legal" are two groups, also in a table whose texts are compared without a difference between large and small letters. A moment (`DATETIME`) has no zone there and is taken for one of UTC.
- A row without a key over one column is known by what is read of it. When its text changes, an older link to it leads nowhere.
- The index gives what lies nearest, and then the conditions take out what this person may not see. From the version 10 on, SingleStore goes on by itself until it has enough. Before it, the Runtime asks once more without the index when too few are left, which takes longer.
- A question that nobody waits for any more is ended over there, too.

**Neo4j** is asked in Cypher over Bolt, with encryption unless `tls` says otherwise. The same connection reaches the graph for facts out of documents. What it needs, and what it does:

- The version 5.26 or a later one. An older one is refused at the setup with the version that is needed.
- With a `port` it is one machine, and the port of Bolt is 7687 as long as nobody has changed it. Without a port, `host` is the name of a cluster or of a hosted database, which says itself where its machines are and which of them takes a change.
- The parts are the nodes with one label. Nothing says there which properties such a node has, so the first 20 of them show it. The properties of a neighbour belong to a part, too, when each part leads to only one of that kind, such as its document.
- For the meaning a `VECTOR INDEX`, for words a `FULLTEXT INDEX`, each over this one label. A list of numbers and the newer type for vectors are both read. While an index is being built, and in a graph with up to 2,000 parts, the vectors are compared one by one. One without a length, or of another size, is left out.
- The index gives what lies nearest, and then the conditions take out what this person may not see. When too few are left, the Runtime asks for more, and then compares all that fit.
- A property with the rule that no two nodes have the same value (`IS UNIQUE`) is the key of a part. Without one, a part is known by the id that the database gives it, which it can give to another node after this one was deleted.
- An index of our own is nodes with a label such as `nexgile_handbook`, each with a relation `PART_OF` to a node of its document. Nodes, labels and indexes that are not ours are not touched. A vector may have up to 4,096 numbers.

An agent searches in it like in every other base, and its answer names the title and the address of the part. The address opens the page of the source in the browser, because the Runtime has no copy of the document.

### Who may see a part

Every question names the groups, the address or the roles of the person for whom an agent works, and the store gives back only parts that have one of them. The Runtime looks at each part once more before anybody sees it, leaves out what does not fit, and writes `index_gave_other_parts` into its log.

- The groups are those of the last sign-in of the person. A person whose account was switched off has none.
- A part with nothing in the field of the rights is found by nobody. With `everybody`, a part that has this word is found by everybody who may search in the base.
- A run that works for nobody finds only what everybody may see.

**An index without a field for the rights** can be connected when an administrator says so, with a reason: `open_to_all: { reason: "Only the public price lists" }`. Then everybody who may search in the base sees everything in the index. The reason stands in the [record of changes](changes.md).

### Vertex AI Search

`index` is the name of a data store, with `collection/` before it when a connector of Google has made a collection for it. All four kinds can be read:

| What is in it | What a part is |
| --- | --- |
| Rows of a table | One row, with all its fields |
| Documents that Google has cut into chunks | One chunk, with its pages |
| Documents that are not cut | Up to three passages of a document, with their pages. That needs an app with the features of the Enterprise edition, which has only this data store. Without one, a sentence or two |
| A website | The same as a document that is not cut. For whole passages it also needs "advanced website indexing" |

```yaml
        settings:
          base: handbook
          use: read
          store: vertex-ai-search
          project: acme-knowledge
          region: eu
          sign_in: machine
          index: handbook_1719
          fields: { text: (text), title: (title), address: (address), rights: groups }
          rights: groups
```

- What is no field there has a name of ours in brackets: `(text)`, `(title)` and `(address)` of a document, and `(row)` for everything in a row of a table.
- It takes the whole question and puts what it finds in an order of its own. So the [weight of the words and of the meaning](knowledge-bases.md) that the base sets changes nothing here. For the same reason the page asks for no vector and no model. When the settings name a field with vectors of your own all the same, the Runtime compares these, too, and joins both orders as for every other store.
- **Rights by person** are held by a field that is `indexable` and `retrievable` in the schema of the data store, as in every other index. A data store with access control, or of a connector to Google Workspace, is different: it shows each person what they may see at the source. The Runtime then asks in the name of the person, when an administrator ticks **Ask it in the name of each person** (`ask_as_person: true`). That needs a sign-in service whose addresses Google knows. A run that works for nobody finds nothing in it.
- A condition with the beginning of a word compares 12 letters at most, and one with a time needs a field of the type `datetime`. The Runtime refuses the others with a sentence, and never leaves a condition out.
- Google finds a document usually within seconds after it was put there, and sometimes only after hours.
- 300 questions a minute are the limit of Google for one project and region. `per_second` keeps the Runtime below it.

### RAG Engine

`index` is the number of a corpus. A part is one piece of a file, with its pages.

```yaml
        settings:
          base: handbook
          use: read
          store: rag-engine
          project: acme-knowledge
          region: europe-west3
          sign_in: machine
          index: "4611686018427387904"
          fields: { text: (text), title: (title), address: (address), rights: groups }
          rights: groups
```

- `(text)`, `(title)` and `(address)` are what every file has.
- **It compares only what is meant**, with a model that belongs to the corpus. It looks for no words, so a name or a number can be missing in what it finds. It also always gives the nearest parts, even when none of them fits.
- **Rights by person** are held by a [field of the files](https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/use-metadata-search), which is a list of texts such as `groups`, with a value for each file. Google gives no such value back, so the Runtime cannot look at it once more: the filter that it sends is the only one. For the same reason the test takes its examples from a search with your own rights.
- Google calls these fields a preview. The way to run the RAG Engine that it calls "serverless" does not have them, and so holds no rights by person. Such a corpus can only be connected when everybody may see all of it.
- A corpus that itself asks a data store of Vertex AI Search is refused: connect that data store.
- The Runtime refuses with a sentence what a filter there cannot say: the beginning of a word, and whether a field is empty.

### Sign-in at Google

| `sign_in` | What the Runtime uses |
| --- | --- |
| `machine` | No key. On a machine of Google the service account of that machine. Everywhere else the file that `GOOGLE_APPLICATION_CREDENTIALS` of the Runtime names: the configuration of [Workload Identity Federation](https://docs.cloud.google.com/iam/docs/workload-identity-federation), which has no secret in it, or a key file |
| `key` | The key file of a service account, as the secret. Google itself advises against keys where there is another way |

A configuration of Workload Identity Federation can name a file or an address from which the Runtime gets its proof. One that runs a program is refused.

### Which model made the vectors

A vector can only be compared with one of the same model. The test takes ten parts, makes the vector of their text with the model of the area, and looks whether each part is found by its own text. When it is not, the index is refused with a sentence that says which model did not fit. Name the right one under `model`, or leave `vector` out: then only words are compared.

### Look before you connect

The test reads ten parts. It shows the names and the kinds of the fields, and up to three titles of parts that you may see yourself, never a text and never the title of a part that is not for you: whoever connects an index need not be somebody who may read it. Beside each field it says what is not right:

| `problem` | What it means | Can it be used? |
| --- | --- | --- |
| `not_there` | The index has no field with this name | No |
| `other_kind` | Something else is in it, such as numbers in the field of the title | Not for the text, the vector and the rights |
| `not_found_by` | The store does not find parts by this field, so it cannot hold back what somebody may not see. Whoever looks after the index can change that | No |
| `hidden` | The store finds parts by it, and does not give back what is in it | Not for the text |
| `other_size` | The model of the area makes vectors with another number of numbers | No |
| `no_words` | The store does not look for words in the text, so only the meaning finds something | Yes |
| `no_address` | No browser can open what stands in it. It is shown as text | Yes |
| `no_time` | It cannot be read as a day. "Last change" stays empty | Yes |
| `empty` | None of the ten parts has anything in it | Yes |

It also says how many of the groups in the ten parts somebody has who works in the area. When it is none, the index probably has the numbers of the groups, and your sign-in service sends their names.

### What works differently

- The base has no versions, no documents page and nothing to approve: another program fills the index. For the same reason nothing in it is an approved source, and an agent that needs [approved sources for a decision](knowledge.md) hands the case to a person.
- [Known questions and measurements](knowledge-bases.md#questions-whose-answer-is-known) are only there for documents that the Runtime has.
- The words of the question leave the Runtime. The [content checks](content-checks.md) of the area hold for them, as for everything that goes to another system.
- An agent waits for the store no longer than its read may take (`timeout`), and a person on the page 15 seconds. When the store is away or too slow, the read fails with a sentence, and the step goes on as after every read that failed.

## An index that the Runtime writes

With `use: write` the documents stay in the database of the Runtime, with their text, their versions and their rights. Only what a search by meaning compares goes into the store:

- the vector of each part,
- the numbers of the versions in which it stands,
- and for each group or role that may read it a digest, from which nobody can read its name.

**No text goes there, and no name of a document**, unless [an administrator says so](#the-texts-of-the-documents). When a store finds a part, the Runtime reads its text from its own database, and looks once more whether the person may see it.

```yaml
      help-desk-vectors:
        kind: index
        settings:
          base: help-desk
          use: write
          store: qdrant
          url: https://vectors.acme.example.com:6333
          sign_in: key
        secret: { env: VECTORS_KEY }
```

The Runtime gives the index its name (`nexgile-…`), and never touches one that it did not make. It begins as soon as a document has its vectors.

| State | What it means |
| --- | --- |
| `empty` | No document has a vector yet |
| `begins` | The store is asked to make the index |
| `fills` | Vectors are on their way. Searches are answered from the database of the Runtime meanwhile |
| `settles` | All of it was written, and the store needs its time until a search finds it: at Google sometimes hours. Searches are answered from the database of the Runtime meanwhile. After a day **Problems** names it |
| `ready` | Searches by meaning ask the store. Words are always looked for in the database of the Runtime |

The page counts the documents and parts of the newest version of the base. The older versions that are still kept lie in the index, too, so the store itself counts more.

Nobody waits for this store: when it is away, slower than its share of the time, or behind with a new version, the same question is answered from the database of the Runtime. After two failures the page **Problems** says so (`index.own_away`), and it goes away when the store works again. An index that somebody deleted in the store is made and filled once more. When the area gets another model for vectors, a second index is filled beside the first one, and the first one goes when nobody searches with its model any more.

**Take it away**, on the page or with `POST …/knowledge-bases/<base>/index/take-away`: first the index is deleted in the store, then the connection goes with its secret. When the store does not answer, nothing changes, unless you say that the index stays there. Then somebody has to delete it by hand.

**To another store**: take it away first, then connect the other one. Whoever only changes the address in the settings leaves the old index behind, because the Runtime has no way there any more. **Problems** names it for 30 days (`index.own_left`).

A knowledge base with a connected index cannot be deleted before the index was taken away.

**A document with a class that may not lie there**: when a document of the base gets a [class of information](classes-of-information.md) that your rules keep from this service, the Runtime takes its whole index away and searches in its own database. The page says so. The index comes back by itself when the document was erased, or when your rules allow the service.

### The texts of the documents

Only the two stores of Google can hold them.

- **Vertex AI Search** needs them when the vectors of the area have more than 768 numbers, which is the most it takes: then it finds the parts by their text, and the Runtime compares what it found with its own vectors. With shorter vectors it needs no text.
- **The RAG Engine** always needs them: it takes no vectors, and makes its own from the texts. Without `texts` it is refused.

```yaml
          use: write
          store: vertex-ai-search
          project: acme-knowledge
          region: eu
          texts: { reason: The vectors of our model are too long for it }
```

- An administrator ticks **The texts of the documents may lie there, too** and says why. When the index is connected already, a second administrator has to agree.
- The text of each part and the name of its document go through the [content checks](content-checks.md) of the area first, as everything that goes to another system. What they hide is hidden there. A part that may not leave at all goes there with its vector alone, or stays in the Runtime when the store does not take that, and is found all the same.
- The words of each question go there, too, after the same checks. A question that may not leave is answered from the database of the Runtime.
- The checks are done when a part is written. After a change of their rules take the index away and connect it again, so that all of it is written anew.
- With another answer the Runtime makes another index, and deletes the one that was there before with everything in it.

### An index of our own at Google

- The Runtime makes a data store in the project and the region that you name, with one row for each part.
- It writes the rows one by one, eight at the same time and 9,000 in a minute at most, because Google allows 12,000 in a minute for a whole project. So 200,000 parts need 25 minutes at least, and about an hour when Google needs 0.15 seconds for a row. Until all of them are there, the base is searched in the database of the Runtime.
- Google says that it finds a row usually within seconds, and sometimes only after hours. The Runtime looks again each minute.

### A corpus of our own

The RAG Engine keeps whole files. It cuts them itself and makes the vectors itself. So this index is made otherwise than all the others:

```yaml
        settings:
          base: help-desk
          use: write
          store: rag-engine
          project: acme-knowledge
          region: europe-west3
          sign_in: machine
          texts: { reason: Our contract with Google allows it }
```

- **One file for each document**, with its title and its text. Only a document of more than 9 MB becomes several. A mark such as `[#12]` before each part says to the Runtime which of its parts Google has found.
- **The name of a file is a number of ours.** Google does not learn who may read a document, in which versions it stands, or the fields of the knowledge base. All that stays in the Runtime, which looks at it for each part that Google finds. A change of only the rights or the version sends nothing.
- **Somebody who may see only a few of the documents** (up to 1,000 with up to 5,000 parts) is answered from the database of the Runtime, and Google does not hear the question. The same holds when Google finds too few parts that this person may see.
- **Google's model compares.** It is the one of the area when Google offers it there, and `text-multilingual-embedding-002` otherwise. The likeness that a search shows is always that of the area's own model.
- **It takes about 50 documents a minute**, one after the other, because Google allows 60 changes a minute and no two at the same time. So 10,000 documents need between three and four hours. Searches are answered from the database of the Runtime until all of them are there.
- A document that Google cannot read three times in a row stays in the Runtime and is found there.
- Somebody deleted a file over there, or put one into it? Each time something is written, the Runtime compares the number of files. When it is not its own number, it takes out what it does not know and sends again what is missing. The corpus belongs to the Runtime alone.
- **It costs money while it is there.** Google bills the database that it runs for the corpora of a project, also when nobody asks. Look at [its prices](https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/rag-engine-billing) first, and take the index away when nobody needs it.

## What the account needs

Give the Runtime an account of its own that can do only this:

| Store | To read | To write, beside that |
| --- | --- | --- |
| `pgvector` | `SELECT` on the table or the view | `CREATE` on one schema, best one of its own. The extension `vector` is there already |
| `yugabytedb` | `SELECT` on the table or the view | `CREATE` on one schema, best one of its own. The extension `vector` is there already |
| `arangodb` | Read-only on the database and on the collection | Read/write on a database of its own, in which it makes and drops collections. No right on another one |
| `singlestore` | `SELECT` on the table or the view | `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `CREATE` and `DROP` on a database of its own. No right on another one |
| `neo4j` | The role [`reader`](https://neo4j.com/docs/operations-manual/current/authentication-authorization/built-in-roles/), or `ACCESS`, `MATCH {*}` and `SHOW INDEX` on one database | The role `architect`, or on a database of its own also `WRITE`, `NAME MANAGEMENT`, `INDEX MANAGEMENT` and `CONSTRAINT MANAGEMENT`. The free edition has no roles: every account may do everything there |
| `azure-ai-search` | The roles [Search Index Data Reader and Reader](https://learn.microsoft.com/azure/search/search-security-rbac): the definition of the index says what its fields are. A query key is not enough for that | Search Service Contributor and Search Index Data Contributor |
| `opensearch` | `read` and `indices:admin/mappings/get` on the index | `create_index`, `crud` and `indices:admin/delete` on `nexgile-*`, and `cluster_composite_ops` |
| `elasticsearch` | [`read` and `view_index_metadata`](https://www.elastic.co/guide/en/elasticsearch/reference/current/security-privileges.html) on the index | `create_index`, `delete_index`, `write` and `maintenance` on `nexgile-*` |
| `qdrant` | A key that only reads this collection | A key that may manage collections |
| `weaviate` | To read the collection and its objects | To make and delete collections that begin with `Nexgile` |
| `milvus` | Describe, load state, query and search on the collection | To make and drop collections, insert and delete |
| `pinecone` | A key that only reads | A key that writes |
| `mongodb-atlas` | `read` on the database | `readWrite` on a database of its own, and to make search indexes in it |
| `vertex-ai-search` | [Discovery Engine Viewer](https://docs.cloud.google.com/generative-ai-app-builder/docs/access-control) in the project | Discovery Engine Editor in the project |
| `rag-engine` | [Agent Platform Viewer](https://docs.cloud.google.com/iam/docs/roles-permissions/aiplatform) in the project | Agent Platform User in the project |
| `neptune`, `neptune-analytics` | `ReadDataViaQuery` | |

With `use: read` the Runtime sends no request that could change something, and refuses to send one, whatever the account may do.

**An account that may do more is named.** After a test at Google that went well, the Runtime asks `cloudresourcemanager.googleapis.com` which of a few rights the account has in the project, and the page lists those that nothing here needs (`tooMuch` in the answer of the test): with `use: read` the rights to write and to delete, and always those of a role for the whole project, such as Owner or Editor. Nothing is refused because of it. The page says nothing when Google does not answer that: the [Cloud Resource Manager API](https://docs.cloud.google.com/resource-manager/reference/rest/v3/projects/testIamPermissions) is not turned on, or your network does not let this address through. The other stores are not asked for it.

## Try it against the programs

The list of tests that every store passes runs against the programs, too. With Docker, one command starts each as a container, runs the list and removes the container again:

```sh
bun run test:indexes                                # all of them, one after the other
bun run test:indexes qdrant pgvector                # some of them
bun run test:indexes yugabytedb@2025.1              # another version that its vendor still looks after
bun run test:indexes yugabytedb --parts 100000      # so many parts: how long they take, and how much is found
bun run test:indexes neo4j --base                   # a whole knowledge base: 50 kills, there and back while agents ask, 50 known questions
bun run test:indexes neo4j --facts                  # the facts of knowledge bases in it: knowledge-facts.md, "In a Neo4j of your own"
```

`scripts/test-agent-indexes.ts` says which image each one is. Run it after a change of a connector for a store: the jobs of a pull request try only the made-up services. The workflow `agent-indexes.yml` runs all of it each night. `--base` is for Neo4j, SingleStore, YugabyteDB and ArangoDB, and uses the PostgreSQL of `TEST_DATABASE_URL` as the database of the Runtime, or starts one more container. Azure AI Search, Neptune, Vertex AI Search and the RAG Engine exist only in the cloud, so for them there is only the made-up service.

A program that runs already is asked without the script. `packages/agent-runtime/src/connectors/company-index/__tests__/programs.integration.ts` names the sign-in that it expects of each:

```sh
cd packages/agent-runtime
NEXGILE_INDEX_PROGRAMS="qdrant=http://127.0.0.1:16333 pgvector=postgres://postgres:local@127.0.0.1:15432/postgres" \
  bun test ./src/connectors/company-index/__tests__/programs.integration.ts
```

## For whoever adds a store

Each store is one file in `packages/agent-runtime/src/search/stores`, below 300 lines, without a library of the vendor. It turns the questions of `store.ts` into requests, and its answers back. It opens no line itself: how the Runtime signs in, how long it waits and which hosts it may call is decided in `packages/agent-runtime/src/connectors/company-index`. A store that cannot do something says so in `can`, and never finds more because it can do less. One that takes no vectors and gives its files names of its own has `ownFiles` in place of the calls that write parts. Add it to `STORES` in `settings.ts` there, a strict made-up service to `infra/dev/fake-indexes`, and a line in `__tests__/every-store.ts`: the same tests hold for all of them.
