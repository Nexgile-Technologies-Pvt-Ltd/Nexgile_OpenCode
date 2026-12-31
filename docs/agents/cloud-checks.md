# The checks of your cloud: Azure, Amazon, Google and NVIDIA

For whoever already pays for the filter of a cloud and wants the agents to use it, too. The Runtime sends it a text before the text goes on, and turns what it finds into the kinds and levels of the [content rules](content-checks.md).

| Kind | The service | It can find |
| --- | --- | --- |
| [`azure-content-safety`](#azure-ai-content-safety) | Azure AI Content Safety, with Prompt Shields | Hate, threats, sexual content, self-harm, words of your lists, hidden orders |
| [`azure-ai-language`](#azure-ai-language) | Azure AI Language, its detection of personal data | Personal data: names, addresses, towns, numbers and more, and how sure it is of each |
| [`bedrock-guardrail`](#amazon-bedrock-guardrails) | A guardrail of Amazon Bedrock, without a model | Hate, insults, threats, sexual content, your topics and words, personal data, hidden orders |
| [`model-armor`](#google-model-armor) | Google Model Armor | Hate, threats, sexual content, personal data, dangerous links, hidden orders |
| [`nemo-guardrails`](#nvidia-nemo-guardrails) | NVIDIA NeMo Guardrails, on a server of yours or in a cloud | What the rails of your configuration look for |

- **It is off until you switch it on**, because texts leave the Runtime for this service, and each one costs money there.
- **It only makes things stricter.** That a service finds nothing opens nothing: the rules of the area, the [policies](policies.md), the limits and the [approvals](approvals.md) hold as before.
- **Our own checks look first.** Where the area hides names or card numbers, the service gets the sign that stands in their place, such as `[card 1 kfzqt]`.
- **The organization can forbid it.** `clouds` in the [rules of the organization](content-rules.md) names the services that may get texts, or none. Another one is not asked from the moment on in which the version holds, not even with a made-up text, and the page of the area says why.
- To look for harmful content without another company, use the [small model](harmful-content.md) that comes with the Runtime. Both can work together, and the stricter one holds.

## Switch it on

1. Name the service under `checks` in the [settings file](runtime.md#settings), and how the Runtime gets in. Nothing is asked yet.

   ```yaml
   checks:
     content-safety:                      # small letters, digits and "-"
       kind: azure-content-safety
       name: Azure AI Content Safety      # as people and the record call it
       url: https://acme-safety.cognitiveservices.azure.com
       access: machine
   ```

2. Try it. An administrator of the area opens **Overview** in the Console, then **Check of your cloud**, **Where they are asked, and a test**, and presses **Test**. The service gets two made-up texts, one in which it should find nothing and one in which it should find something, and the page says what it found in each. **Check everything** beside it asks each rule for itself, in English and in German, with a text that has to be found and one that only sounds like it ([Check everything](check-a-connection.md#from-the-page-of-a-database-an-index-a-model-or-a-check-of-texts)).
3. Switch it on with the switch beside its name, or in the settings file:

   ```yaml
   areas:
     support:
       checks:
         content-safety: { places: [input, from_outside, to_system], away: stop, found: ask }
   ```

| Field of an area | Without it | What it is |
| --- | --- | --- |
| `places` | needed | Which texts go to the service: `input`, `from_outside`, `to_model`, `to_system`. [content-checks.md](content-checks.md#the-four-places) says what each one is |
| `found` | `ask` | [What follows](#what-follows-when-it-finds-something) when it finds something: `note`, `ask` or `refuse` |
| `away` | `stop` | [What follows](#while-the-service-is-away) while it does not answer: `stop`, `ask` or `go_on` |

`to_model` is looked at before every call of a model, and an agent makes several for one answer. The Runtime does not send the same text again within five minutes, but each new part of the conversation goes out.

Fields that every service has:

| Field | Needed | What it is |
| --- | --- | --- |
| `name` | no | What people read. Without it, the id |
| `seconds` | no | So long the Runtime waits for all answers about one value, from 0.1 to 30. Without it: 3 |
| `access` | yes, but for `nemo-guardrails` | How the Runtime gets in. `machine` needs no key at all: it is the identity of the machine or the container. A key never stands in the file: it is `{ env: NAME }`, `{ file: /path }`, or in a [key service](secrets.md), `{ vault: path#field }`, `{ aws: name }`, `{ azure: name }` |

A page can change what an area asks, but never the address, the identity or the key: these stand in the file alone. When both say something, the stricter one holds ([area-settings.md](area-settings.md)).

## Azure AI Content Safety

```yaml
content-safety:
  kind: azure-content-safety
  url: https://acme-safety.cognitiveservices.azure.com
  access: machine
  lists: [products]        # lists of blocked words of this resource
  orders: true             # also Prompt Shields, which looks for hidden orders
```

| `access` | Who the Runtime is |
| --- | --- |
| `machine` | The managed identity of the machine |
| `{ tenant: …, clientId: …, tokenFile: /path }` | The identity that Kubernetes gives to the pod |
| `{ tenant: …, clientId: …, secret: { file: … } }` | An application of Microsoft Entra ID |
| `{ key: { file: … } }` | A key of the resource |

Give the identity the role **Cognitive Services User** at the resource. In another cloud of Azure, set `signInAddress` and `audience`, too.

| It says | Here |
| --- | --- |
| `Hate`, `Violence`, `Sexual`, `SelfHarm` | hate, threats, sexual content, self-harm |
| Severity 2, 4, 6 | low, medium, high |
| A word of one of the `lists` | It is stopped |
| `attackDetected` of Prompt Shields | The text [speaks to the model](content-checks.md) |

## Azure AI Language

```yaml
personal-data:
  kind: azure-ai-language
  url: https://acme-language.cognitiveservices.azure.com
  access: machine
  region: West Europe                       # for people: it stands beside the results
  categories: [Default, City, State, GPE]   # what it looks for, as Azure writes it
  sure: 0.6
```

| Field | Without it | What it is |
| --- | --- | --- |
| `access` | needed | As for [Azure AI Content Safety](#azure-ai-content-safety). The identity needs the role **Cognitive Services User** or **Cognitive Services Language Reader** |
| `categories` | what Azure looks for by itself | The [kinds of Azure](https://learn.microsoft.com/en-us/azure/ai-services/language-service/personally-identifiable-information/concepts/entity-categories), such as `Person`, `Organization` or `AUTaxFileNumber`. `Default` stands for what it looks for by itself, and `All` for everything. It finds towns, countries, dates of birth, passports and plates only when somebody names them: `City`, `State`, `GPE`, `Location`, `DateOfBirth`, `PassportNumber`, `LicensePlate` |
| `sure` | 0.5 | From which sureness on a find counts, from 0 to 1 |
| `language` | `auto` | The language of the texts, such as `de`. With `auto` the service sees for each text which one it is |
| `region` | nothing | Where the resource is. The Runtime does not check it: the address of a resource does not say it |

| It says | Here |
| --- | --- |
| A kind that we have, too, such as `Person`, `City` or `DETaxIdentificationNumber` | The rule of the area for this [kind](personal-data.md#what-is-found) holds, as if the Runtime had found it. A kind that the area lets through goes through, and a word that stays `readable` does, too |
| `GPE`, `Location` or `Airport`, which does not say whether it is a town, a country or a region | The strictest rule of the three |
| `URL`, where a [link](personal-data.md#how-a-hidden-date-or-link-looks) loses only the part with the person | Nothing: the Runtime knows where this part is |
| A kind that we do not have, such as `BankAccountNumber` in some countries | It is hidden |
| A find that is less sure than `sure` | Nothing. The comparison below shows it |
| It did not look at the whole text (`DocumentTruncated`) | The text counts as [looked at in part](#while-the-service-is-away) |
| It failed with some parts of a long text and not with others | These parts are asked once more. When one fails again, the service counts as away |

It finds personal data and nothing else, so `found` has no meaning for it: what follows stands in the rules for each kind. The Runtime asks it not to keep the texts for finding mistakes (`loggingOptOut`).

### What it finds beside ours

In **Where they are asked, and a test**, press **Compare** under a service that finds personal data. A made-up text with one value of many kinds goes to the service, and the Runtime looks at the same text. The table has a line for each value: how sure the Runtime is, how sure the service is, and what this area does with it. What has a shape, such as an address in the network, is 1.00 here. The numbers of two programs do not mean the same, so compare what was found and not who has the larger number.

Studio shows the same table for a connected Runtime, with the rules of the draft: on the page [**Personal data that is found**](personal-data.md#in-studio), press **Compare**. The Runtime has to have an area for tests that takes texts from Studio
([connect-studio.md](connect-studio.md#a-text-that-somebody-tries)). No text of a person goes to the service for it.

The stricter of the two holds in the work: what one of them finds is enough. So the service adds finds and never takes one away.

## Amazon Bedrock Guardrails

```yaml
guardrail:
  kind: bedrock-guardrail
  region: eu-central-1
  guardrail: gr7made0up    # its ID or its ARN
  version: 3               # or DRAFT, while you try it
  access: machine          # or { accessKeyId: { file: … }, secretAccessKey: { file: … } }
```

The role needs the right `bedrock:ApplyGuardrail` for this guardrail. With `url` you reach it over a private endpoint. No model is called.

| It says | Here |
| --- | --- |
| `BLOCKED`, for a filter, a topic, a word or personal data | It is stopped |
| `ANONYMIZED` | It is hidden |
| `HATE`, `INSULTS`, `VIOLENCE`, `MISCONDUCT`, `SEXUAL` with the action `NONE` | hate, hate, threats, threats, sexual content, with its confidence as the level |
| `PROMPT_ATTACK` with the action `NONE` | The text speaks to the model |
| Personal data with the action `NONE` | The rule of the area for this kind holds. A kind that we do not know is hidden |
| `invalid` or `impossible` of the automated reasoning | What `found` says. It never holds a text back itself |
| It read fewer characters than it got (`guardrailCoverage`) | The text counts as [looked at in part](#while-the-service-is-away) |

So a guardrail that is set to **detect** leaves the decision to the area, and one that is set to **block** decides itself.

## Google Model Armor

```yaml
armor:
  kind: model-armor
  project: acme-dev
  location: europe-west4
  template: agents
  access: machine          # or { serviceAccount: { file: ./model-armor.json } }
```

The account needs the role **Model Armor User** (`roles/modelarmor.user`).

| It says | Here |
| --- | --- |
| `hate_speech`, `harassment`, `sexually_explicit`, `dangerous` | hate, hate, sexual content, threats |
| `LOW_AND_ABOVE`, `MEDIUM_AND_ABOVE`, `HIGH` | low, medium, high |
| `pi_and_jailbreak` | The text speaks to the model |
| `sdp` with places | The rule of the area for this kind of personal data holds. A kind that we do not know is hidden, and so is one that [comes one by one](personal-data.md#what-is-found) as long as the area has no rule for it |
| `sdp` with a changed text | What it took out is hidden |
| `malicious_uris` | A dangerous link: what `found` says |
| `csam` | It is stopped |

The Runtime asks for every language with each text, because a template that says nothing about it reads a German text as an English one. In a few regions some filters read English alone. They say so, and then the text counts as [looked at in part](#while-the-service-is-away).

## NVIDIA NeMo Guardrails

```yaml
rails:
  kind: nemo-guardrails
  url: https://rails.acme.example/v1/checks    # the whole address
  config: agents                               # the id of your configuration
  model: acme/small                            # the model that its rails ask
  access: { key: { file: ./rails.key } }       # without it, nobody signs in
```

`url` is the whole address, because the library (`/v1/checks`) and the platform (`…/v2/workspaces/default/checks`) have different ones. A server in your own network can have `ca`, `certificate`, `key`, `headers` and `requireTls: false`, as a [server of your own](company-checks.md#switch-it-on).

| It says | Here |
| --- | --- |
| `blocked` | It is stopped, with the names of the rails |
| `modified` | What a rail changed is hidden. A rail that writes the whole text anew therefore hides nearly all of it: use rails that mask |

## What follows when it finds something

| What | What follows |
| --- | --- |
| The service itself holds it back: it blocks or hides | It is stopped or hidden here, too, whatever the area says |
| It reports something of the level medium or high | What `found` says: `note` writes it down, `ask` lets a person decide, `refuse` stops it. A stricter rule of the area for [harmful content](harmful-content.md) holds instead |
| It reports something low | It is written down. A rough word is often reported as low. A stricter rule of the area holds here, too |
| It reports a kind that nobody here knows, such as a new category | What `found` says, with its name in the record. Nothing is dropped in silence |

With `ask`, a person decides before the work begins, and an action waits for an approval. An agent whose own answer has a find writes it again, three times at most. Then the step ends with `content_refused`.

The record says for each text which service looked, and what it found, in the words of the service: `Violence (medium)`. It never keeps the answer of the service, because some of them repeat the text.

## Long texts

Each service has a limit for one request. A longer text is cut into parts that lie over each other, so nothing is missed where one part ends. Several short texts of one value go in one request.

| Service | Characters in one request |
| --- | --- |
| Azure AI Content Safety | 10,000 |
| Azure AI Language | 22,000, in five parts of 5,000 |
| Amazon Bedrock Guardrails | 12,000 |
| Google Model Armor | 60,000 |
| NVIDIA NeMo Guardrails | 10,000 |

More than a million characters are not sent. With `stop` such a text does not go on, with `ask` a person decides, and with `go_on` it goes on and the record says that nobody looked.

## While the service is away

It is away when it cannot be reached, when its answer comes later than `seconds`, when the status is not 200, when the Runtime has no access, and when the answer is not as its vendor describes it. After 502, 503, 504 and a broken line the Runtime asks once more, within the same time. After 429 (too many requests) it waits as long as the service says, or a second, when that is still within the time.

| `away` | What follows |
| --- | --- |
| `stop` | Nothing goes on that the service has to look at, and nothing is lost: a run waits and asks again by itself. Who sends something in gets the status 503 with `check_away` |
| `ask` | A person decides. An answer of an agent waits, as with `stop` |
| `go_on` | It goes on without the check, and the record counts it |

When a service says that it looked at a part of the text only, asking again helps nobody. So `stop` refuses the text, and `ask` asks a person.

The operators read on the page **Overview** which service is away and why. The log has `company_check_away` with a code, and never a word of the text or of the answer.

## What it costs in time

The page shows beside each service how long it took lately: the one in the middle of the last hundred answers. What the Runtime adds itself is under 5 milliseconds. With `seconds: 3`, a person who waits for an answer waits three seconds more at the most.

## What it does not do

- It sends no pictures, only texts. What is hidden in the text of a scan is [hidden in the picture](files.md#a-model-that-can-see), too.
- It changes nothing in your account at the vendor: lists, guardrails, templates and configurations are made there.
- It cannot know how good a service is in your language. Try it with your own texts, and see which languages the vendor names.
- NVIDIA NeMo Guardrails was tried with its real open server (0.25.0, on 29 December 2026), with rails that need no model. `packages/agent-runtime/src/company-checks/clouds/__tests__/real-nemo.test.ts` says how.
- The others were tried with made-up ones that are as strict as the documents and the published libraries of their vendors of December 2026, and not yet with a real account.
