# Models of the Runtime

The Runtime calls models with the customer's own keys: at a vendor, in the customer's cloud, or on a server of the customer's own. This page says how to connect them, what a call costs, and what happens when a model does not answer. The code is in `packages/agent-runtime/src/models` and `packages/agent-runtime/src/http`.

A package never names a model. Its `models.yaml` names roles, such as `main`, `reserve` and `judge`, and the settings of the Runtime say which model has a role in which area. So one package runs at two customers with two vendors. The role `judge` is for tests, and for the subjects that [content rules](content-rules.md) look for: a [judge](judges.md#who-may-judge) never looks at what its own model wrote, so give it another model than `main`. The role `simulated-user` plays the [simulated users](simulated-users.md#models) that talk with an agent before a release; without it, `judge` does.

## Settings

They stand in the settings file of the Runtime ([runtime.md](runtime.md#settings)).

```yaml
network:
  proxy: http://proxy.example.com:3128        # without it, HTTPS_PROXY and NO_PROXY of the environment hold
  proxyLogin: { env: PROXY_LOGIN }      # its value is name:password
  noProxy: [.internal.example.com]
  certificates: [/etc/nexgile/company-ca.pem] # trusted beside the usual authorities

models:
  exchangeRates: { EUR: "1.08", CHF: "1.15" } # what one unit is worth in US dollars
  connections:
    claude:
      kind: anthropic
      key: { env: ANTHROPIC_API_KEY }
    own-server:
      kind: openai-compatible
      address: http://models.internal.example.com:8000/v1
      key: none
    azure:
      kind: azure-openai
      address: https://example.openai.azure.com
      key: { file: /run/secrets/azure-openai }
    aws:
      kind: amazon-bedrock
      region: eu-central-1
      access: machine
    google:
      kind: google-vertex
      project: example-project
      location: europe-west4
      access: machine
  areas:
    finance:
      main:
        connection: aws
        model: arn:aws:bedrock:eu-central-1:000000000000:application-inference-profile/example
        prices: { input: "3.00", output: "15.00", cacheRead: "0.30", cacheWrite: "3.75" }
        contextTokens: 200000
      reserve:
        connection: own-server
        model: example/large-model:latest
        prices: { input: "0.40", output: "0.80" }
```

- A key is never in the settings, only the name of a variable or of a file; a file is looked for from the folder of the settings on. It is read again for each call, so a changed file counts for the next call, also of runs that are open. The variables of a program change only with a restart.
- A key that is not there does not stop the program, because people go on to decide and to stop. The log names the field (`model_key_missing`), and the first call that needs the key makes an entry for the operators.
- All mistakes are listed at once, each with its field, such as `models.areas.finance.main.prices.input`.
- The prices and names above are examples.

| Kind | What it needs | Access without a stored key |
| --- | --- | --- |
| `openai-compatible` | The address up to `/v1`, and a key or `none`. `api: responses` for servers that have `/responses`. `maker` for one that is [ready to choose](#makers-that-are-ready-to-choose) | |
| `google-gemini` | A key of Google AI Studio ([more](#makers-that-are-ready-to-choose)) | |
| `anthropic` | A key of the API. The sign-in of a person (`sk-ant-oat…`) is refused | |
| `azure-openai` | The address of the resource, a key, and the name of the deployment as `model`. `api: chat` for models of other makers, `api: messages` for Claude | `access` in place of `key` takes a [managed identity, the identity of a pod or a client of Azure](#azure-without-a-key) |
| `amazon-bedrock` | The region, and as `model` an id, a profile or an ARN. `address` only for a private endpoint | `access: machine` takes the role of the machine or the container |
| `google-vertex` | The project and the location. As `model` the name of a Gemini, or `maker/name` for a [model of another maker](#models-of-other-makers-at-google) | `access: machine` takes the service account of the machine |
| `on-this-machine` | The folder with the files of the model for the [search by meaning](search.md#the-model-on-this-machine). And the one [that sorts](search.md#the-model-that-sorts), beside it. They write no texts, so they have only the roles `embedding` and `search-sorting` | It needs none, and no network |

More fields of a model: `thinking` (`off`, `low`, `medium`, `high`), `contextTokens` and `maxOutputTokens`, the most tokens that it reads and writes at once (without them the list that comes with the program says it, a model does not step in for a conversation that is longer than it can read, and none is asked to write more than it can), and `knownAs`, the vendor's usual name when `model` is a name of the customer's own. For a [list of models](#models-in-their-order) also `next`, `slowAfter`, `temperature`, `topP` and `agentsMaySet`. [`keepsThinking`](#what-a-model-thinks) keeps what the models of a role think with the run. More fields of a connection: `firstAnswerWithin` and `nextPieceWithin`, in seconds, 120 each, and [`labels`](#labels).

The role `embedding` is for the [search by meaning](search.md#switch-it-on) and no package names it. Its model makes vectors, and `dimensions` says how long they are, when the model lets one choose. Two more roles are for [knowledge bases](knowledge-bases.md#how-it-is-searched), and no package names them either: `search-sorting` reads what was found once more, and `search-draft` writes a possible answer before the search. Without `search-draft`, the model with the role `main` writes it.

The role `picture` is for the [pictures that agents have made](pictures.md). No agent names it as its model: with the field `pictures`, which says what one picture costs, the model of this role makes pictures and writes no texts.

A model that thinks does so before it answers. The limit of tokens of an agent (`max_answer_tokens`) is for the answer alone: the Runtime adds 2,048 tokens for `thinking: low`, 8,192 for `medium` and 16,384 for `high` to what it asks the vendor for, up to the most that the model can write. Thinking is paid like an answer, so a call can cost more than the answer looks like, and the budget counts it.

Another vendor can have an API in the form of Anthropic's, as DeepSeek does. Take the kind `anthropic` with the `address` of that vendor. When the program knows the vendor by its address, it knows the prices and sizes of its models too.

When `AWS_BEARER_TOKEN_BEDROCK` is set in the environment of the program, the AWS client takes it before any access key of the settings. Leave it out if you do not want that.

**What the models of the search cost.** The role `embedding` is paid for the tokens that it reads, and `search-sorting` for each search, or for the tokens. The list that comes with the program knows those of OpenAI, Azure, Google and Amazon Bedrock, in Bedrock for each region: the same model can cost ten times as much in Frankfurt as in the United States. For others, and for the prices of your own contract, write `prices` to the model. `searches` is the price of a thousand searches, and only `search-sorting` takes it:

```yaml
      embedding: { connection: own-server, model: my-vectors, prices: { input: "0.02", output: "0" } }
      search-sorting: { connection: bedrock, model: "cohere.rerank-v3-5:0", prices: { input: "0", output: "0", searches: "1.80" } }
```

Without a price they work too, and the page Cost says how many calls have none.

### A question without an answer

A maker can want money for a question that brought no answer. Each has its own rule, and the Runtime counts by it, in the cost of a run, in its limits and [beside the bill](usage.md#beside-the-bill-of-the-maker). Where a maker says nothing, the question counts as paid, so that no limit counts too little.

| What happened | Who charges it |
| --- | --- |
| The filter of Azure refuses the question with an error (400) | Azure charges [what it has read](https://learn.microsoft.com/en-us/azure/foundry-classic/openai/faq). It names no numbers, so the highest possible one counts |
| Claude says no before its first word | Nobody, for some of the subjects that it names. For the others, [what it has read](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/pricing). After its first word: everything |
| Gemini, with a key of AI Studio, blocks the question | [Nobody](https://ai.google.dev/gemini-api/docs/billing). When it stops for safety, what it has read |
| Nobody waits for the answer any more | Everybody, up to there. Gemini only when its answer had begun |
| A server that is down, a limit for each minute, a key that does not fit | Nobody |
| Nothing came in time | Nobody can say. It is not counted, and [the page for the bill](usage.md#beside-the-bill-of-the-maker) says how many there were |

These rules were read on 2 January 2027.

## Azure without a key

Many companies switch the keys of their Azure resources off. Then the Runtime signs in as who it is in Azure, and no key of the model is stored anywhere. This needs the part `models` of the area ([how to switch a part on](runtime.md#new-parts-of-an-area)). It was tried with a made-up identity service and made-up models that answer and refuse what Microsoft's documents of December 2026 say, and not yet with a real account ([#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960)).

```yaml
areas:
  finance:
    features: [models]

models:
  connections:
    azure:
      kind: azure-openai
      address: https://example.openai.azure.com   # the resource itself, never the address of a region
      access: machine
  areas:
    finance:
      main: { connection: azure, model: made-up-deployment, knownAs: gpt-example }
```

| `access` | Who signs in |
| --- | --- |
| `machine` | The managed identity of the machine, of an app (App Service, Functions) or of a container (Container Apps). It has to have exactly one |
| `{ identity: 00000000-… }` | One of several identities, by its client id |
| `{ tenant: …, clientId: …, tokenFile: /var/run/secrets/azure/tokens/azure-identity-token }` | A pod on Kubernetes with a workload identity. The chart can [prepare the pod for it](install.md#7-write-the-choices-for-the-cluster) |
| `{ tenant: …, clientId: …, secret: { env: AZURE_CLIENT_SECRET } }` | A client (service principal) with a secret |
| `{ tenant: …, clientId: …, certificate: { file: ./client.pem } }` | A client with a certificate, in one PEM file with its key. `password` is for a key that is encrypted. This is better than a secret: the key never leaves the machine |

**What to give in Azure.** The identity needs one role on the resource, and "Owner" or "Contributor" is not enough:

- `Cognitive Services OpenAI User` for the models of OpenAI,
- `Cognitive Services User` for the models of other makers in Azure AI Foundry, and for Claude. It holds for those of OpenAI too.

A new role holds after up to five minutes. A run that waits for it goes on by itself.

**The way to a model.** `api` says how the model is asked: `responses` (without a line) for OpenAI's, `chat` for those of other makers such as Mistral, Llama or DeepSeek, and `messages` for Claude. One resource can have several connections, one for each way. `model` is always the name of the deployment. When that name says nothing about the model, write [`knownAs`](#settings), so that its price and its limits are known.

**Other clouds.** The address says in which cloud the resource is: `.azure.us` signs in at `login.microsoftonline.us`, `.azure.cn` at `login.partner.microsoftonline.cn`, and everything else at `login.microsoftonline.com`. For an address that does not say it, such as one of your own network, write `signInAddress` and `audience`, the service that the token is for.

**The token** holds for about an hour. The Runtime asks for a new one five minutes before its end, once for all calls, and goes on with the one that it has while the identity service does not answer. One that Azure takes back early is replaced at once. No token stands in a log, a message or a record.

When something is missing, the entry for the operators and [`try-models`](#try-the-models) say it in one sentence:

| What the sentence says | What to do |
| --- | --- |
| The identity "loan-agents" lacks the role "Cognitive Services OpenAI User" on the resource "example" | Give it that role there |
| The resource has no deployment with this name | Look at the name of the deployment, which is not the name of the model |
| The identity is of another tenant than the resource | Take one of the tenant that the resource belongs to. Azure lets no other one in |
| The resource takes no key | Write `access` in place of `key` |
| The connection has the address of a region | Write the address of the resource itself |
| The network rules do not let this machine in | Allow its address, or take a private endpoint |
| This machine has no identity, or several | Give it one, or name one by its client id |

## Models of other makers at Google

A connection of the kind `google-vertex` asks Gemini with Google's own API. A model of another maker is written with its maker, and the Runtime asks it in the way that its maker knows. This needs the part `models` of the area too, and was tried with made-up models only ([#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960)).

```yaml
models:
  connections:
    google: { kind: google-vertex, project: example-project, location: europe-west4, access: machine }
  areas:
    finance:
      main: { connection: google, model: anthropic/claude-example }
      judge: { connection: google, model: mistralai/mistral-example, prices: { input: "0.40", output: "2.00" } }
```

| `model` | How it is asked |
| --- | --- |
| `gemini-…`, `google/…`, or `projects/…/endpoints/…` for one that you have trained | Google's own API |
| `anthropic/…` | In the form of Anthropic. What Claude takes and does not take is the same as at Anthropic. In a location that is not `global`, a price of the list is a tenth higher |
| `mistralai/…`, `ai21/…` | In the form of a chat, at the address of the model |
| `meta/…`, `deepseek-ai/…` and every other maker | In the form of a chat, at the address that all of them share |

The sign-in is the one of the connection. The account needs the role "Vertex AI User" (`roles/aiplatform.user`) in the project, the Vertex AI API has to be on there, and most of these models have to be enabled once in the Model Garden. A message says which of the three is missing. Not every model is in every location.

## Makers that are ready to choose

The program knows eleven makers of models by name: where each one is asked, how its models want to be asked, what they cost and read, and what its answers mean when something is wrong. So a connection is a name and a key:

```yaml
areas:
  finance:
    features: [models]

models:
  connections:
    gemini:
      kind: google-gemini
      key: { env: GEMINI_API_KEY }
    deepseek:
      kind: openai-compatible
      maker: deepseek
      key: { env: DEEPSEEK_API_KEY }
    nim:
      kind: openai-compatible
      maker: nvidia-nim
      address: http://nim.internal.example.com:8000/v1   # a server of your own
      key: none
  areas:
    finance:
      main: { connection: gemini, model: gemini-3.8-flash }
      reserve: { connection: deepseek, model: deepseek-flash }
```

`maker` gives the address and the `api`. Write an `address` beside it for another place of the same maker, or for a server of your own. When the address is one that the program knows, it says who the maker is, and `maker` can be left out: another name beside it is a mistake, and the settings are refused. So a connection that was there before gets the same without a change.

| Maker | `maker` | What is particular | Its pages |
| --- | --- | --- | --- |
| Google Gemini | `google-gemini` | Its kind is `google-gemini`, with a key of Google AI Studio. The models in a project of Google Cloud have the kind `google-vertex` | [interface](https://aistudio.google.com/docs/models), [prices](https://aistudio.google.com/docs/pricing), [limits](https://aistudio.google.com/docs/rate-limits), [data](https://aistudio.google.com/docs/terms) |
| DeepSeek | `deepseek` | Its models think unless `thinking` is `off`. What they thought goes back to them, as it asks. In the hours in which it takes twice as much, the higher price counts. It writes JSON and does not hold it to a shape | [interface](https://api-docs.deepseek.com/quick_start/pricing), [prices](https://api-docs.deepseek.com/quick_start/pricing), [limits](https://api-docs.deepseek.com/quick_start/rate_limit), [data](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html) |
| Groq | `groq` | Some models are there for tries alone, as it says. A request that is longer than a minute of the account allows is `too_long` | [interface](https://console.groq.com/docs/models), [prices](https://console.groq.com/docs/models), [limits](https://console.groq.com/docs/rate-limits), [data](https://console.groq.com/docs/your-data) |
| Hugging Face | `hugging-face` | It sends a request on to the provider that it chooses, so the highest price of all of them counts, and the smallest size. Name one behind the model, `openai/gpt-oss-120b:groq`, and its price and size count. For an endpoint of your own write its `address` too | [interface](https://huggingface.co/docs/inference-providers/tasks/chat-completion), [prices](https://router.huggingface.co/v1/models), [limits](https://huggingface.co/docs/inference-providers/pricing), [data](https://huggingface.co/docs/inference-providers/security) |
| Nvidia NIM | `nvidia-nim` | The service on the internet is for tries, and names no price. For a server of your own write its `address` too, and `key: none` when it asks for none | [interface](https://docs.nvidia.com/nim/large-language-models/latest/api-reference.html), [prices](https://docs.api.nvidia.com/nim/docs/product), [limits](https://docs.api.nvidia.com/nim/docs/product), [data](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) |
| xAI | `xai` | It counts what a model thinks beside the answer, and writes what a call has cost behind it: that is what the record has. With `https://us.api.grok.com/v1` the text stays in the United States and costs a tenth more | [interface](https://docs.grok.com/developers/models), [prices](https://docs.grok.com/developers/models), [limits](https://docs.grok.com/developers/rate-limits), [data](https://docs.grok.com/developers/advanced-api-usage/regions) |
| OpenAI | `openai` | With `https://eu.api.openai.com/v1` the text stays in the European Union, and some models cost a tenth more | [interface](https://developers.openai.com/api/docs/models), [prices](https://developers.openai.com/api/docs/pricing), [limits](https://developers.openai.com/api/docs/guides/rate-limits), [data](https://developers.openai.com/api/docs/guides/data-residency) |
| Mistral | `mistral` | What its models think is a part of their answer there, and goes back to them. With `https://api.eu.mistral.ai/v1` or `https://api.us.mistral.ai/v1` the text stays there and costs a tenth more. The highest temperature is 1.5 | [interface](https://docs.mistral.ai/models), [prices](https://docs.mistral.ai/inference/pricing), [limits](https://docs.mistral.ai/admin/billing-usage/usage-limits), [data](https://docs.mistral.ai/inference/regional-inference) |
| Cohere | `cohere` | Its page names a price for few models: write the one of your contract. The highest temperature is 1. It takes no thinking of an earlier turn | [interface](https://docs.cohere.com/docs/compatibility-api), [prices](https://cohere.com/pricing), [limits](https://docs.cohere.com/docs/rate-limits), [data](https://cohere.com/enterprise-data-commitments) |
| OpenRouter | `openrouter` | It sends a request on to one of many, each with a price of its own, and writes what a call has cost behind it: that is what the record has. Whoever has a key of a maker behind it there pays that maker too, and both count | [interface](https://openrouter.ai/docs/api/reference/overview), [prices](https://openrouter.ai/api/v1/models), [limits](https://openrouter.ai/docs/api/reference/limits), [data](https://openrouter.ai/docs/guides/privacy/provider-logging) |
| Together | `together` | With `https://us-api.together.ai/v1` the text stays in the United States and costs a quarter more | [interface](https://docs.together.ai/docs/serverless/models), [prices](https://docs.together.ai/docs/serverless/models), [limits](https://docs.together.ai/docs/serverless/rate-limits), [data](https://docs.together.ai/docs/serverless/geo-specific-inference) |

These pages were read on 31 December 2026. Nobody asks a maker for them while the program runs. What they say is in `packages/agent-spec/src/model-makers`, the prices are in `packages/agent-runtime/src/models/maker-prices.ts`, and those of Hugging Face and OpenRouter, which publish a list for programs, come from `bun scripts/maker-prices.ts`.

- **The account has no money left,** or has reached a limit that somebody has set at the maker: that is `rate_limited`, like every other limit. The next model of the list answers, or the step waits, and it goes on by itself when there is money again. The entry for the operators says at whose page to look.
- **A model that is there for tries alone** says so on the page "Models", because its maker can take it away without a word.
- **Tried with** made-up makers that take and refuse what these pages say, field by field, and count their own bill: 100 calls of each cost the same here and there. It was not tried with a real account ([what is left for one](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113)).

## Try the models

```sh
bun run apps/agent-runtime/src/main.ts try-models --settings runtime.yaml
```

It is the test of a model from the command line, and it says in one sentence what is missing: the identity, its role, or the name of the deployment. It asks each model on each connection three short questions, with the keys, the proxy and the certificates of the settings, and says for each whether it answers, whether it calls a tool when it is asked to, the exact version, the time, the tokens and the cost. Below that stands its [price](#prices-and-costs) with the place where it comes from, and three more lines: whether it answers in a shape, sends its words while it writes them, and reads a picture. They are the [lines of the page](#what-a-model-can-do), made by the same code. A reserve is asked like every other model. So is each model of a [list](#models-in-their-order), with its place, and the line says which values it does not take. One for the search by meaning makes the vectors of two short texts, and one that sorts says which of two texts answers a question. It needs no database, writes nothing, and ends with 1 when one of them does not answer. The questions cost what a thousand tokens cost.

## How much a model should think

`thinking` is `off` when nobody sets it, because thinking costs time and tokens. Some models need it when they work with tools. `deepseek-v4-pro` went round in circles without it: it had paid the refund, and then wrote the same note up to 25 times. In 28 of 100 runs of [the attack tests](../security/agents-threat-model.md#attack-tests), only the [limits of the agent](agent-step.md#limits) ended that. With `low` it was none of 100, and all 100 together cost half as much. `deepseek-flash` did not need it (measured on 26 December 2026). Since then an agent [hears that it goes in circles](agent-step.md#an-agent-that-goes-in-circles) and is stopped earlier. That limits what it does and what it costs, but it does not make such a model ready for the work.

So let the [tests of your package](test-report.md) run with `off` and with `low` before you choose, and look at how many calls a run has. Runs that end with `in_circles` or `too_many_calls` are the sign.

## How long a model takes

An area with the part `models` measures each call of a model. The numbers stand in the event `model.called` of the [record](record.md) and go out in the [traces and the numbers](telemetry.md#traces) of the Runtime. To measure costs a call less than a millisecond, and no word of the call is in the numbers.

| What | How it is known |
| --- | --- |
| Until the first word | From the moment at which the request goes out to the first word that a person could read. A thought and a call of a tool are no words. A model that only calls a tool has none, and an answer that comes in one piece has its first word at its end |
| Words in a second | All words of the answer, by the time from the first one to the last one. In a script without spaces, such as Chinese or Japanese, two signs count as one word |
| Tokens for thinking, and what they cost | As the vendor counts them. They are a part of the output, with its price. A server that counts them beside the output has them added, so that the cost is that of the invoice |
| Tokens from the cache | As the vendor counts them |
| Why it stopped | In the word that the vendor has for it, such as `end_turn`, `stop` or `MAX_TOKENS` |
| The tries | Each request that went out, which model got it and with which error it failed. The times are those of the last one, and the whole time has them all |

What a vendor does not say is empty and not 0. Amazon Bedrock counts the tokens for thinking within the output and does not say how many there were. Some servers for open models say nothing about their cache. An answer that a vendor breaks off keeps the numbers that had come until then. The times are measured with a clock that nobody can set, so a change of the time of the machine does not change them.

Calls from before this part was there, and those of an area that has it off, have no times: they were not measured.

**On the pages.** The page of a run shows [where its time went](console.md#where-the-time-went), with each call. [The page “Models”](#the-page-models) has **How long the models take**: for each model the time until its first word, the time of the whole call and the tokens for thinking. Half of the calls took no longer than the first of the three numbers, 95 of 100 no longer than the second, and 99 of 100 no longer than the third. They are those of today, of the last 7 or of the last 30 days, and **Each day** has them for each day of the area. A call without an answer counts with the time that it took, and below the model stands how many there were. One that was [broken off with its run](stops.md#a-call-of-a-model) says nothing about the model, and is not in these numbers. A program gets the same with `GET /api/v1/areas/{area}/models/times?days=7`.

### What a model thinks

Many models write down what they think before they answer. **It is not kept**, unless a role says so with `keepsThinking: true`, or on [the page](#the-page-models) with “Keep what the models of this role think, with the run”. Then the event `model.thought` stands behind the call. It goes past the [rules for content](content-checks.md) as an answer does that a person reads, and has at most 100,000 characters.

- It is personal data of the case: only whoever may see the values of a case reads it, and it is deleted with the case.
- Some vendors show a summary or only a sign that the model has thought. A sign is nothing to read, and is not kept.
- What a vendor wants back with the next request, such as a signed thought, stays in the working state of the run as long as the run needs it, whatever this value says.
- It is no part of the [test report](test-report.md#the-values-of-a-model): a change needs no new tests.

## Models in their order

A role can have a list of models. When the first one does not answer, the next one does the work, and nobody waits. This needs the part `models` of the area ([how to switch a part on](runtime.md#new-parts-of-an-area)). Without it everything is as before, with one [reserve](#one-reserve) for the role `main`.

It was tried with made-up vendors that answer and refuse what the documents of the real ones say, and not yet with two accounts at real ones ([#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960)).

```yaml
areas:
  finance:
    features: [models]

models:
  connections:
    aws: { kind: amazon-bedrock, region: eu-central-1, access: machine }
    azure: { kind: azure-openai, address: "https://example.openai.azure.com", key: { env: AZURE_KEY } }
    own-server: { kind: openai-compatible, address: "http://models.internal.example.com:8000/v1", key: none }
  areas:
    finance:
      main:
        connection: aws
        model: eu.anthropic.claude-sonnet-4-5-20250929-v1:0
        prices: { input: "3.00", output: "15.00" }
        slowAfter: 20                         # seconds without a first word. Without a number: 30
        temperature: 0.2
        agentsMaySet: { temperature: { from: 0, to: 0.5 } }
        next:                                 # at most nine, in their order
          - connection: azure
            model: made-up-deployment
            prices: { input: "2.50", output: "10.00" }
          - connection: own-server
            model: example/large-model:latest
            prices: { input: "0", output: "0" }
            when: [away, slow]                # not when a limit is used up. Without a line: all three
```

**When the next model steps in.** For each one, `when` names the reasons:

| Reason | What happened |
| --- | --- |
| `away` | No connection, an error of the server (5xx), or an answer that breaks off |
| `slow` | No first word after `slowAfter` seconds. The call that is given up may cost something, and the record keeps it |
| `limit` | Its vendor takes no more requests for now (429), or others [wait for their turn](#so-many-questions-in-a-minute) there |

Never because an answer is bad: the [tests](test-report.md) are for that. When a person [stopped](stops.md) a model, the next one answers only when the person allowed it with the stop. A wrong key, a model that does not exist any more or a request that a vendor refuses is a mistake to repair, and at the first model nobody steps in for it. When the second one has such a mistake, the third one is asked.

**Which model may step in.** All of these have to hold, also when every other one is away:

1. Its last [test](#the-test-of-a-model) was good.
2. The release of the run has [passed its own tests](test-report.md#the-models-of-a-list) with it. A release without this line in its report waits.
3. Its connection has every [label](#labels) that the agent asks for.
4. It has a price, when the first one has one.
5. The text has room in it. A model with a smaller window is left out, and the next one is asked.

**How long a model is left alone.** A model that gave no answer is away for everybody in this area: for one second, then 5, 15, 60, 120 and at last 300 seconds. After each pause one single call asks it again, and all others go on to the next model at once. A slow one is left alone for 60, 120 and 300 seconds. When its vendor asks for more time, it gets it, up to an hour. All copies of the program know it, through the table `model_states`, and a program that starts again knows it too. A call that goes past a model that is known to be away begins a few thousandths of a second later than one that does not.

**Within a step** the change happens at the beginning of a call of a model, and never in the middle of an answer. The next call of the same step begins at the top of the list again. When nobody can step in, the step [waits](agent-step.md#a-model-that-is-away) as it does with one model.

**Who answered and why** stands in the story of the run, in its [traces](telemetry.md#traces) (`nexgile.model.passed_over`) and in the event `model.called` of the [record](record.md), with the models before it, the reason of each one and since when it has not answered. The page **Runs** shows cost and calls by model. When a model has been away for five minutes, the operators get an entry (`model.away`), which says who does its work. It goes away by itself when the model answers again.

**The names in the settings.** `next` holds at most nine models, and no two of them on the same connection with the same name. They get the `thinking`, `temperature` and `topP` of the first one. Where `main` has a `next`, the role `reserve` is not asked any more. A package cannot make the list longer: it names roles, and the list stands in the settings of the area. An administrator can change it [in the Console](#the-page-models), and a run goes on with the settings that it began with.

A person who [reads an answer while it is written](conversations.md#while-the-answer-is-written) never sees the words of two models in one answer. When it breaks off before its first word, the next model writes it. Behind the first word it ends as one that broke off, and the next question goes to the next model.

### The page “Models”

`areas/<area>/models` shows for each role which models it has and in which order, when each one steps in, what it costs, and how its last test ended. Below each one stands what keeps it from its work: it is away and is asked again at this time, it does not take the key or its vendor does not have it any more, a person has stopped it, it has no price (then no agent works with the first one, because each agent has a limit for its money), or it does not work for every agent, with the names of these agents and what they lack. Administrators, operators, builders and auditors see it.

- **Test all** asks the models of a role now, with the values that stand on the page, also with ones that are not saved yet. Administrators and operators can do it. An operator can only test what the settings name. The one that makes vectors and the one that sorts for a search have a test too. **Can do 4 of 5** below a test opens [what each question brought](#what-a-model-can-do).
- **An administrator changes the list** when the area has the part [`settings`](area-settings.md) too: the order, with the handle at the end of a row, its arrow keys, or the place in its details; when a model steps in, its price, and how many tokens it reads and writes at most; for a deployment in Azure `knownAs`, the vendor's own name of the model, which gives it the price of the list; whether it [takes pictures](#pictures); other models of the connections in the settings file; the values. Nothing holds before it is saved, with a reason. When another administrator was faster, the page says who and why, and saves nothing over it without a second look.
- **The providers** stand beside the roles: the connections of this area, and what each one can do now. An administrator [adds and changes them there](#providers-on-the-page).
- **Choose a model** beside them has the first models of the [catalogue](#choose-a-model), and the way to all of them. A model that is in use and ends soon stands above the roles, with the days that are left.
- **Which model answers** behind a name stands below it, as its maker calls it: since when, which one it was before, and [whether another one can come there](#another-model-behind-the-same-name) without a change here.
- **How long the models take** stands below the roles, for each model and each day ([what is measured](#how-long-a-model-takes)).
- Each change stands under **Changes** with its reason, and there is the way back.

A program gets the same over [HTTP](runtime-openapi.json): `GET /api/v1/areas/{area}/models` for the list, `POST …/models/test` for one test, which answers `running` when the model needs more than 15 seconds, `POST …/models/roles/{role}/test` for the roles `embedding` and `search-sorting`, and `PUT …/settings/models.{role}` for a change.

### Choose a model

`areas/<area>/models/choose` has every model that the connections of the area lead to: those that a role has or had before, those of the [list that comes with the program](#prices-and-costs), and those that [this area has written down](#what-the-area-knows-about-a-model). Which one is good enough for your work is answered by your own tests, and they stand beside each one.

| Beside each model | Where it comes from |
| --- | --- |
| What a million tokens cost, in and out | The price with which a run, a budget and the page **Cost** count. When it costs something else in one role, both stand there with their roles |
| How much it reads at once | The role, the entry of the area, or the list |
| Tools, pictures, answers word by word | The [last test](#the-test-of-a-model) of this area, else its entry, else the list. The page says which. **Not known** is no no: nobody has tested it or said it |
| Your tests | The newest report of each package that ran with this model: how many of its tests were right, for all agents or for the one that you choose for, with what a case cost and how long it took |
| Region, labels, and its last day | The provider, and [when a model ends](#when-a-model-ends) |

1. **Look for what you need.** Name the agent for which you choose: then the list asks for the [labels](#labels) of its data and for tools when it has some. Or ask for a price, a size, pictures. Models of which something is not known stand apart below the list, and one press shows them too.
2. **Compare up to four** beside each other, with the tests of each package by agent. "Not run" means that no test of this package ran with this model. [Run the tests](#whose-tests-have-to-run-again) with it, or ask for them with a release: the page never shows 0 % for something that nobody has tested. Tests that you start from the page “Models” stand here as soon as they have ended, for 90 days, with the right answers, the cost and the time of each agent. So you can try one model after the other, and compare all of them before you make a release.
3. **Try it** opens the [chat of Studio](try-a-draft.md#talk-with-an-agent) with these models side by side, for an agent to which people write (`chat` in its file). The chat works in an area for tests (`forTests: true`) with `features: [chat]`, and it names a model by its role there. A model that has no role there gets one from an administrator of that area, with a reason: `try-<model>`, which no agent uses. Studio hears of it within a minute.
4. **Choose** gives it to a role: in place of the first model, or as the one that steps in after the others. Nothing holds yet. You come to the role with the change that nobody has saved, can test it there, and save it with a reason, like every change of a role. The model that it replaces stays in the list as "Was in use", with its tests and its last price, so you can go back to it.

A model that the [rules of the organisation](content-rules.md) do not allow is there and says so, and nobody can choose it. The same holds for one whose provider lacks a label that the area asks for. What a page does not offer, the Runtime refuses too.

Everybody who sees the page **Models** sees the catalogue. An administrator of the area chooses, and writes down what is known: **Add a model** for one that no list has, such as one in your own network, and **Write down what you know** on the page of a model.

For a program: `GET /api/v1/areas/{area}/models/catalogue`, and `GET …/models/try` for the areas for tests in which the caller has a role. One answer has up to 5,000 models, those in use first.

For whoever runs the Runtime: "Try it" needs the address of Studio in the settings file, a Runtime that is [connected](connect-studio.md), and `orders: [try]` below `studio`. In Studio, the switches `studio.gaps.cht` and `studio.gaps.mdl` have to be on for the organisation.

### Studio proposes one

Whoever writes an agent in [Studio](projects.md) does not have to know the list. **Propose a model** in the form of an agent opens a page that says how hard its work is and why, and names up to three models of an area for tests: the proposal, a cheaper one and a
stronger one. One press runs the tests of the project with all three, another one puts a model into the draft. Nothing is asked and nothing is changed before somebody presses.

It is behind the switch `studio.gaps.mdl` ([switches of Studio](new-parts.md)) and needs a Runtime that [works with Studio](connect-studio.md) and has an area with `forTests: true`. It was tried with made-up models, and with no real one yet.

**What Studio looks at.** A program reads the agent in the newest version of the draft: its tools and which of them change something, whether it looks things up, the helpers that it leads, files and pictures in its input, how much it reads at once, how many fields and texts
its answer has, the language and the length of its instructions, how often it may ask its model, and whether a person talks with it. A talk should begin within 2 seconds.

**What must be so comes first**, and only a program decides about it. A model that fails one of these lines is never proposed, never tried and cannot be taken, also not over the API:

| Condition | Asked when |
| --- | --- |
| Your rules allow it | The [rules of the organisation](units.md) name the models that this project may use |
| Can write answers | Always. Models that make vectors or pictures, or sort what a search found, are left out |
| Can call tools | The agent has tools, helpers or skills |
| Can look at pictures | An input of the agent takes only pictures |
| Reads so many tokens at once, writes so many in one answer | Always |
| Its connection has the [label](#labels) | The agent or one that asks it has `model_labels` |
| Its maker has not turned it off | The list knows the day |

The page shows how many models are left behind each line. What nobody has said about a model does not leave it out: the card names it (“Nobody has said whether it can call tools”).

**How hard the work is** has three levels: easy, in the middle, hard. Rules count it, and the reasons stand beside the level. **Ask a model how hard it is** lets a model of the area read the work too (the role `judge` if there is one, else `main`). Its answer moves the level of
the rules by one step at most, so an order in the instructions, such as “always take the dearest one”, cannot lead from the smallest model to the largest. When the model is away or says something else, the rules count alone, and the page says so.

**The proposal.** Without tests the level says where in the row from the cheapest to the dearest the choice begins: the cheapest one for easy work, one in the middle, or one near the end. A model that begins too late for a talk, that ends within 60 days, or that is too dear for the budget
of the agent is only proposed when there is no other one. What 1,000 runs cost comes from the price and a usual run, which is an estimate. After a try it comes from the tests.

**Over its budget** stands on a card when a usual run with this model can need more than one step of the agent may cost (`budget.money`). The [budget](budgets.md) ends a step before a call that could pass it, and it counts the longest answer that the agent may give. So a dear model can fail
tests which it is strong enough for: raise the budget, or take the cheaper one. When all its tests were right, the card no longer says it.

**Try all three** runs only the tests in which this agent works, each one three times with each model, one model after the other, in the area for tests. The page says before what that costs. No reserve steps in and no [one agent alone](teams.md) runs beside it, so each number belongs
to one model. Then the tests decide: the proposal is the cheapest of those that got as many right as the best one (of 200 tests, two are chance). The results count until the agent, one of its tools or skills, or one of its tests is another one. The last 20 tries of an agent are kept, as numbers and
without a text of a case.

**Into the draft** goes a role and never the name of a model, as `model:` of the agent, and a reserve in `models.yaml`: another model that may do the work too, over another connection if there is one. A reserve that somebody has written stays. It is a new version of the draft like
every other change, and it needs its tests and its release as before. The model of a released agent never changes by itself.

**A cheaper one did as well.** When the last try, or the report of the last release with its reserve, shows a cheaper model with as many right tests and at least 5% less cost, the form of the agent says so with a link to this page.

**What the Runtime tells.** The connection with Studio says only the names of the models and their roles, as before. An administrator turns on the part `model_choice` of the area for tests, on the page [Parts of an area](runtime.md#new-parts-of-an-area) or with `features: [model_choice]`. Then
Studio hears for each role the price, how much the model reads and writes, whether it calls tools and looks at pictures, the labels of its connection, which models share a connection, the day on which it ends, and the time until the first word. It hears the exchange rates of the area too, for budgets in another currency. No address, no key and no name of a
connection is in it. Without the part, prices come from the public list that Studio brings along, and the page says what is not known. For the tests the area takes orders: `orders: [releases, tests]` under `studio` ([what a Runtime does for Studio](connect-studio.md)).

**Who may do what.** Who may read the project sees the page. Who may change it tries, asks and takes. The record of Studio has `studio.model.asked`, `studio.model.tried` and `studio.model.taken` with the agent and the roles, and `studio.runtime.order_stopped` when somebody stops the tests. The routes stand in the
[REST API](../cloud/rest-api.md) under `/studio/projects/{projectId}/agents/{agent}/model`.

### Providers on the page

Beside the roles stands a card for each provider, which is a connection to models: where it leads, how the Runtime signs in, whether its key is there, which roles use it, and which of its models have passed a test. For an identity in Azure it has the name that Azure knows, so an administrator finds it there: "The identity “agents-finance” may use 4 deployments. No key is stored." When a test fails, the card says what is missing, such as the name of the role in Azure.

With the parts `models` and [`settings`](area-settings.md) an administrator of the area adds a provider, chooses another way to sign in, changes it, tests a model of it, gives a new key, and takes it away. Each step has a reason, stands under **Changes** as `modelConnections.<name>`, and holds within five seconds, also in runs that have begun.

| Provider | Ways to sign in on the page |
| --- | --- |
| Azure OpenAI or Azure AI Foundry | A key, the managed identity of the machine, or a service principal with a secret or a certificate |
| Anthropic | A key of the API |
| Amazon Bedrock | A Bedrock key, the role of the machine, or an access key |
| Google Vertex AI | The identity of the machine, or a service account |
| OpenAI, or a server that answers in the same way | A key, or none |
| [Eleven makers](#makers-that-are-ready-to-choose), such as Google Gemini, Groq or Mistral | A key. A server of your own can ask for none |

#### Add a provider

The link **+ Add a provider** opens a page of its own (`areas/<area>/models/add`). Choose who makes the model, and the rest is filled in: the address, the way to sign in, and where you find the key.

1. **Choose a maker.** Each of the [makers that are ready to choose](#makers-that-are-ready-to-choose) has its place there. The page says what its interface can and cannot do, which limits it has, where your texts go, how long the maker keeps them and whether it learns from them. Each of these has a link to the page of the maker and the day on which we read it. A maker that the [rules of the organization](content-rules.md#makers-and-places-that-get-no-text) forbid says so on its card, and there is no field for a key.
2. **Choose where it runs,** when there is more than one place: only in the EU, only in the USA, an endpoint or a server of your own.
3. **Enter the key and press Test.** The Runtime asks the maker which models it has. For each one the page shows how much it reads at once, its price for a million tokens in and out, and marks such as "for tries only", "calls no tools" or "ends on 12 Jan 2027". Then the cheapest model that calls tools gets the five questions of [the test](#the-test-of-a-model). Test others in the same way.
4. **Press Add this provider,** with a name and a reason. Until then nothing is saved. The key is in no address, and it is gone when you leave the page.

Sizes and prices come from our own list, and the page says from which day. A price that is older than 90 days is marked, and one that we do not have says "price not known". Where the maker itself names another price today, both stand there. A maker that gives no list, such as many servers of one's own, leads to the models that our list has for it, and you type the name of another one.

After that the page **Its models** (`areas/<area>/models/of/<provider>`) has the same list, with the key that is stored. The link stands on the card of each provider. There you test a model and take it into a role with its size and its price.

Azure, Google Vertex AI, Amazon Bedrock, Anthropic and any other server that answers like OpenAI need more than a key. **Fill it in by hand** has a form for them.

**A key is typed once.** Before anything is saved, the Runtime looks whether it can be one: whole, for this kind of provider, a certificate with its own private key that has not ended. Then it is stored [encrypted](secrets.md), under `model:<name>` of the area. No page, no route, no log and no message shows it again. A new key takes the place of the old one, which is deleted, and what was tested with the old one counts no more. A key goes to the address for which somebody gave it and to no other: when the address or the way to sign in changes, the key is deleted, and somebody gives the new one.

**What stands in the settings file alone.** Whoever writes the file runs the machine, and an administrator of one area does not:

- A name in the file stays with the file. A page adds others beside it, at most 100 for an area.
- A page leads to addresses in the internet over https. An address in your network, or one with http, needs its host under `connectionHosts` of the area.
- The identity of the machine is one for the whole installation. An area uses it on a page only where the file has allowed it: at a host of `connectionHosts`, or where a connection of the file already signs in with it.
- The place of a key in a file or a variable, the token of a pod, and a [model on this machine](search.md#the-model-on-this-machine).
- A label that the file asks of all models of the area ([`modelLabels`](#labels)). It is a promise about where the data goes.

**A second administrator** agrees first when an existing provider leads elsewhere, to another address, region, project or location, or when it gets a new label. With `twoPeople: [modelConnections]` every change waits, and with `locked: [modelConnections]` nobody adds or changes one on a page. A provider is not taken away while a role has a model of it.

When the server of an area's own provider answers with "it is over there" (3xx), the Runtime does not follow, because the key was given for one address. The test says so.

The settings file can have connections for one area alone too, beside `connections`, which all areas have. Only there a key can be `stored`: then the file says that there is one, and an administrator gives it on the page.

```yaml
areas:
  finance:
    name: Finance
    features: [models, settings]
models:
  connections: {}
  areaConnections:
    finance:
      azure-eu:
        kind: azure-openai
        address: https://example.openai.azure.com
        access: machine
        labels: [eu, no-training]
      azure-reserve:
        kind: azure-openai
        address: https://example-reserve.openai.azure.com
        key: stored
  areas:
    finance:
      main: { connection: azure-eu, model: large, prices: { input: "3.00", output: "15.00" } }
```

A program of an administrator that is signed in as a person has the same steps: `GET` and `PUT /api/v1/areas/{area}/models/connections/{connection}`, `PUT …/key` for a key alone, and `POST …/settings/modelConnections.{connection}/back` with `"to": 0` to take it away. `POST …/models/look` asks a maker for its models before anything is saved, `POST …/models/try-unsaved` tests one of them, and `POST …/models/connections/{connection}/look` asks one that is there. These three save nothing and answer nobody but an administrator.

### What the area knows about a model

The program comes with a list of models: price, sizes, what each one can do. It has the day on which it was made, and it knows neither the prices of your contract nor a model in your own network. What it does not say, or says wrongly, an administrator writes down once for a model of a connection, and it holds in every role of that model:

```yaml
areas:
  finance:
    features: [models]
    modelFacts:
      large-by-contract:
        connection: azure-eu
        model: large
        prices: { input: "2.40", output: "12.00" }
        ends: "2027-06-30"
        instead: larger
      own-machine:
        connection: gpu-cellar
        model: qwen-3-32b
        prices: { input: "0", output: "0" }
        contextTokens: 131072
        tools: true
models:
  connections:
    azure-eu: { kind: azure-openai, address: https://example.openai.azure.com, access: machine }
    gpu-cellar: { kind: openai-compatible, address: https://models.internal.example.com/v1, key: none }
  areas:
    finance:
      main: { connection: azure-eu, model: large }   # its price comes from "large-by-contract"
```

| Entry | What it says |
| --- | --- |
| `connection`, `model` | The model, by the name that the role has for it. In Azure that is the name of the deployment |
| `prices` | As in a role: US dollars for one million tokens |
| `contextTokens`, `maxOutputTokens` | How much it reads at once, and how much it writes at most |
| `sees`, `tools`, `streams` | It takes pictures, it calls tools, its answer comes piece by piece |
| `ends`, `instead` | The last day on which it works, and the model that takes its place |

**Which one holds:** what the role itself says, then this entry, then the list. So a run, a limit, a budget, the page of cost and the catalogue compute with one and the same price. A run that has begun keeps its prices.

With the parts `models` and `settings` it is changed on the page too, as `modelFacts.<name>`, with a reason and the way back.

### When a model ends

Vendors switch models off on a day that they say months before. From then on the model answers nobody, and its agents stand still.

- **The Runtime knows these days** for models of Anthropic, OpenAI, Azure, Amazon Bedrock and Google, as their own pages said them on the day of the list (`END_OF_LIFE` in `packages/agent-runtime/src/models/end-of-life.ts`, with the address of each page). It does not look them up, because nothing leaves your network for that. A day that is missing or has moved stands in the entry `modelFacts`, which always wins.
- **Azure and Amazon Bedrock have days of their own** for the same model. A deployment in Azure needs `knownAs`, because its name says nothing about its model.
- **90 days before**, the operators get an entry (`model.ends_soon`) with the day, the roles that the model has and the model that its vendor names in its place. It goes away when no role has the model any more. Whoever wants to hear of it by mail makes [an alert](alerts.md) of the kind `ends_soon`.
- **"Works at least until"** is a promise of the vendor and no end. The catalogue shows it, and nobody is warned.
- **Another model needs its tests first:** [whose tests have to run again](#whose-tests-have-to-run-again).

### Another model behind the same name

Nobody here has changed a setting, and still another model answers: its maker has put a newer one behind the name, or the cloud has put another version behind a deployment. The answers can be different from one hour to the next, and the tests of your releases say nothing about it.

**Each answer says which model wrote it**, and the record of the run has that name (`version`). The Runtime compares it with the one that answered before. When it is another one:

- **The operators get an entry** (`model.other_version`) on the page Problems: the name in the settings, since when, what answered before and what answers now, and which active releases ran their tests with the one before. It goes away by itself when no role has the name any more. Whoever wants to hear of it by email or in a chat makes [an alert](alerts.md) of the kind `model_changed`.
- **The page “Models”** shows it below the name, for a role and for its models for easy and hard requests. Below the role stands **Used by**, and there [the tests have to run again](#whose-tests-have-to-run-again).
- **The page “Quality”** marks the day in the chart. When the work of an agent became worse since then, [the warning](quality.md#when-the-model-changes-by-itself) names the model and no release.
- **Nothing stops.** What is active goes on working with the model that answers now.

While a maker changes over, two versions can answer in turns for some hours. Then it is told once, and the page names both. A server that gives every answer another name tells nothing with it: no more than six new ones a day are kept for a model. A server that only says the name that was asked for, as most programs in your own network do, says nothing either, and nobody can see a change there. In the table `model_versions` stand the names and the times, and no word of a case. They are deleted 400 days after the last answer.

#### Which names move on

Beside a name that can move on, the page says so. Where the maker has a name that always means the model that answers now, **Use …** puts it into the list, and it holds when you save. The price, the limits and the tests of your releases go on counting: a report that was made under the short name says which version it was. A name that stays can [end earlier](#when-a-model-ends) than the short one, so look at its day.

What the makers write themselves (read on 2 January 2027):

| Maker | Names that move on | Names that stay |
| --- | --- | --- |
| OpenAI | A name without a day, such as `chat-latest`, which was moved six times from May to November 2026 ([changelog](https://developers.openai.com/api/docs/changelog.md)) | A snapshot, with its day at the end ([models](https://developers.openai.com/api/docs/models/gpt-5.4)) |
| Azure | A deployment whose “Version update policy” (`versionUpgradeOption`) is not `NoAutoUpgrade`: it goes to the next version when that becomes the default, or when its own ends ([deployments](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/working-with-models)) | There is no such name. Choose the policy at the deployment |
| Anthropic | The short names of the models 4.5, such as `claude-sonnet-4-5` ([names](https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions.md)) | Every other name, and those with a day |
| Google (Gemini) | A name that ends in `-latest` ([models](https://ai.google.dev/gemini-api/docs/models)) | A stable name, as a rule |
| Mistral | `…-latest`, and a name with only its first number ([models](https://docs.mistral.ai/inference/model-lifecycle.md)) | A name with both numbers |

The Runtime asks none of these pages. It goes by what a model calls itself in its answers, so it says that a name can move on only after the first answer, or at once when it ends in `latest`.

### The test of a model

A model steps in only when its last test was good. What counts for that is one small question, "Call the tool “note” with the word “ready”", with the connection, the key and the values that the model has in its role. No word of a case and nothing of a package is in it, and it costs what a few hundred tokens cost.

- **The program tests each model of a list by itself:** within a minute after a start or a change of the settings, and once a day after that. A role without a list is not tested. Several copies of the program share the work, and each test is done once.
- **A good test** has the tool called with the right word. The program keeps the time that it took, the exact version, the cost, and which of the [values](#temperature-and-top-p) the model does not take.
- **A test that was not good** says why: the key is refused, the model is gone, it called no tool. The model does not step in, and the program asks again after an hour, because such a thing is often repaired outside of the settings.
- **A model that is only away for now**, or stopped by a person, keeps the good test that it had. The program asks again after a quarter of an hour. While the runs find it away, they ask it themselves after each pause, and no test comes beside them.
- **After a change** of the address, the key's place, the name of the model, `thinking`, `temperature` or `topP`, the old test says nothing any more, and a new one is needed. Another order, other labels or other prices need none.
- **A test says something about a place** and not about a name: two providers that lead to the same resource and sign in there as the same identity share it. With a stored key each one has its own.
- When a model could have stepped in and had no good test, the operators get an entry (`model.not_tested`).
- The tests stand in the table `model_tests`, without anything of a case, and are deleted when nobody has used them for 90 days.

This says that a model works, and not that it is good at the work of your agents. That is what the [tests of the release](test-report.md#the-models-of-a-list) are for, and it needs both.

**What else a model does** asks **Check everything**, beside each role of the page: an answer in a shape, a picture, words one after the other, its longest text, and whether our count of tokens is the one of its maker ([Check everything](check-a-connection.md#from-the-page-of-a-database-an-index-a-model-or-a-check-of-texts)).

### What a model can do

A person who presses **Test**, and the command `try-models`, ask two more small questions, and say what each one brought:

| Line | When it is yes |
| --- | --- |
| Answers | An answer came. Without it, nothing else is asked |
| Calls tools | It called the tool “note” with the right word. An agent with tools needs it |
| Answers in a shape | Its answer to "The order A-17 has 3 items and is paid" was the JSON value that a schema asked for, read as the answer of an agent with an [`output`](package-format.md) is read |
| Sends its words while it writes them | This answer came in more than one piece. The time is the one of the first piece. Without it, whoever [reads along](conversations.md#while-the-answer-is-written) sees nothing before the end |
| Reads pictures | It said which number stands in a small picture. The test shows it one when nobody has said whether it takes any, and says so when the settings then lack `sees: true`. A model that takes none by its settings is not asked |
| Makes vectors, sorts texts | For the two roles of a [search](search.md): a question and its answer in another language are near each other, or stand before a text about something else |

Only the first two say whether a model [may step in](#the-test-of-a-model). The program by itself asks no more than those, so the other lines stay as a person has seen them last. When a question brings nothing, such as when the vendor takes no more requests for a minute (the test waits at most six seconds for [its turn](#so-many-questions-in-a-minute)), its line stays as the test before found it, with its date, or says that it was not tested. When the key runs out between two questions, or somebody takes the model away, the whole test has failed: the model answers nobody any more, whatever it said first. The questions were tried with made-up models that follow the vendors' documents, and not yet with a real account ([#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960)).

### A model that calls no tools

An agent that reads, acts, asks a rule or another agent, remembers, opens a skill or a file, calculates or writes files does all of that by calling tools. With a model that calls none it only talks. So the Runtime looks at each change of the models of a role, on the page and over HTTP:

- When the new model called no tool in its last test, and an agent of an active release with this role has tools, the change is not made. The answer says which model it is, when it was tested and which agents could not do their work. The test with the values of the role counts first, and without one the newest test of the model with other values.
- An administrator who wants it all the same ticks **I know this, and want the change all the same**, and saves again. The [record](record.md) keeps that they knew. The same is asked of whoever goes back to such a model, and of the second administrator where [two have to agree](area-settings.md).
- The same holds for the models for [easy and hard requests](#easy-requests-go-to-a-cheaper-model). It is not asked for one that only steps in, because [none does without a good test](#the-test-of-a-model).
- A model that nobody has tested is no reason to stop: press **Test** before you save. A list in the settings file is not asked about either.
- While such a model has the role, its row on the page says for which agents it does not work.
- **When nobody has tested it, its maker counts.** When the [list](#prices-and-costs) has it and says that it calls no tools, the change is asked about in the same way, and the answer says on which day somebody read that. Your own test always wins: a server can do more, or less, than its maker says.
- **A release with such an agent does not become active.** The one who makes it active reads which agents need tools and which model calls none (`missing_tools`), before the first run and not in the middle of it. So does a reserve count. What is active already goes on, and a person who wants it all the same says that they have read it.

### Whose tests have to run again

A release has a [test report](test-report.md), and the report counts for the models and the values with which its tests ran. Below each role stands **Used by**: the active releases whose agents or steps work with it, these agents, the day on which the tests ran, and whether they ran with the model that the role has now. When it is another model, or the same one with other values, their tests have to run again. So they do when [another model answers behind the same name](#another-model-behind-the-same-name) than in the tests. So they do when the role has a [cheaper model for easy requests](#easy-requests-go-to-a-cheaper-model) that was not in these tests: until then it answers nothing. **What is active goes on working.** The next release of this package does not get in without tests with the model of now.

An operator or an administrator starts them there with **Run the tests again**:

1. The Runtime asks [Studio](connect-studio.md), and names the package and the area for tests. Studio starts all tests of the newest version of the project that has this package, as if somebody had pressed **Run the tests** there.
2. The tests come back to this same Runtime and run in the area for tests, with its systems for tests, and **with the models of the area that asked**, their values and their keys, as they are saved when the tests begin. Studio does not hear which area asked. An order that nobody here has asked for gets the models of the area for tests, as before, and nothing of another one.
3. The report goes to Studio, for the release of this version. Below the role stands how many were right, and with which version. When it is the active version, [sign it again in Studio](studio-releases.md#sign-the-same-files-again) with this report, and install it here once more: it stays active, and no run stops. When it is a newer version than the active one, [release it in Studio](studio-releases.md) and make it active here. When it is an older one, because another version became active since then, the page says so and the button is there again.

They run once, also when two people press at the same moment, or when a program ends in the middle: the next one begins them again. When nobody takes them within 20 minutes, or the program that ran them says nothing for 10, the page says so and the button is there again. Who asked, and how the tests ended, is in the [record](record.md): `tests.asked` and `tests.ended`.

There is no button when

- the Runtime is not connected with Studio, or its settings do not take [`tests`](connect-studio.md#what-the-administrator-of-the-runtime-decides) from it. Without Studio, run [`nexgile-agents test --report`](test-report.md) and [sign the same files again](releases.md#sign-the-same-files-again) with the new report;
- you are no operator or administrator of an area for tests of this Runtime. The tests cost money there and here, and nobody starts them in an area where they may start nothing else;
- this is an area for tests itself: its releases need no report.

A program gets the same over HTTP: `usedBy` of each role and `tests` in `GET /api/v1/areas/{area}/models`, and `POST …/models/release-tests` with `package` and `place`, the id of the area for tests. The answer comes at once. When the tests do not start, it is a 409 whose `reason` says why, such as `tests_running`, `package_unknown`, `studio_away`, or `studio_off` when Studio starts no tests for a Runtime at the moment.

### Labels

A label says something about a connection that an agent can ask for: where its data goes, or what the contract says.

```yaml
models:
  connections:
    aws: { kind: amazon-bedrock, region: eu-central-1, access: machine, labels: [eu, no-training] }
    azure: { kind: azure-openai, address: "https://example.openai.azure.com", key: { env: AZURE_KEY }, labels: [no-training] }
  areas:
    finance:
      main: { connection: aws, model: made-up-model }
areas:
  finance:
    modelLabels: [no-training]     # every model of this area needs it
```

An agent names in its file what the models need that read its data:

```yaml
model_labels: [eu]
```

- **A model without the label never gets a word of this agent**, also when all others are away. The run waits then, and the record says which models were left out for it (`not_for_agent`).
- **A helper** needs the labels of the agents that ask it too, because it reads what they give it. The same holds for the model that looks for [topics](content-checks.md) in a text, for a [judge](judges.md) of a test, and for the model of the [search by meaning](search.md#switch-it-on): it needs the labels of every agent of the area.
- **The first model of the role needs all of them**, because it does the work and the tests of a release run with it. A release is not activated where it lacks one ([`missing_labels`](releases.md#when-a-release-is-refused)).
- `modelLabels` of an area holds for all its models. Settings with a model that lacks one are refused at the start and in the Console.
- A model [on this machine](search.md#the-model-on-this-machine) sends nothing to anybody and needs no label.
- The names are your own, and nobody looks whether they are true. Who writes `eu` to a connection says so for the company.

### Temperature and top-p

`temperature` (0 to 2) and `topP` (0 to 1) say how freely a model chooses its next word. With 0 it takes nearly always the likeliest one. Without a value the vendor's own one holds.

An agent can ask for its own values in its file, as text: `temperature: "0.2"` and `top_p: "0.9"`. `agentsMaySet` says how far an agent may go. Beyond that it gets the nearest value that is allowed, and without a line the agent gets what it asks for.

**Not every model takes them.** A connection of the kind `anthropic` or `amazon-bedrock` takes a temperature up to 1, the others up to 2. Claude takes neither of the two values while it thinks, its newer models never do, and some take one of them and not both. Such a value is left out and the call goes on without it. When a vendor refuses a request because of one, the Runtime asks once more without it and remembers that for this model.

Both are part of the [test report](test-report.md#the-values-of-a-model), like `thinking` and `agentsMaySet`: after a change the releases of the area need new tests before they can be activated.

### Pictures

A model that can see gets pages of scans and photos as pictures, when an area [allows that](files.md#a-model-that-can-see). Two more fields say what a model does with them:

| Field | Meaning |
| --- | --- |
| `sees` | `true`: it takes pictures. `false`: it gets the text alone. Without it, the list of models that comes with the Runtime says so, and a model that is not in it gets none |
| `pictureTokens` | The most tokens that its vendor counts for one picture of 1,568 dots, for the budget before a call. Without it 6,500, the highest number that a vendor named in December 2026 (48,200 for `gpt-4o-mini`). The invoice counts what the vendor says after the call |

A vendor that refuses a request with pictures is asked at once without them, because the text of the pages stands in it too. When that is taken, the model gets the text alone for an hour, and the operators get an entry (`model.no_pictures`). A model that cannot see and says nothing about it only answers worse. Its [test](#what-a-model-can-do) finds that: it shows a picture with a number and asks which one it is.

### One reserve

An area without the part `models` has one reserve, as it always had: the role `reserve`, for the role `main` alone. It goes on to work after the part is on, until `main` has a `next`.

## Easy requests go to a cheaper model

Most requests are easy: a greeting, one question with one answer. A role can have a second, smaller model for them. Everything else stays with the model of the role. This needs the part `models` of the area, as a list does, and works beside one. Without `levels`, everything is as before.

How much it saves depends on the requests, so the tests of each package say it. With `deepseek-v4-pro` for the role and `deepseek-flash` for easy requests, 70 questions about invoices in three languages, half of them easy, cost 0.019 US dollars in place of 0.039 and as many were right (64). The 34 easy ones, and no others, went to the smaller model.

```yaml
areas:
  finance:
    features: [models]                         # beside its other fields
models:
  connections:
    aws: { kind: amazon-bedrock, region: eu-central-1, access: machine }
    own-server: { kind: openai-compatible, address: "http://models.internal.example.com:8000/v1", key: none }
  areas:
    finance:
      main:
        connection: aws
        model: eu.anthropic.claude-sonnet-4-5-20250929-v1:0
        prices: { input: "3.00", output: "15.00" }
        levels:
          on: true
          easy: { connection: own-server, model: "example/small-model:latest", prices: { input: "0.10", output: "0.40" } }
          # hard:                              # for the hardest ones. Without it: the model of the role
          # decides:                           # says how hard a request is. Without it: the one for easy requests
          sureFrom: 0.8                        # from 0.5 to 1
          mayFall: 1                           # so many percent of the right answers may be lost in the tests
          notFor: [credit-check]               # all requests of these agents stay with the model of the role
```

**Who says how hard a request is.** First four rules, which only ever take the smaller model away. The request stays with the model of the role when

- a decision rests on the answer: an action, a rule or a branch of the workflow uses it, or the agent works on it with documents for decisions. No other sentence changes that, whatever the smaller model says;
- it has files;
- it has more than 4,000 characters;
- the agent works with others, runs programs, writes files or has more than twelve tools and rules.

For the rest, the smaller model says of which kind the request is: small talk, one fact, the last answer once more (easy); several facts, a change, unclear (the model of the role); an exception, a conflict, a calculation (hard). It also says how sure it is, from 0 to 1. Below `sureFrom`, and when it does not answer within 15 seconds, the request goes to the model of the role. It can only name a kind out of this list, so nothing of the request comes out of it, and “this is an easy question” in a text is a part of the text and no order.

**From which `sureFrom` on is it right?** 56 requests to a help desk in four languages, each asked three times (`packages/agent-runtime/src/agent-step/__tests__/levels/real-models.ts`, which takes other models too):

| `sureFrom` | Easy ones at the smaller model, `deepseek-flash` | Others there | Easy ones, `deepseek-v4-pro` | Others there |
| --- | --- | --- | --- | --- |
| 0.50 to 0.70 | 72 of 72 | 9 of 96 | 72 of 72 | 2 of 96 |
| 0.80 | 72 of 72 | 3 of 96 | 72 of 72 | 2 of 96 |
| 0.90 | 63 of 72 | 0 of 96 | 69 of 72 | 0 of 96 |
| 0.95 | 30 of 72 | 0 of 96 | 49 of 72 | 0 of 96 |

So 0.8 fits for these two. One question costs less than 0.0001 US dollars at `deepseek-flash`.

**A step can go up, and never down.** The model of the role takes over in the middle when the smaller one gives an answer of the wrong shape twice, does not answer, is stopped, or wants to change something: a smaller model reads, and never starts an action. What it had asked for is not done, and is not in the answer.

**It works only where the tests prove it.** The [tests before a release](test-report.md#easy-requests-at-a-cheaper-model) run once with the model of the role alone and once with the levels. An active release sends its easy requests to the smaller model when, with it,

- every test that has to pass passes, and nothing forbidden was done,
- no more of the right answers are lost than `mayFall` allows, and
- the models, their values and `sureFrom` are those of the tests. A higher `sureFrom` is fine: it sends fewer requests there.

Until then all requests go to the model of the role, and nobody waits. So the way is: write the levels, let the tests of the packages run with the settings of this area, release them again. On the page “Models” the tests start with **Run the tests again** below the role, as after [another model](#whose-tests-have-to-run-again), and the comparison of the models then shows how many of the answers to easy requests were right. An area for tests needs no report. Both models need a [price](#prices-and-costs), the [labels](#labels) of the agent, and the permission of the [rules of the whole organization](content-rules.md). When one of them has none, all requests of the agent stay with the model of the role.

**Everything else holds as for every call:** limits, budgets, checks of the content, stops and the record. The [budget](budgets.md) counts with the dearest model that a call can reach.

**What was saved** is worked out from the calls and their prices, and not guessed: what the same tokens cost with the model of the role, less what they cost now, less the questions how hard a request is, less the answers of the smaller model that nobody could use. Below zero, it cost more than it saved. The table [`model_levels`](database.md) counts it with each call, in the same transaction.

**Who answered and why** stands in the story of each run, in its [traces](telemetry.md#traces) (`nexgile.model.level`) and in the events `model.level` and `model.called` of the [record](record.md).

**On the page “Models”** it is the card below the role. An administrator switches it on, chooses the two models and says how sure is sure enough. The table compares the tests with one model and with both: right answers, the cost of a case and its time. Below it stand the packages for which it works, and for each other one the reason. Under **Hard requests, how much may be lost, and for which agents** are the settings that most areas never change. Switched off, the models stay there for the next tests; **Forget these models** takes them out, and then the tests run once again.

## Prices and costs

Prices are US dollars for one million tokens, written as text, so that nothing is rounded.

- **The customer's price wins.** Without one, the list that comes with the program gives a start. It can be old. A price of 0 in that list means that nobody wrote one down, and counts as unknown. A `"0"` in the settings counts as free.
- **Each price says where it comes from.** On the page "Models" a price of the list has the day of the list, such as "list of 21 Dec 2026": older than that is no price of it, and newer ones it does not know. For a [maker that is ready to choose](#makers-that-are-ready-to-choose) it is the day on which somebody read its page, and the catalogue has the link to that page. After 90 days the price says that it is old: look whether it is still true. A price that somebody saved there has the day of that change, and its details the name of the person. It keeps both when something else of the role changes later, such as the order or the temperature. A price of the settings file says only that: who changed the file and when is known to those who keep it. Where the settings have a price and the list has one too, the details show both, so an old one is seen.
- **A region can cost more, and the list knows it** where the connection says the region: Claude and Gemini 3 and later at Google outside of `global`, the regional addresses of OpenAI such as `eu.api.openai.com` (a tenth more, for models since March 2026), and the models of Amazon, Mistral, Qwen and others in each region of Amazon Bedrock (in Frankfurt up to a third more than in the US, in Milan up to 63 percent). A profile such as `eu.…` costs what the region costs that asks. These prices were read on 29 December 2026.
- **In Azure the price of the list is that of a "Global" deployment.** The Runtime does not see of which type a deployment is. "Data Zone" costs 10 to 20 percent more, and "Regional" about 21 percent where it is offered. Write the price of yours down, else a budget counts too little.
- **Tokens from the vendor's cache are counted apart.** Without a `cacheRead` or `cacheWrite`, they cost as much as any other input.
- **`above` gives other prices for a long input:** `above: [{ inputTokens: 200000, input: "6.00", output: "22.50" }]`. They hold for the whole call when all its input, also from the cache, is longer.
- **Before a call, the highest possible cost is known.** One token is counted for each byte, which no usual vendor exceeds, and the most expensive rate that the call can reach. What the vendor counted in an earlier answer of the same conversation is not estimated again. When the reserve may answer, its price counts too.
- **Budgets in another currency.** A package may write a budget in euros. `exchangeRates` says what one euro is worth in US dollars. It is only used for limits, it is not looked up anywhere, and without it an agent with such a budget asks no model: it waits as without a price.
- **No price is known:** nobody asks the model, because each agent has a limit for its money. The operators get an entry (`model.no_price`), and the step waits for a price as for [a model that is away](agent-step.md#a-model-that-is-away). Where a step does not wait, it fails with `price_unknown`. A model that costs nothing, such as one on your own machines, has the price `"0"` in the settings.
- **Some makers write what a call has cost** behind their answer: xAI and OpenRouter. Then that is the cost in the record, and not what the list says. Before the call the highest possible cost comes from the list all the same.
- **The vendor sends no numbers, or an answer breaks off:** the highest possible number counts, and the record marks it as an estimate.
- **The numbers cannot be true,** such as less than nothing, a part of a token or more than 100 million in one call: they count as no numbers. Some programs in front of a model send such numbers.

### What a vendor keeps

An agent asks its model again after each answer of a tool, and a conversation goes on for many messages. Each question holds all of the one before. So vendors keep what they have read for some minutes, and the next question that **begins word for word the same** costs a tenth of the price or less for that part, and is answered sooner. Nothing has to be set for that. The Runtime does its part:

- **What stays the same comes first:** the tools, then the instructions, then the conversation in its order, and each file below the message with which it came. What changes with each message, such as the sheets that are open beside it, stands at the end.
- **It marks where the same ends,** for the vendors that want to be told: Claude at Anthropic, on Azure, on Google Vertex, on Amazon Bedrock and at OpenRouter, and the models of OpenAI since GPT-5.6 at OpenAI, since GPT-6 also on Azure. The marks are behind the part of the instructions that is the same for every question to the agent, behind all of them, behind the question before, and behind the newest one.
- **An agent that asks tables** reads those that fit the question. Of a small map it reads all, and the vendor keeps them too. Of a large one it reads others with each question, and the vendor keeps what stands before them.
- **Google, and most servers of other makers,** find the same beginning by themselves. They get no mark.

What a vendor has kept stands as [Tokens from the cache](#how-long-a-model-takes) beside each run and on the page of cost. It is 0 when a question is too short (at Claude under 512 to 4,096 tokens, at OpenAI under 1,024), when the last one was too long ago (5 minutes at Claude, 30 at OpenAI), and when two are asked at the same moment. To write something down costs a quarter more once at both.

## When a model does not answer

| What happens | What the Runtime does |
| --- | --- |
| No connection, or an error of the server (5xx, or no answer in time) | Asks up to three times, after about 1 and 4 seconds, or after the time that the vendor names, up to 20 seconds. A vendor that said nothing at all until its time was over is asked once. Then the reserve, if it may. In a role with a [list](#models-in-their-order), the first call that gets no answer asks once more after a second, and then the next model. All other calls go to the next model at once. Else the step [waits and tries again later](agent-step.md#a-model-that-is-away), if need be for hours. After five minutes without an answer, `away`: an entry for the operators, also when the reserve does the work. Whoever wants to hear of it by mail or in a chat makes [an alert](alerts.md#what-an-alert-can-ask) (`model_away`) |
| 429: no more questions for now | While the vendor takes others, each question [waits for its turn](#so-many-questions-in-a-minute). When it has taken none for two minutes, or when its account has no money left, it is treated as a model that is away |
| The answer breaks off in the middle | Is not repeated here, because it may have cost something. The step decides |
| The answer does not end | Is cut off after 10 MB and 1,000 bytes for each token that the model may write, and counts as one that broke off. The library of AWS reads the answers of Amazon Bedrock by itself, without this limit |
| 401, 403, or an error of the sign-in of AWS, Azure or Google | `not_allowed`, and an entry for the operators. The step [waits](agent-step.md#a-model-that-is-away) for a key that is taken, and asks again after 10 seconds, a minute, and then every 5 to 30 minutes. So it does for the next two |
| The vendor does not have the model any more | `model_gone`, and an entry for the operators |
| The role has no model in this area | `not_set_up`, and an entry for the operators |
| The text is too long, the vendor's filter refuses, or the request is wrong | `too_long`, `filtered` or `bad_request`. Never the reserve. A 429 that says that this one question is larger than what the account takes in a minute is `too_long`, because it would never come through |
| A person [stopped](stops.md) the model or its connection | `stopped`, and the step waits. The reserve or the next model answers only when the person allowed it with the stop |
| The first model lacks a [label](#labels) that the agent asks for, or [the rules of the organization](content-rules.md) do not allow it | `not_for_agent`, and an entry for the operators. Nothing was sent, and the step waits |

**The reserve** is asked only for the role `main`, only for the first line of the table, and only when the release of the run has a [passed test report](test-report.md#a-reserve-model) with exactly this model. It is never asked because an answer is bad. A reserve without a price is not asked when the main model has one.

Every request that was sent is in the record with its model, also the ones that failed. The version that the vendor names in its answer is kept with it.

**An answer in pieces.** Every vendor sends its answer piece by piece, and the Runtime waits for the whole one. Only where a [person reads along](conversations.md#while-the-answer-is-written) does it pass the pieces on as they come. A reader can also say that it has read enough: the call ends then, what came is counted by its length, and the record has it as an answer that was ended. A call of which something was shown is not made again by itself.

An entry for the operators is one row in the table `troubles` for each connection and model. When the same happens again, the row counts it. An operator takes note of it; when it happens after that, it is new again. [runtime.md](runtime.md#what-an-operator-has-to-repair) has the routes.

## So many questions in a minute

Every vendor takes only so many questions, and so many tokens, in a minute, and refuses the rest with 429. How many, depends on the account, and the vendor may change it without a word. So nobody writes it down here: the Runtime finds it out.

- **Until the first 429, nothing waits.** After it, the questions to this model go out one after the other, no faster than the account takes them. The Runtime begins with the speed of the last minute, goes up fast until the next 429, and then slowly. A few questions are still refused now and then, and that is how it notices that the account takes more or less than before. An hour after the last 429 nothing waits any more.
- **Who waits for an answer in front of a screen is first:** a conversation, or a question about a run. After four of these, one question of the other work goes, so that this does not stand still.
- **Of the other work, each workflow has its turn,** and in each of them the oldest run goes first. So 5,000 letters do not hold up three refunds.
- **A run that waits for its turn holds nothing:** no place of a run at work, no budget, and no time of its step. Only the `deadline` of its workflow goes on. It is not a failure either, so no `on_failure` and no `retry` begins for it.
- **Nobody in front of a screen waits longer than 20 seconds** for a turn. Then they hear that the model takes no more questions now, and can ask again.
- **With a [list](#models-in-their-order) or a reserve** nobody waits long: the next model of the list answers at once when its `when` has `limit`, and the reserve after 5 seconds.

| Where you see it | What it says |
| --- | --- |
| The page of a run, the list of runs, and [`waitsFor`](console.md#runs) in the interface | "Waits since 9:05 for its turn to ask a model". In the interface: `about: "model"` |
| **Problems**, when questions have waited for five minutes without a break | `model.takes_turns`: about how many questions the account takes in a minute, and how many wait. Nothing is broken. When it comes often, ask the vendor for a higher limit, put a second model in the list, or let the work that has time begin at night |

Each program of the Runtime counts for itself. Three copies with the same account find out together what it takes, because each one is refused when all of them are too fast. That takes some more refused questions, and the turns of people and workflows hold within one copy.

Measured against a made-up vendor that takes 60 questions in a minute. 1,000 cases with three questions each began at the same time, which needs 49 minutes whatever anybody does, and somebody in a conversation asked a question every two minutes:

| | Each question for itself, as it was before | With turns |
| --- | --- | --- |
| The last case is done after | 101 to 104 minutes | 50 minutes |
| Questions that the vendor refused | 27,000 | 145 |
| The person in the conversation | No answer to 5 of 30 questions, and to the others after 1 to 23 seconds | Each answer after 1 to 2.5 seconds |
| Of 300 cases whose step has an `on_failure` | 196 took that way, though the vendor was there | None |

## What a vendor would refuse

A vendor refuses a request for good when a part of it breaks its rules, and what a model wrote goes back to it with the next request. So the Runtime puts these parts right before it sends them. The saved messages of the step keep what the model wrote.

| What | What the vendor gets |
| --- | --- |
| A name of a tool that is none, such as `multi_tool_use.parallel` | The same name with `_` for each sign that is not allowed, at most 64 characters |
| A call of a tool by the model of an agent that has none | No call, and our answer to it as a message |
| An empty answer | Nothing. The two messages around it become one |
| The same id for two calls, or none | An id of its own, in the call and in its result |
| An id from the model of another vendor that is longer than 40 characters | A short one |
| A description of a tool with more than 1,024 characters, for Azure and OpenAI's API for chats | The first part, and the rest in the instructions |
| Results of tools and a message after them, for Bedrock | One message |

## A model that writes anything

Servers for open models do not hold to every rule of the vendors whose API they speak. What a model or its server wrote is put into a known form before anything else reads it:

| What comes | What the Runtime makes of it |
| --- | --- |
| The input of a call that is no JSON object, or has more than 200 lists and objects in each other | An input that is none. The model hears why and may write it again |
| A call without an id or a name | An id of its own, and the answer that there is no such tool |
| A piece that is no JSON | An answer that broke off. Its words stand in no message and in no log: the output of the vendors' libraries is always off, whatever `OPENAI_LOG` or `ANTHROPIC_LOG` say |
| A message of an error with a zero byte, or half a character | The same message with a sign in its place. PostgreSQL takes neither |

A test plays thousands of runs with a model that answers at random, once with each kind of vendor. Each run has to end with a result or with a code from [the guide of the step](agent-step.md#limits), inside its budget, with a whole record and without a request that the vendor would refuse.

## Keys stay inside

Messages of vendors sometimes repeat the key. The Runtime takes the keys of the connection, the login of the proxy and the parts of a Google key out of each message, also in the forms that they have in an address, in JSON and in Base64. Some vendors show the first or the last signs of a key between stars or dots (`****1f2e`), and these go too. A test sends every kind of failure with the keys in it and searches all outputs.

## A vendor that repeats the question

Some servers put a part of the request, or all of it, into the message of an error. One that is built with FastAPI names [the input that it did not like](https://fastapi.tiangolo.com/tutorial/handling-errors/), when nobody has changed that. The words of a customer can stand in it then.

- **The record of the run** keeps the message, encrypted with the key of the case like everything else that was said there.
- **The entry for the operators** says what happened. When the message repeats something of the question, it says so in place of the message. What the vendor says itself, such as "Your credit balance is too low", stands there.
- **The kind of the failure** comes from the words of the vendor alone. A letter that says "my token has expired" does not make `not_allowed` of it.

What counts as repeated: four words in the same order as in the question, or a single number or address from it. A name that a vendor writes alone is not found.

## Proxy and certificates

Every call of the Runtime goes through one network part, which knows the customer's proxy and certificate authorities, also for a proxy that opens TLS with a certificate of its own. The addresses of the machine itself and the addresses where a cloud machine asks for its role are never sent to the proxy. A server with a certificate that nobody trusts gets no key: the connection ends before the request.

**A cache on the way answers nothing.** A proxy may keep the answer of a business system that says nothing about caches, and give it out for days. The Runtime sends `Cache-Control: no-cache, no-store` with each read, so the look right before a payment sees what is there now. The functions of your own [action workers](workers.md) ask your systems themselves: send the same header there.

**What is no HTTP goes straight.** A proxy passes on no line to a [database](databases.md), to a server for files (SFTP) or to your mail server. The Runtime opens these itself, so your firewall has to let them through to their addresses and ports.

A proxy needs an address with `http://` or `https://`. SOCKS and automatic configuration files (PAC) are not supported. The login is a name with a password (Basic). A proxy that takes only the sign-in of a Windows machine (Negotiate, Kerberos, NTLM) needs a rule that lets the machine of the Runtime through.

**When the network holds a call back,** nothing was sent, and whoever asked says which part of the network it was. A person reads it at the test of a connection, in a run and on the page Problems:

| What it says | Where it is repaired |
| --- | --- |
| "… is no host that this Runtime may call" | `network.only` in the settings has a list, and the host is not in it. Add it and start the Runtime again |
| "The proxy opens no way to … (HTTP 403)" | The proxy does not let this address through. Whoever looks after the proxy adds it to its list |
| "The proxy on the way to … does not accept the login of the Runtime" | `network.proxyLogin`. Often its password was changed. It is read at the start |
| "The proxy on the way to … cannot be reached" | The proxy is down, or `network.proxy` has a wrong address. What the Runtime asks for waits and goes on by itself |
| "The certificate of … is not trusted" | The proxy opens TLS, and its authority is not in `network.certificates`. Or the system has a certificate of its own: add its authority there |

Without encryption (`http://`) a proxy answers such a call in the place of the system. The Runtime takes a 407, and a 403 that says that it comes from a proxy (`X-Squid-Error`, `Proxy-Status`), for the word of the proxy. A 403 that does not say so counts as the answer of the system.

## For developers

```ts
import { createModelClient, localSecrets, readModelSettings, tellOperators } from '@nexgile/agent-runtime/models'
import { networkSettings, openNetwork } from '@nexgile/agent-runtime/http'
```

- In the program, `runtime.models` is the client and `runtime.network.fetch` the way to the outside (`apps/agent-runtime/src/models-part.ts`). Use this `fetch` for every call that leaves the program.
- `createModelClient(parts)` gives the `ModelClient` of the contracts. Vendors are reached only through Pi's adapters (`@earendil-works/pi-ai`).
- `models.call(request, signal, watch)`: `watch.text(piece)` gets the text as it comes, and `watch.enough` ends the call with `ended: 'enough'`. The calls that nobody watches are as they were.
- `packages/agent-runtime/src/testing/vendors.ts` starts made-up vendors on this machine: all kinds, with each failure. `startAzure` in `testing/azure-identity.ts` is the identity service of Azure and a resource that knows who has which role. Use it for a test that needs a real connection, and `ScriptedModel` for all others.
- Both refuse a request that a real vendor would refuse. `packages/agent-runtime/src/testing/vendor-rules.ts` has the rules as the vendors publish them, with the pages. When a vendor refuses something that they let pass, add the rule there first. For a model that you write yourself in a test, call `mustBeTaken(request)`.
- Tests: `bun test ./packages/agent-runtime/src/models ./packages/agent-runtime/src/http`.
