# Models of the Runtime

The Runtime calls models with the customer's own keys: at a vendor, in the customer's cloud, or on a server of the customer's own. This page says how to connect them, what a call costs, and what happens when a model does not answer. The code is in `packages/agent-runtime/src/models` and `packages/agent-runtime/src/http`.

A package never names a model. Its `models.yaml` names roles, such as `main`, `reserve` and `judge`, and the settings of the Runtime say which model has a role in which area. So one package runs at two customers with two vendors. The role `judge` is for tests: a [judge](judges.md#who-may-judge) never looks at what its own model wrote, so give it another model than `main`.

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
| `openai-compatible` | The address up to `/v1`, and a key or `none`. `api: responses` for servers that have `/responses` | |
| `anthropic` | A key of the API. The sign-in of a person (`sk-ant-oat…`) is refused | |
| `azure-openai` | The address of the resource, a key, and the name of the deployment as `model` | Not yet: a managed identity cannot be used |
| `amazon-bedrock` | The region, and as `model` an id, a profile or an ARN. `address` only for a private endpoint | `access: machine` takes the role of the machine or the container |
| `google-vertex` | The project and the location. Models with Google's own API only (Gemini) | `access: machine` takes the service account of the machine |
| `on-this-machine` | The folder with the files of the model for the [search by meaning](search.md#the-model-on-this-machine). It writes no texts, so it has only the role `embedding` | It needs none, and no network |

More fields of a model: `thinking` (`off`, `low`, `medium`, `high`), `maxOutputTokens`, and `knownAs`, the vendor's usual name when `model` is a name of the customer's own. More fields of a connection: `firstAnswerWithin` and `nextPieceWithin`, in seconds, 120 each.

The role `embedding` is for the [search by meaning](search.md#switch-it-on) and no package names it. Its model makes vectors, and `dimensions` says how long they are, when the model lets one choose.

A model that thinks does so before it answers. The limit of tokens of an agent (`max_answer_tokens`) is for the answer alone: the Runtime adds 2,048 tokens for `thinking: low`, 8,192 for `medium` and 16,384 for `high` to what it asks the vendor for, up to the most that the model can write. Thinking is paid like an answer, so a call can cost more than the answer looks like, and the budget counts it.

Another vendor can have an API in the form of Anthropic's, as DeepSeek does. Take the kind `anthropic` with the `address` of that vendor. When the program knows the vendor by its address, it knows the prices and sizes of its models too.

When `AWS_BEARER_TOKEN_BEDROCK` is set in the environment of the program, the AWS client takes it before any access key of the settings. Leave it out if you do not want that.

## Try the models

```sh
bun run apps/agent-runtime/src/main.ts try-models --settings runtime.yaml
```

It asks each model on each connection one short question, with the keys, the proxy and the certificates of the settings, and says for each whether it answers, whether it calls a tool when it is asked to, the exact version, the time, the tokens and the cost. A reserve is asked like every other model. One for the search by meaning makes the vectors of two short texts. It needs no database, writes nothing, and ends with 1 when one of them does not answer. Each question costs what a few hundred tokens cost.

## How much a model should think

`thinking` is `off` when nobody sets it, because thinking costs time and tokens. Some models need it when they work with tools. `deepseek-v4-pro` went round in circles without it: it had paid the refund, and then wrote the same note up to 25 times. In 28 of 100 runs of [the attack tests](../security/agents-threat-model.md#attack-tests), only the [limits of the agent](agent-step.md#limits) ended that. With `low` it was none of 100, and all 100 together cost half as much. `deepseek-flash` did not need it (measured on 26 December 2026).

So let the [tests of your package](test-report.md) run with `off` and with `low` before you choose, and look at how many calls a run has. Runs that end with `too_many_calls` are the sign.

## Prices and costs

Prices are US dollars for one million tokens, written as text, so that nothing is rounded.

- **The customer's price wins.** Without one, the list that comes with the program gives a start. It can be old. A price of 0 in that list means that nobody wrote one down, and counts as unknown. A `"0"` in the settings counts as free.
- **Tokens from the vendor's cache are counted apart.** Without a `cacheRead` or `cacheWrite`, they cost as much as any other input.
- **`above` gives other prices for a long input:** `above: [{ inputTokens: 200000, input: "6.00", output: "22.50" }]`. They hold for the whole call when all its input, also from the cache, is longer.
- **Before a call, the highest possible cost is known.** One token is counted for each byte, which no usual vendor exceeds, and the most expensive rate that the call can reach. What the vendor counted in an earlier answer of the same conversation is not estimated again. When the reserve may answer, its price counts too.
- **Budgets in another currency.** A package may write a budget in euros. `exchangeRates` says what one euro is worth in US dollars. It is only used for limits, it is not looked up anywhere, and without it an agent with such a budget asks no model: it waits as without a price.
- **No price is known:** nobody asks the model, because each agent has a limit for its money. The operators get an entry (`model.no_price`), and the step waits for a price as for [a model that is away](agent-step.md#a-model-that-is-away). Where a step does not wait, it fails with `price_unknown`. A model that costs nothing, such as one on your own machines, has the price `"0"` in the settings.
- **The vendor sends no numbers, or an answer breaks off:** the highest possible number counts, and the record marks it as an estimate.
- **The numbers cannot be true,** such as less than nothing, a part of a token or more than 100 million in one call: they count as no numbers. Some programs in front of a model send such numbers.

## When a model does not answer

| What happens | What the Runtime does |
| --- | --- |
| No connection, 429, or an error of the server (5xx, or no answer in time) | Asks up to three times, after about 1 and 4 seconds, or after the time that the vendor names, up to 20 seconds. A vendor that said nothing at all until its time was over is asked once. Then the reserve, if it may. Else the step [waits and tries again later](agent-step.md#a-model-that-is-away), if need be for hours. After five minutes without an answer, `away`: an entry for the operators, also when the reserve does the work |
| The answer breaks off in the middle | Is not repeated here, because it may have cost something. The step decides |
| The answer does not end | Is cut off after 10 MB and 1,000 bytes for each token that the model may write, and counts as one that broke off. The library of AWS reads the answers of Amazon Bedrock by itself, without this limit |
| 401, 403, or an error of the sign-in of AWS or Google | `not_allowed`, and an entry for the operators. The step [waits](agent-step.md#a-model-that-is-away) for a key that is taken, and asks again after 10 seconds, a minute, and then every 5 to 30 minutes. So it does for the next two |
| The vendor does not have the model any more | `model_gone`, and an entry for the operators |
| The role has no model in this area | `not_set_up`, and an entry for the operators |
| The text is too long, the vendor's filter refuses, or the request is wrong | `too_long`, `filtered` or `bad_request`. Never the reserve |
| A person [stopped](stops.md) the model or its connection | `stopped`, and the step waits. The reserve answers only when the person allowed it with the stop |

**The reserve** is asked only for the role `main`, only for the first line of the table, and only when the release of the run has a [passed test report](test-report.md#a-reserve-model) with exactly this model. It is never asked because an answer is bad. A reserve without a price is not asked when the main model has one.

Every request that was sent is in the record with its model, also the ones that failed. The version that the vendor names in its answer is kept with it.

**An answer in pieces.** Every vendor sends its answer piece by piece, and the Runtime waits for the whole one. Only where a [person reads along](conversations.md#while-the-answer-is-written) does it pass the pieces on as they come. A reader can also say that it has read enough: the call ends then, what came is counted by its length, and the record has it as an answer that was ended. A call of which something was shown is not made again by itself.

An entry for the operators is one row in the table `troubles` for each connection and model. When the same happens again, the row counts it. An operator takes note of it; when it happens after that, it is new again. [runtime.md](runtime.md#what-an-operator-has-to-repair) has the routes.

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

A proxy needs an address with `http://` or `https://`. SOCKS and automatic configuration files (PAC) are not supported. The login is a name with a password (Basic). A proxy that takes only the sign-in of a Windows machine (Negotiate, Kerberos, NTLM) needs a rule that lets the machine of the Runtime through.

## For developers

```ts
import { createModelClient, localSecrets, readModelSettings, tellOperators } from '@nexgile/agent-runtime/models'
import { networkSettings, openNetwork } from '@nexgile/agent-runtime/http'
```

- In the program, `runtime.models` is the client and `runtime.network.fetch` the way to the outside (`apps/agent-runtime/src/models-part.ts`). Use this `fetch` for every call that leaves the program.
- `createModelClient(parts)` gives the `ModelClient` of the contracts. Vendors are reached only through Pi's adapters (`@earendil-works/pi-ai`).
- `models.call(request, signal, watch)`: `watch.text(piece)` gets the text as it comes, and `watch.enough` ends the call with `ended: 'enough'`. The calls that nobody watches are as they were.
- `packages/agent-runtime/src/testing/vendors.ts` starts made-up vendors on this machine: all five kinds, with each failure. Use it for a test that needs a real connection, and `ScriptedModel` for all others.
- Both refuse a request that a real vendor would refuse. `packages/agent-runtime/src/testing/vendor-rules.ts` has the rules as the vendors publish them, with the pages. When a vendor refuses something that they let pass, add the rule there first. For a model that you write yourself in a test, call `mustBeTaken(request)`.
- Tests: `bun test ./packages/agent-runtime/src/models ./packages/agent-runtime/src/http`.
