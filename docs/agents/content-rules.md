# Content rules of the whole organization

One set of rules says what no agent of the company may take in or give out: kinds of personal data, words of the company, topics, harmful
content, the servers that are asked first, the models that may be used, and whether what agents remember may leave the network. It holds in every area of every Runtime. An area can be stricter, and
so can [a package](#what-a-package-adds) for its own runs, and neither can be looser (SAF-1, [#2033](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2033)).

A version of the rules is written by one person and approved by another. Then it is signed like a [release](release.md) and comes into
a Runtime in one of two ways:

- **From Studio.** Studio never calls a Runtime. The Runtime asks over [the connection that it opens itself](connect-studio.md), hears of a new
  version, and fetches its signed file. An approved version holds within a minute, also for a run that waits.
- **As a file.** For a Runtime without a connection. An administrator uploads the file on the page "Overview", or somebody at the server runs
  `rules take`.

## In Studio

The page **Content rules** of Studio (`/o/<organization>/studio/content-rules`, behind the switch `studio.gaps.saf`) holds one row of versions for the
organization.

1. **Write.** An Owner or an Admin changes the rules. That makes a draft with the next number. There is one draft at a time, and the page says how it
   differs from the version that holds. Each change goes into the draft at once, and when two people write at the same time, nothing of one is written
   over by the other.
2. **Ask.** Whoever asks for the approval says why the rules change. Everybody who could approve hears of it, in the app and by email.
3. **Approve.** An Owner, an Admin or a [Studio approver](projects.md) who wrote nothing in the draft and did not ask for it approves it, after a sign-in
   of the last 15 minutes. A no needs a reason, and makes it a draft again. Nobody approves their own words, also not through the API.
4. **Sign.** The key that signs the [releases](release.md) signs the version. When Studio keeps the key, that happens with the approval. When the key stays
   with you, the version waits for its signature: take the bytes, sign them with Ed25519, and give the signature.

From then on every connected Runtime hears of it, and the page says for each one which version works in which area, since when it was not reached, and
what of the version it cannot hold. The signed file of each version can be taken there, for a Runtime without a connection.

- **Checks by a model** have a [page of their own](checks-by-a-model.md#in-studio), with the way there on the page. What somebody chooses on it goes into the same draft.
- **Each kind of personal data** has a switch, an example and a text to try on the page [**Personal data that is found**](personal-data.md#in-studio), with the way there on the card **Personal data**.
- **Back to an older version** is a new version with the old content, and somebody approves it like every other one.
- **A secret list.** The words of a list that is marked as secret are for those who may write or approve the rules. Everybody else sees its name and how long
  it is, and so does a [program](studio-for-programs.md) with the token of an Owner. In the database of Studio the rules lie encrypted with the key of the
  organization.
- **When the switch goes off again**, nobody writes rules and no Runtime hears of a new version. Each one keeps the version that it has.

## Try the rules

The page **Try the rules** (`/o/<organization>/studio/content-rules/try`, SAF-2, [#2034](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2034))
shows what becomes of a text before anybody else sees it: what the model would read of it, what was found and where, and what follows. Whoever sees Studio may
try a text or the text of a file, with the version that holds, with the draft, or with an older one, and with the rules of a project on top.

- **The code is that of a run.** Studio's server looks at the text with the content checks of the Runtime itself
  (`@nexgile/agent-runtime/content-checks/alone`), with the same small models for names and harmful content.
- **It can be the record of a system,** too: JSON, XML, a table or what a form sends is judged like the fields of a case.
- **The text is kept nowhere:** not in a table, a log or an error. That holds for what the agent has read, too. Only what somebody keeps as an [example](#examples-that-must-stay-right) is stored.
- **What only the network of the company can look for** is named as such: subjects, for which a model of an area is asked, and the
  [servers of the company](company-checks.md). Whoever may change a project can ask a connected Runtime for these. The text goes there and back
  [locked for the two of them](connect-studio.md#a-text-that-somebody-tries), and the order is deleted as soon as the answer is here.
- **A text of up to 500,000 characters.** One of 5,000 takes less than a tenth of a second and one of 500,000 about three seconds, on a server with four cores. An
  organization has one text of more than 50,000 characters at a time, and four more wait.
- **Whether each sentence has a source,** when somebody also gives what the agent has read ([Try it](sources-of-answers.md#try-it)).
- **What a model judges** by [rules in words](checks-by-a-model.md) only a connected Runtime can say, as for subjects. The page then shows the rule, how bad it is, the sentence and why.
- **What the agent does with it,** where a rule names [topics or stops texts without sense](only-these-topics.md#try-it), also after what was said before.
- **What an area adds is not seen here:** its own settings are in its Runtime, and only a text that is tried there counts them.

## Examples that must stay right

An example is a text of up to 5,000 characters with what has to become of it: which parts must be hidden, whether it goes on, waits for a person or stops, and
whether the next change waits for a person. Everything that is not named must stay as it is, so an example finds a rule that hides too much as well as one that
hides too little: "My order 4711 of 4 May" holds no date of birth. It can also say [what an agent does](only-these-topics.md#try-it) with the text: answer it, answer a part of it, or not answer.

- **They run with each change of the draft,** and the page says which one is broken and why. 1,000 examples take less than a second.
- **A version with a broken example is approved only with a reason.** Whoever approves it says why it holds all the same. The reason stays with the
  version, and the record says how many were broken. The examples run once more in the moment of the approval, with what they are then, so nobody can
  leave them out by calling the API. An example that could not be tried, because the small models cannot work on the server, counts like a broken one.
- **Who may what.** Owners and Admins write them. An example can hold a word of a secret list or a sentence of a real letter, so its text is for those who may
  write or approve the rules. Everybody else sees that it is there and whether it is right. In the database it is encrypted with the key of the organization.
- **Limits:** 1,000 examples and a million characters in an organization.

What only a Runtime can look for is not part of an example: it could be answered differently in each area. An example that says what an agent does is judged by the search by meaning, and without a model for it the example counts as not tried.

## Ready beginnings

For a bank, an insurance company, health care, a shop and a public office there is a set of rules to begin with, each with 20 examples of its own in English and
German. One press puts its rules into the draft on top of what is there. Nothing gets looser by it, and nothing holds before somebody approves the draft. A beginning is
a proposal of Nexgile and no legal advice: read what it changes, and take out what does not fit. Pressed twice, it changes nothing the second time, and an
example that you changed stays as you changed it.

## Ready sets for laws and standards

For SOC 2, ISO 27001, PCI DSS, privacy in California, Singapore and Australia, the rules for authorities of the United States and Australia, the EU AI Act, the GDPR, HIPAA, finance in the EU and the fair treatment of groups there is a set with a switch: each rule with its place in the law, a question where only a person
can answer, how it stands with it, and a report for an auditor. A set stands beside your own rules, and the stricter of both holds. [Ready sets of rules for laws and standards](rules-for-laws.md)
has all of it.

## What stands in the rules

The words are those of [`content`](content-checks.md#what-an-area-chooses) and [`checks`](company-checks.md) of an area, so there is one
place that says what each of them does.

| Part | What it says |
| --- | --- |
| `content.places` | What follows for each [kind of personal data](personal-data.md) and for secrets, in each of the four places |
| `content.marks` | What a sign of a [hidden order](content-checks.md) leads to |
| `content.own` | Words and patterns of the company. With `secret: true`, only who may write the rules sees in Studio what they look for |
| `content.topics` | Subjects that a model looks for. An area needs a [`judge` model](models.md) for it |
| `content.readable` | Names that may stay readable where the organization hides names, addresses, emails or phone numbers |
| `content.shownToPeople` | What people who decide may read behind a sign |
| `content.notKept` | Kinds whose true value is never kept, not even encrypted. No person and no system gets it back |
| `content.hiddenAs` | What a model still reads of a [hidden date or link](personal-data.md#how-a-hidden-date-or-link-looks): another day, the year, the link without the person, or nothing |
| `content.harm` | [Hate, threats, sexual content and self-harm](harmful-content.md) |
| `content.onlyTopics` | [The topics that agents may speak about](only-these-topics.md), and what follows for everything else. An area needs the part `organization_rules` for it, and a `judge` model or one for the search by meaning |
| `content.judged` | [Rules in words](checks-by-a-model.md) that a model judges: ready ones for laws and standards, and own ones. An area needs the part `organization_rules` and a `judge` model for it |
| `content.severity` | [How bad](checks-by-a-model.md#how-bad-it-is-and-what-follows) a kind, a mark or a rule is, and what follows from each severity |
| `content.sense` | [Texts by which nobody means anything](only-these-topics.md#texts-without-sense), such as random letters. An area needs the part `organization_rules` for it |
| `content.classes` | [Classes of information](classes-of-information.md), such as PROTECTED: which models read a text of such a class, to which systems it goes, and which roles see its case. An area needs the part `organization_rules` for it |
| `content.outsideCheckFails` | What follows when a check outside cannot answer |
| `content.sources` | [Every sentence of an answer rests on a source](sources-of-answers.md#for-all-agents), for all agents: `least`, how many of them need one, and `below`, what follows with fewer. Without the two words 80 %, and a person decides. An area needs the part `answer_sources` for it: without it, the page and `rules status` name the area as one where this rule does not hold |
| `content.whatWasDone` | [What an answer says was done](sources-of-answers.md#what-was-done) has to be true, for all agents: `below` says what follows when nothing shows it, a person without the word. An area needs the part `answer_sources` for it too |
| `content.everyQuestion` | [Everything that was asked](sources-of-answers.md#what-was-asked) has to be in the answer, for all agents: `below` says what follows when something is missing, a person without the word. An area needs the part `answer_sources` for it too |
| `content.messagesToOne` | [How many messages one person gets](messages-to-one.md) from all agents of an area together within 24 hours: `most`, `over`, what follows with the next one, and `except`, whom nobody counts. Without the words three, and a person decides. An area needs the part `organization_rules` for it |
| `content.belowEmails` | [What stands below each email](below-emails.md) of an agent or a workflow: `text`, one for all emails or one for each language with `any` for the others, and `except`, who gets emails without it. An area that writes its own has its own. An area needs the part `organization_rules` for it |
| `content.filesToOutside` | What follows when a [file for somebody outside says more than its pages show](more-than-its-pages.md): `open_changes`, `comments`, `hidden` and `speaker_notes`, each with `note`, `approval` or `refuse`. Without the word a person decides. What is not named stays as the area has it |
| `checks` | Which servers are asked, by their id in the settings file or by their kind, such as `azure-content-safety` |
| `models` | `names` that may be asked, with `*` for any characters, and `labels` that the connection of a model needs. A deployment has the name that somebody gave it: where the settings say which model it is (`knownAs`), both names have to be allowed. Only a connection of the settings file can promise a [label](models.md#labels) to the organization: whoever saves a provider on the page "Models" writes its labels themselves. `notFrom` and `notIn`: [makers and places that get no text](#makers-and-places-that-get-no-text) |
| `memory` | `services`: the [memory services](memory.md#a-memory-service-of-another-company) that may keep what agents remember, by their ids: `mem0`, `agentcore`, `azurefoundry`, `vertex`, `supermemory`, `own` for [one of the company itself](own-memory-service.md), and `mcp` for [the tools of an MCP server](memory.md#the-tools-of-an-mcp-server). An empty list: none, and it stays in the database of the Runtime. Without this part each area decides |
| `outside` | `places`: the [companies in whose accounts](outside-places.md) code and browsers of agents may run: `e2b` for code, `browserbase` for browsers. An empty list: none, and everything runs in the own network. Without this part each area decides |
| `clouds` | `services`: the [services of clouds](cloud-checks.md) that may get texts to check them, by their kind, such as `azure-ai-language`, or by their id in the settings file. An empty list: none, and no text leaves the network for a check. Without this part each area decides |

**What the rules do not say is left to the areas.** A version that only names dates of birth changes nothing else. The one exception is
`content.harm`: whoever writes something there also gets the careful values of [harmful content](harmful-content.md) for what is left out.

### Makers and places that get no text

```json
{ "models": { "notFrom": ["deepseek", "openrouter"], "notIn": ["china", "unknown"] } }
```

- **`notFrom`** names makers of models and services: `google-gemini`, `deepseek`, `groq`, `hugging-face`, `nvidia-nim`, `xai`, `openai`, `mistral`, `cohere`, `openrouter`, `together`, `anthropic`, `azure`, `amazon-bedrock` and `google-vertex`. The address of a connection says whose it is, and no name that somebody writes beside it changes that.
- **`notIn`** names parts of the world: `eu`, `us`, `canada`, `china`, `others`, and `unknown` for an address of which nobody has said where it is. What a maker says about its service is in the [list of the makers](models.md#makers-that-are-ready-to-choose), Amazon Bedrock and Google Vertex say it with their region, and a server of your own with a [label](models.md#labels) such as `eu` in the settings file.
- **It counts who can get a text, and where it can go.** OpenRouter and Hugging Face send a request on to others. So a version that keeps every text from Groq also stops a model at OpenRouter that Groq can answer for, and lets one through that only its maker and the large clouds have. At Hugging Face, the name of a provider behind the model (`openai/gpt-oss-120b:cerebras`) says who answers.
- A model that is not allowed gets nothing, in a run that goes on too, and nobody can choose it. The page "Models" says why.
- Nobody adds a provider that is forbidden, or gives one that is there an address that is. Its card on the page [Add a provider](models.md#add-a-provider) says so before anybody types a key. A provider from before the rule stays in the list, so that somebody can take it away, and gets no text.
- A Runtime that is older than these two fields holds everything else and says on the page of the rules that it does not know them.

## How the rules join

Three can say something about a text: the organization, the area, and the [package](#what-a-package-adds) whose run it belongs to. The Runtime
takes the strictest of them for each kind and each place, every time it looks at a text:

| What | What holds |
| --- | --- |
| A kind in a place, a mark, a level of harmful content | the stricter word: `let_through`, `note`, `hide`, `ask`, `refuse` |
| Own words and topics | those of all. The same one in a stricter form counts once |
| Topics that agents may speak about | a text has to belong to a topic of each list. The person reads the words of the package first |
| Texts without sense | the smaller chance from which on it counts, and the stricter word: `note`, then `say` and `ask_again`, then `refuse` |
| Rules in words | those of all, each with all its places. A text of a rule that both have is asked about once. The smaller `most`, and `ask` before `go_on` |
| What follows from a severity | the stricter word for each: `note`, `warn`, `ask`, `refuse`. The worse severity for each rule |
| `readable`, `shownToPeople` | what both let through. Where the organization hides nothing of the kind, only the area says it |
| Sources of answers | the higher share, and the stricter word: `say_so`, `try_again`, `person` |
| Messages to one person | the smaller number, and `refuse` before `ask`. Only who is left out in both is not counted |
| Files for somebody outside | for each of the four `refuse` before `approval` before `note` |
| Servers that are asked | those of both, at the places of both, with the stricter word for when one is away |
| Services of clouds that check | those of both, without the ones that `clouds` does not name. When `checks` of the same version asks for one of these, no text goes there, and the page says that this part does not hold |
| Models | the lists of the area, without what the organization does not allow. A model on the same machine goes to nobody and is always allowed |
| Memory services | those that both allow: `memory.services` of the settings file, and the list of the organization. Nobody can connect another one. Where an area uses one that a new version does not name, no text goes there from the moment on in which the version holds, and no agent reads there. What stands there is deleted when somebody presses **Bring it back** |
| Places outside | those that both allow: `outside.places` of the settings file, and the list of the organization. What a new version does not name is used no more from the moment on in which the version holds. A program that is at work there comes to its end |

There is no way around it: the settings file, the page of an area and a package are all below. The page "Overview" of the Console says beside
each line whether it comes from the organization, what the area lets stay readable in vain, and below that what each package adds. Another list of models with one that is not
allowed is kept, and the model is passed over with the problem `not_for_agent`.

**Beside the rules of units.** [Units](units.md#in-a-runtime) say in Studio what their own packages have to follow, among it what the content checks
do at least. The two do not depend on each other, and neither can loosen the other: of the settings of the area, the rules of its units and
the version of the organization, the strictest holds. The rules of units come without a signature while a connection is there, for a Runtime
whose `studio.orders` names `rules`. A version of this page is approved, signed and kept, also after the connection ended.

Joining the rules for a text takes well under a millisecond: they are joined once for each version, each change of an area and each release, and
the result stays in memory.

## What a package adds

An agent that writes to customers may need more care than the area around it. Its package says so in its head, and Studio has a form for it at the
head of a project (behind the switch `studio.gaps.saf`):

```yaml
# agent-package.yaml
content_rules:
  data:
    - { kinds: [name, birth_date], places: [from_outside, to_model], then: hide }
    - { kinds: [iban], then: refuse }        # without places: in all four
  own:
    - { name: Price list, words: [price list 2027], pattern: 'K-[0-9]{6}', places: [to_system], then: ask }
  topics:
    - { name: Legal advice, about: Whether somebody has a right or how a lawsuit would end., then: approval }
  only_topics: { topics: [{ name: Orders, about: Orders and their delivery. }] }
  sense: {}
  harm:
    - { kinds: [hate, threats], level: medium, places: [input], then: refuse }
  orders_wait: true
```

| Field | What it adds |
| --- | --- |
| `data` | What follows for [kinds of personal data](personal-data.md) and for `secret`: `note`, `hide`, `ask` or `refuse` |
| `hidden_as` | What a model still reads of a [hidden date or link](personal-data.md#how-a-hidden-date-or-link-looks): `{ date: moved, link: person }`. Where the area or the organization hides them too, the one that tells less wins |
| `own` | Words, a pattern, or both, with a name that the record shows |
| `topics` | Subjects that a model looks for, in what goes out unless `places` says more. The area needs a [`judge` model](models.md): a release that names a subject says so when it is installed |
| `harm` | [Harmful content](harmful-content.md), from `level` on: `note`, `ask` or `refuse` |
| `only_topics` | [What its agents speak about](only-these-topics.md), and what a person reads who writes about something else |
| `sense` | Texts [by which nobody means anything](only-these-topics.md#texts-without-sense) do not go on |
| `judged` | [Rules in words](checks-by-a-model.md) that a model judges. The area needs a [`judge` model](models.md) |
| `severity` | How bad something is, and what follows from it: `then` and `of`. Who decides stays with the area |
| `orders_wait` | After a sign of a [hidden order](content-checks.md) the next change of the run waits for a person, also where the area only notes it |

- **A package can only add.** Nothing that it says lets a text through that the area or the organization holds back. There is no word for
  `let_through`, and what stays readable, what people see behind a sign, who is told and what happens while a check is away stays with the area
  and the organization.
- **It holds for the texts of its own runs**: what starts them, what a system or a document gives them, what their models read, what they send, their
  conversations, their notes, and what judges and people read of them. The runs of the package beside it are not touched.
- **A run keeps the rules of its release**, as it keeps everything else of it. A case that waits goes on with them, and a
  [repeat](repeat.md) with a newer release has the newer ones. A test and a [try](try-a-draft.md) of a draft have the rules of the draft.
- **Where several packages work on one case**, a text that belongs to the case and to no single run is held to the rules of all of them.
- A program that is older than this field refuses the package, as it does with every field that it does not know.

Where this documentation says "the rules of the area", it means all that hold for the text: with those of the organization and of the package.

## Who decides whether versions of Studio come in

Nobody has to follow Studio without having said so. Until somebody decides, a new version only shows as a problem (`rules.not_taken`).

- **On the page.** The part `organization_rules` ([runtime.md](runtime.md#new-parts-of-an-area)) shows a card on the page "Overview". Everybody with a role
  reads it. The rules hold in every area, so only an administrator of **every** area says yes or no there, or uploads a file.
- **In the settings file.** `studio: { contentRules: true }` or `false` decides it, and no page can change it.
- **At the server.** `rules studio --takes yes --reason "…"`.

A later no keeps the version that holds, and newer ones stay outside. The rules hold in every area whether or not the part is switched on there: the
switch is only for the page.

## What a Runtime refuses

| `reason` | Why |
| --- | --- |
| `not_rules` | The file holds no version of the rules, or it is damaged |
| `unknown_key`, `key_revoked`, `key_expired` | The key that signed it is not among `releases.keys` of the settings and does not count on [the page **Studio**](connect-studio.md#the-page-studio), was called back, or its time is over |
| `bad_signature` | Somebody has changed the file |
| `format_too_new` | This program is too old for the file |
| `other_organization` | A Runtime belongs to one organization, the one of its first version |
| `older_number` | This version or a newer one holds already. Going back is a new version with the old content, which somebody approves again |

**A version is held as far as it can be.** When a newer Studio writes a word that this program does not know, a server is not in the settings, or an
area has no model for topics, the Runtime holds everything else and says what is missing: on the page, as the problem `rules.not_held`, and to
Studio.

## Programs that are no agents of ours

A chat of another team, with a model of its own, can hold the same rules: it asks before a text goes to its model, and before the answer goes out. What it asks with is a policy of the
area, which can only add to what stands here. [Checks for programs](checks-for-programs.md) says how, and the section **Programs with a model of their own** on the page **Content rules** of the
Console says how often they asked, and what was found.

## When something is away

What was taken lies in the database and holds until a newer version comes: also when Studio is away for weeks, when the Runtime leaves Studio, and
when the key that signed it is called back later. A copy of the program that is stopped while it takes a version loses nothing: the version is one row,
written whole or not at all, and every copy looks for a new row every two seconds. Each row has a seal made with a key of the settings
([secrets](security.md)), so a row that somebody else wrote into the database counts for nothing.

Only `rules end` at the server takes the rules away, for a company that was sold or a Runtime that moves to another organization.

## At the server

```sh
nexgile-agent-runtime rules status
nexgile-agent-runtime rules take --file version-8.json --by "Olivia"
nexgile-agent-runtime rules studio --takes yes --reason "We follow the rules of the company"
nexgile-agent-runtime rules end --reason "This Runtime moves to another company"
```

The program may run meanwhile and works with the change within seconds. Each change stands in the record of every area:
`organization_rules.taken`, `organization_rules.choice` and `organization_rules.ended`, with who did it and why.

## Where it is in the code

| Part | Where |
| --- | --- |
| The words, the check of a version, and the signed file | `packages/agent-spec/src/content-rules` |
| What holds, and how a version comes in | `packages/agent-runtime/src/organization-rules` |
| The join for texts and for servers | `packages/agent-runtime/src/content-checks/join.ts`, `company-checks` |
| The rules of a package | `packages/agent-spec/src/schema/content-rules.ts`, `packages/agent-runtime/src/content-checks/of-package.ts`, and `stored-policies.ts`, which finds the release of a text |
| The versions, their approval and what a Runtime hears of them in Studio | `apps/platform-api/src/studio/content-rules` |
| A text that somebody tries, and the examples | `packages/agent-runtime/src/content-checks/alone`, `packages/agent-spec/src/content-rules/examples.ts`, and in Studio `try-routes.ts`, `text-checks.ts`, `in-a-runtime.ts` and `examples.ts` of the folder above |
| The ready beginnings | `packages/agent-spec/src/content-rules/beginnings` |
| The page, its routes and the command | `apps/agent-runtime/src/routes/organization-rules.ts`, `apps/agent-runtime/src/rules-command.ts`, `apps/agent-console/src/pages/OrganizationRules.tsx` |
