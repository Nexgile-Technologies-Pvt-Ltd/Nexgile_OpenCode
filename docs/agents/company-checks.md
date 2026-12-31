# Checks of your own company: over HTTP, and in Open Policy Agent

For whoever has rules that no product knows: a list of countries to which nothing is sent, words that belong to one customer, or policies for all programs of the company in one place. The Runtime asks your own server before a text or an action goes on, and does what it answers.

There are two kinds:

| Kind | It is asked | It answers |
| --- | --- | --- |
| [`http`](#a-server-over-http) | about texts and values, in the places that the area chooses | go on, note it, hide these parts, ask a person, or stop |
| [`opa`](#an-open-policy-agent) | whether something may be read or changed, each time | yes or no, by your policies in Rego |

**A yes of your server opens nothing.** The [content checks](content-checks.md), the [policies](policies.md) of a package, its limits and its [approvals](approvals.md) hold as before. Your server can only stop more. Checks of an answer that need no server, such as valid SQL and a valid OpenAPI document, are [formats of a text](package-format.md#shapes-of-data).

## Switch it on

Nothing here happens until the [settings file](runtime.md#settings) names a server under `checks`, and an area names it, too:

```yaml
checks:
  export-control:                        # small letters, digits and "-"
    kind: http
    name: Export control                 # as people and the record call it
    url: https://checks.acme.example/export
    secret: { file: /run/secrets/export-control }
    seconds: 2                           # from 0.1 to 30; without it: 3
  prices:
    kind: opa
    name: Who may see prices
    url: https://opa.acme.example
    path: nexgile/agents/decision        # the rule that is asked
    token: { file: /run/secrets/opa-token }

areas:
  sales:
    checks:
      export-control: { places: [to_system], away: stop }
      prices: { away: stop }
```

| Field of a server | Needed | What it is |
| --- | --- | --- |
| `kind` | yes | `http` or `opa` |
| `name` | no | What people read: one line of at most 80 characters, without quotes, square brackets and `<` `>`. Without it, the id. No two servers have the same |
| `url` | yes | Where it is. It has to begin with `https://`, unless `requireTls: false` stands beside it |
| `headers` | no | Sent with each request, such as `{ X-Tenant: acme }` |
| `ca` | no | The certificate of your own authority: `{ file: … }` |
| `certificate`, `key` | no | The certificate with which the Runtime shows who it is |
| `seconds` | no | So long it waits for an answer, with everything |
| `secret` | `http` | At least 24 bytes, as text or as `whsec_` with base64. Each request is [signed](#the-signature) with it |
| `path` | `opa` | The path of the rule |
| `token` | `opa`, no | For an OPA that runs with `--authentication=token` |

| Field of an area | Without it | What it is |
| --- | --- | --- |
| `places` | `[to_system]` | Where the server is asked, only for `http`: `input`, `from_outside`, `to_model`, `to_system`. [content-checks.md](content-checks.md#the-four-places) says what each one is |
| `away` | `stop` | [What follows](#while-the-server-is-away) while the server does not answer: `stop`, `ask` or `go_on` |

An administrator of the area can do the same on the page Content rules of the Console, where [settings change there](area-settings.md): with any server of the file, and only more strictly than the file says. The address and the secret of a server stand in the file alone.

`to_model` is asked before **every** call of a model, and an agent makes several for one answer. So choose it only for a server that answers in some milliseconds.

## A server over HTTP

The Runtime sends a `POST` with JSON to `url`:

```json
{
  "version": 1,
  "check": "export-control",
  "area": "sales",
  "place": "to_system",
  "case": "order-4711",
  "run": "018f6f0e-6f3a-7c1e-9f0a-3b1c5d7e9f10",
  "workflow": "deliver-order",
  "agent": "order-agent",
  "tool": { "kind": "action", "id": "send-parcel" },
  "value": {
    "country": "Atlantis",
    "customer": "[name 1 kfzqt]",
    "items": [{ "sku": "A-1", "count": 2 }]
  }
}
```

| Field | What it is |
| --- | --- |
| `version` | `1`. Another number would mean another request |
| `check` | The id of the server in the settings, for one address that does several checks |
| `area`, `case` | Whose text it is |
| `place` | `input`: what a person or a program sends in. `from_outside`: what a document or a business system says. `to_model`: what a model is about to read. `to_system`: what leaves, such as the input of an action or the answer of an agent |
| `run`, `workflow`, `agent` | Who works on it, or `null` where nobody does yet |
| `tool` | What is read or changed: `{ "kind": "read" }` or `{ "kind": "action" }` with its id. `null` for a text |
| `value` | What is looked at: a text, or any JSON |

- **New fields may come.** Pass over what you do not know.
- Where the area hides something, a sign stands in its place: `[card 1 kfzqt]`. The same value has the same sign in one case, and your server never gets the value itself. To look at names, let them through at this place in the content rules.
- The same request can come again: when the line broke, when a program was killed, and after a person has agreed. Answer it the same way, and let nothing happen because of a question.
- A value has at most 4 MB. More is not sent, and counts as [no answer](#while-the-server-is-away).

### The signature

Every request has three headers, as [Standard Webhooks](https://www.standardwebhooks.com) has them. Libraries for it exist in many languages.

| Header | What it is |
| --- | --- |
| `webhook-id` | A number of this request. The second try after a broken line has the same |
| `webhook-timestamp` | The seconds since 1970 |
| `webhook-signature` | `v1,` and the base64 of an HMAC with SHA-256, over the id, a dot, the timestamp, a dot, and the bytes of the body as they came |

The key is your `secret`: its bytes as text, or, behind `whsec_`, what its base64 says. Answer **401** when the signature is wrong or missing, and when the timestamp is more than five minutes away from your clock. Without this, whoever finds the address can ask your server, and learn your rules.

### The answer

Status 200 and JSON:

```json
{
  "decision": "stop",
  "reason": "We send nothing to Atlantis: it is on the export control list."
}
```

| `decision` | What follows |
| --- | --- |
| `go_on` | It goes on |
| `note` | It goes on, and the record keeps the reason |
| `ask` | A person decides. An action waits for an [approval](approvals.md), also one that needs none otherwise. The input of a run waits before its first step. What came from outside goes on, and the next action of the run waits. What an agent answers, it writes again, or a person decides |
| `stop` | It does not go on, whatever a person says. The action is refused, the input is not taken, or the step ends |

`reason` is for people: they read it in the approval and in the record, as plain text in one line, at most 300 characters. Whoever wrote a text that it stops reads it too, in the chat and in an answer. Somebody [outside the company](outside-answers.md) never does. A model never reads it, only that the check said no. So nobody can give an agent an order through your server.

To hide parts, add `hide` to `go_on`, `note` or `ask`:

```json
{
  "decision": "go_on",
  "hide": [
    { "at": "/items/0/sku" },
    { "at": "/note", "start": 11, "end": 19 },
    { "words": "Blue Heron" }
  ]
}
```

| Part | What it hides |
| --- | --- |
| `{ "at": "/items/0/sku" }` | The whole text or number at this place. `at` is a [JSON pointer](https://www.rfc-editor.org/rfc/rfc6901) into `value`, and `""` is `value` itself when that is a text |
| `{ "at": …, "start": 11, "end": 19 }` | A part of it, in characters of Unicode: from the one with the number 11, counted from 0, up to the one before 19. An emoji of one code point is one character |
| `{ "words": "Blue Heron" }` | These words wherever they stand in the value, also in the name of a field. With `at`, only there |

Each hidden part gets a sign, as with [the content rules](content-checks.md). Parts may lie over each other. A sign that stands there already stays. The input of an action goes to the business system with the true values, and with signs to the record. A number that is hidden becomes a text for whoever reads it next, so hide numbers only from a model: a step that calculates with one gets a sign.

A part that stands nowhere makes the whole answer a wrong one. Nobody would know what your server wanted to hide.

### A whole server

This one is complete, in Python without a library. It stops what goes to Atlantis.

```python
import base64, hashlib, hmac, json, os, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SECRET = os.environ["CHECK_SECRET"].encode()


class Check(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_POST(self):
        body = self.rfile.read(int(self.headers["content-length"]))
        sent = [self.headers.get(f"webhook-{name}", "") for name in ("id", "timestamp", "signature")]
        right = hmac.new(SECRET, f"{sent[0]}.{sent[1]}.".encode() + body, hashlib.sha256).digest()
        signed = any(hmac.compare_digest(one, "v1," + base64.b64encode(right).decode()) for one in sent[2].split(" "))
        if not signed or abs(time.time() - int(sent[1])) > 300:
            return self.answer(401, {"error": "wrong signature"})
        asked = json.loads(body)
        if asked["place"] == "to_system" and asked["tool"] and asked["value"].get("country") == "Atlantis":
            return self.answer(200, {"decision": "stop", "reason": "We send nothing to Atlantis."})
        self.answer(200, {"decision": "go_on"})

    def answer(self, status, content):
        text = json.dumps(content).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(text)))
        self.end_headers()
        self.wfile.write(text)


ThreadingHTTPServer(("127.0.0.1", int(os.environ["PORT"])), Check).serve_forever()
```

[`export-control.ts`](../../packages/adk/examples/company-checks/export-control.ts) is one in TypeScript that also asks a person and hides customer numbers from a model.

## An Open Policy Agent

Before something is read or changed, the policies of the package decide first. What they allow, the Runtime asks your [OPA](https://www.openpolicyagent.org), and **both have to say yes**. Where an agent works for a person, both are asked about: the agent, and then the person.

It asks [the Data API](https://www.openpolicyagent.org/docs/rest-api#data-api), `POST <url>/v1/data/<path>?provenance=true`, and your rule finds under `input` the same four parts as a [Cedar policy](policies.md) of a package:

```json
{
  "input": {
    "principal": { "type": "Agent", "id": "order-agent", "roles": [] },
    "action": { "type": "Action", "id": "get-prices" },
    "resource": { "type": "order", "id": "order" },
    "context": {
      "input": { "orderId": "o-1" },
      "area": "sales",
      "mode": "for_person",
      "time": "2027-01-04T09:00:00.000Z",
      "person": { "type": "Person", "id": "mia", "roles": ["sales"] }
    }
  }
}
```

- `principal` is an `Agent`, a `Workflow` or a `Person`. Only a person has roles.
- `action.id` is the id of the read or of the action.
- `resource` is the business object of the tool, or `{ "type": "Area" }` when it has none.
- `context.input` has the **true values**, also where the area hides them from a model, as a policy of the package has them. Your OPA stands in your network, as the business system does. `context.person` is there when somebody is named for whom it happens.

The rule answers `true`, `false`, or an object:

```json
{ "allow": false, "rule": "prices-for-sales", "version": "2026-12-28", "reason": "Only people of sales may see prices." }
```

| Field | What it is |
| --- | --- |
| `allow` | `true` or `false`. Missing: no |
| `rule` | Its name in the record. Without it, the path |
| `version` | Of your policies. Without it, the revision of the bundle that OPA has loaded |
| `reason` | For people, as above |

**No answer to the question is a no.** When no rule holds, or the path has a mistake, OPA answers without a `result`, and the Runtime refuses the action.

The record names each decision, a yes as well as a no: `opa/Who may see prices: prices-for-sales (version 2026-12-28, decision 4ca636c1-…)`. The last number is the `decision_id` in the log of your OPA, where [decision logs](https://www.openpolicyagent.org/docs/management-decision-logs) are on.

OPA cannot ask a person, and its yes does not end an approval. Money and rights stay in the package, where they were tested and signed with it: its [limits](gateway.md) count what was booked before, which a policy in Rego cannot see.

An example with a bundle is in [`packages/adk/examples/company-checks/policies`](../../packages/adk/examples/company-checks/policies/agents.rego):

```sh
docker run --rm -p 8181:8181 -v "$PWD/packages/adk/examples/company-checks/policies:/policies:ro" \
  openpolicyagent/opa:1.23.3 run --server --addr 0.0.0.0:8181 --bundle /policies
```

## While the server is away

Your server is away when it cannot be reached, when its answer comes later than `seconds`, when the status is not 200, and when the answer is not as it is described here: a page in HTML, half an answer, another decision, a part that stands nowhere, more than 1 MB. No redirect is followed. After a broken line and after 502, 503 and 504 the Runtime asks once more, within the same time.

| `away` | What follows |
| --- | --- |
| `stop` | Nothing goes on that your server has to look at, and nothing is lost. A run waits and asks again by itself, after half a second at first and then after longer pauses, up to 30 seconds. An agent hears about its action that it can try again later. Who sends something in gets the status 503 with `check_away`, and sends it again |
| `ask` | A person decides, and reads that the check did not answer. Nobody is asked for a read, nor about the answer of an agent, so those wait as with `stop` |
| `go_on` | It goes on without the check, and the record says so |

A value of more than 4 MB never passes, so nothing waits for it: `stop` refuses it, and with `ask` a person decides.

The operators of the area hear of it at once, on the page **Problems**, and once more every ten minutes while it lasts. The log has `company_check_away` with the reason, and never a word of the text or of the answer.

## Try your server first

```sh
nexgile-agents check-server https://checks.acme.example/export --secret-file export-control.secret
nexgile-agents check-server https://opa.acme.example --opa nexgile/agents/decision --token-file opa.token
```

It asks 14 questions as the Runtime does, and also what your server has to refuse: no signature, one with another secret, a changed body, a request from ten minutes ago. Each line says `right` or `WRONG` with the reason. All names in the questions are made up. With `--value order.json` it asks about your own value, too. [command-line.md](command-line.md#commands) has every option.

## What it does not do

- It is no place for something that has to happen. Your server answers a question, and may be asked it twice.
- It sees one value at a time, and not what other cases do. Limits over a day or for a customer belong into the [package](package-format.md).
- What a model writes is shown while it comes, unless a server is asked at `to_system`: then a person sees an answer when it is whole and was looked at.
- It gets texts and never a picture. Of a scan that a [model may see](files.md#a-model-that-can-see), a server at `to_model` gets the words that a program has read, and what it hides is black in the picture. A page that nobody could read stays away from the model then, unless `toModels` is `all`. A server that is asked at `from_outside` and not at `to_model` keeps all pictures from the models, because what it hides in the text would still stand in them.
- The Runtime cannot know whether your list is right. The [record](record.md) keeps what your server said, with its reason.
