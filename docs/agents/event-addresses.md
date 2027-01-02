# Addresses for the events of any system

An event of another system starts a workflow at [an address of its own](starts.md#an-event-of-another-system). Without this part, the sender has to sign as Standard Webhooks has it, the secret stands in the settings file, and nobody but the operators' list of problems says what came. With this part, an administrator says on a page how the other system signs, makes and renews the secret, and chooses which value of the message becomes which value of the run. Everybody who looks after the area sees what arrived and what was answered.

This part is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings file names it for an area:

```yaml
areas:
  finance:
    features: [event_addresses, settings]   # "settings": administrators change addresses in the Console
```

The package keeps its say about everything else. Which workflow runs, its steps, its rights, limits, approvals and content checks are those of the release, and the record is the same as for every other run. A secret proves who sends. It gives no right to anything else.

## The page

**Starts**, and there **By other systems**, lists each address: its workflow, how the other system signs, what came last and its state. Press the title of one, and what it says and what arrived open below the list. There are the addresses of the packages, one for each start of the kind `event`, and those that the area has made for a workflow of a package.

| Who | Can |
| --- | --- |
| Administrator | Everything here, but not with an access key: a secret is only for a person who is signed in |
| Operator | See all with the values of the messages, take an event again, send an example |
| Approver, builder | See all, but of a message only the names of its fields and of which kind they are |
| Auditor | See all with the values of the messages |

What the [rules of the area](content-checks.md) hide is hidden for everybody, also for the administrator.

## Connect a system

1. Open the address of the package, or press **New address** and choose a workflow. An address of the area needs a title.
2. Choose **How it signs** and press **Keep**.
3. Make the secret, or enter the one of the other system, whichever the table below says. **Copy the secret** now: it is shown this one time.
4. Copy the address into the other system.
5. Send a test from there. It stands under **What arrived** a few seconds later, whether it was right or not.
6. Choose from it what the run gets, and keep that.

| System | What shows who sends | The secret | Its documentation |
| --- | --- | --- | --- |
| GitHub | `X-Hub-Signature-256`. The older header with SHA-1 is not taken | Made here | [Validating webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) |
| GitLab | A signing token (`whsec_…`, signed as Standard Webhooks), or the older secret token in `X-Gitlab-Token` | Made here. A signing token is made by GitLab, so enter that one | [Webhooks](https://docs.gitlab.com/user/project/integrations/webhooks/) |
| Jira Cloud | `X-Hub-Signature` with SHA-256 | Made here | [Webhooks](https://developer.atlassian.com/cloud/jira/platform/webhooks/) |
| Microsoft Graph | `clientState` in each entry. The question for the address (`validationToken`) is answered | Made here. It is the `clientState` of the subscription | [Receive change notifications through webhooks](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks) |
| Salesforce, outbound messages | The id of the organisation, and either a key in the address or the certificate of Salesforce | Made here. It is a part of the address | [Outbound messages](https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_om_outboundmessaging.htm) |
| Shopify | `X-Shopify-Hmac-Sha256`, or the same without the `X` | Of Shopify: that of the app, or the one below the list of webhooks | [Webhooks](https://shopify.dev/docs/apps/build/webhooks) |
| Slack | `X-Slack-Signature`, not older than five minutes. The question for the address (`url_verification`) is answered | Of Slack: the signing secret of the app | [Verifying requests from Slack](https://docs.slack.dev/authentication/verifying-requests-from-slack/) |
| Stripe | `Stripe-Signature`, not older than five minutes | Of Stripe: the signing secret of the endpoint | [Receive Stripe events in your webhook endpoint](https://docs.stripe.com/webhooks) |
| Standard Webhooks | `webhook-id`, `webhook-timestamp` and `webhook-signature`, not older than five minutes | Made here | [standardwebhooks.com](https://www.standardwebhooks.com) |
| Any other system | One of the four below | Made here | |

For a system that is not in the list:

- **Signature in a header (HMAC).** Say the header, the hash (SHA-256, SHA-512, or SHA-1 for older systems), whether it is written in hex or base64, and what stands in front of it. What is signed is the body, or a text such as `{headers.x-time}.{body}`. When a time is signed too, name where it stands, and an event that is older than five minutes is refused. A time that is not signed is not taken, because anybody could write another one.
- **Key in a header**, as it is, with something such as `Bearer ` in front of it.
- **Name and password** (Basic).
- **Client certificate.** See [below](#a-client-certificate).

A signature is better than a key: whoever sees a signed event cannot make another one.

**A start with `proof: access_key`** in its package goes on as before, with an access key of the area. You can choose what the run gets, and nothing else, as long as nobody chooses another way of signing.

## The secret

- **Once.** A secret that was made here is shown when it is made and never again, to nobody. It is encrypted in the database. Nobody can read one that was entered.
- **Renew** makes a new one or takes the new one of the other system. The one of before holds for 24 more hours, so that no event gets lost while the other system changes. Until then the page says whether events still come with it.
- **End it now**, or the box **The old one ends at once**, is for a secret that somebody else may have.
- **A name and a password, a key in a header or in the address** has at least 24 signs. Shorter ones can be guessed.
- **A secret in the settings file** ([`events`](starts.md#with-a-signature)) holds as well, also beside those of the page. Only the file ends it: take it out there when the new one is in use. The page says whether there is one.
- **Without a secret**, every event is refused, and the page says so.
- **When a new release asks for a value** that nobody takes out of the message, every event is refused too. The list says **Refuses everything** and which value it is as soon as the release is active, and not only when an event comes. Say where it stands in the message. **Take again** brings the events that were refused in the meantime.

Whoever makes, renews or ends a secret stands in the record of the area, and the secret never does.

## What the run gets

Without a word about it, the message is the input of the run. With **What the run gets**, each value of the run names its place in the message, a fixed value, or nothing. Choose the place from an event that has arrived, or paste a message. Below the table stands what the run would get of it, and what does not fit. This changes nothing and starts nothing.

| Place | Means |
| --- | --- |
| `body.customer.id`, `body.lines[0].sku` | A value of the message. A number is the place in a list, from 0 |
| `body["order no"]` | A name with other signs than letters without accents, digits, `$`, `_` and `-` |
| `body` | All of it |
| `headers.x-shop` | A header. Those that can hold a key are not there |
| `event`, `id`, `at` | The name, the id and the time of the event, in whichever place the system writes them |

- **Which account.** Where the area has [several connections under one name](connection-choices.md) for this workflow, the address says which one its runs work with: always the same one, or by a word in the message. `body.branch` with `berlin` for `south` and `oslo` for `north` is such a list. An event with another word is refused, and the other system hears the place and never the choices. One without a word gets the usual one, or is refused where there is none.
- **Forms and XML** are read too. A field of a form is `body.name`, and a list when it is there twice. In XML, the names go without their prefix, an attribute begins with `_`, and everything is a text. A date and a number are turned into what the workflow wants when nothing is lost by it.
- **A long number keeps all of its digits.** A system can write `"id": 1234567890123456789` into its JSON. The field of the workflow for it is a text (`type: string`) and gets `"1234567890123456789"`. A whole number (`type: integer`) has at most 15 digits, and a longer one is refused with its place.
- **When a value is missing**, the event is refused and the page says which place is empty. Name a value for **Something else when nothing stands there** if the run can do without.
- **Take only the event** names the events that begin a run: `order.returned`, or `order.*` for all that begin so. The others are answered, stand in the list as not wanted, and begin nothing. GitHub and GitLab say what happened in two parts, and both `issues` and `issues.opened` work.
- **The case** is decided by the `case_key` of the workflow, as for every start. For an address of the area you can say that each event is a case of its own.

## What the other system hears

The answer comes when the event is written down, before the first step of the run. A sender that gets no answer, or 429 or 503, sends the event again later. The other refusals would be the same the next time.

| Status | When |
| --- | --- |
| 200 or 202 | Taken: a run has begun, or there is one for this event or its case already, or the event is not wanted, or it was a question for the address. Which of the two it is depends on what the system takes for a success. Salesforce gets its `Ack`, Microsoft Graph and Slack their own question back |
| 401 | It is not shown who sends. One answer for every reason, and for an address that does not exist, so that a stranger learns nothing. The page has the reason |
| 404, 409 | No active release has the workflow |
| 400 | The message is empty, or no right JSON or XML |
| 413, 415 | Larger than this address takes, or a kind of message that is not read |
| 422 | A value is missing or does not fit, or the area does not let the content in |
| 429 | More than this address takes in a minute, with `Retry-After`, or the [budget of the area](budgets.md) is used up |
| 503 | The database does not answer, or too many runs begin at this moment. Nothing is lost when the sender comes again |

**The same event twice** makes one run, for 30 days by its id, also when it comes ten times at once, and also when something else stands in it the second time. A system that gives its events no id has the digest of the name and the message in its place, so the same message means the same event. The ids in the headers of GitHub, Shopify and Jira are not signed by them. Whoever has caught an event could send it again under another id. The `case_key` of the workflow is what holds that back, so name something there that stands in the message.

**Another event about the same case** gives the run that is there. When it says something else, such as another amount, it stands with that run until a person has read it ([a second letter about the same case](came-again.md)), and the line under **What arrived** says so.

**A letter that [says nothing but "Thank you!"](only-thanks.md)** begins no run when the start has `thanks: nothing`. It stands in the list with "only says thanks", and the system that sent it hears that all is well.

**Several events in one message**, as Microsoft Graph and Salesforce send them, are up to 1,000. Each is a line and a run of its own. When one of them has to wait, the answer is 503 for all, and those that have begun do not begin twice.

**Limits.** An address takes a message of up to 1 MB (7.7 MB in an area that takes [files](files.md#an-event-with-a-file)) and 6,000 messages in a minute. An administrator can set the size to 5 MB at most, and the number to 60,000. After 20 messages in a minute that did not show who sends, the others of this minute get 429, on each server, and do not stand in the list. The right ones go on. A message of more than 7.7 MB is refused before anybody asks who sent it, so it does not stand there either.

## What arrived

Each event is a line: when it came, its name, what was answered, and the run or the reason why there is none. Of what came too often, and of more than 30 messages in an hour that did not show who sent them, there is one line for each minute with their number. The lines go back 30 days. Filter by what became of them, or search by the name or the id of the event.

**Look** opens the message as it came. What has no place that the address asks for is marked beside it. A message is kept for 14 days, or fewer when the address says so, and 0 keeps none. It is encrypted, and goes with the personal data of the case of its run when that is deleted. A message that began no run belongs to no case, so it goes at the end of its days. When [a person asks for the deletion of their data](requests-of-people.md), the program finds them in every message that is still there, and deletes it.

Keys never stand there: no header that signs in, no cookie, not the `clientState` of Microsoft Graph, not the session of Salesforce, and of a message with a wrong key in a header only that it came.

- **Take again** reads a refused message once more, with the settings of now: the mapping was wrong, the workflow did not want the value, or the secret was missing. It has to be proven as before, only the five minutes do not count. A run that began already does not begin twice.
- **Send an example** sends a message as the other system would, signed with the secret of now, and it goes the way of every other event. When the address takes it, a real run begins and does its work.

Who has done one of the two stands beside the line and in the record of the area.

## A client certificate

The proxy in front of the Runtime ends the encrypted connection, so it asks the other system for its certificate, and hands it on in a header. The settings file names this header:

```yaml
clientCertificateHeader: client-cert
```

The header holds the certificate as [RFC 9440](https://www.rfc-editor.org/rfc/rfc9440) has it (`:MIIB…:`), or as PEM in the form of a web address, as nginx writes `$ssl_client_escaped_cert`:

```nginx
ssl_verify_client optional_no_ca;
location /api/v1/events/ {
  proxy_set_header Client-Cert $ssl_client_escaped_cert;
  proxy_pass http://runtime:4100;
}
location / {
  proxy_set_header Client-Cert "";
  proxy_pass http://runtime:4100;
}
```

> **The proxy has to set this header itself for every request, or take it away.** The Runtime believes it. Who can write it from outside needs no certificate.

At the address, an administrator gives the certificate of the sender itself, or that of whoever has issued it together with the names of which one has to stand in it. The Runtime checks the issuer, the names and the dates. It does not ask whether a certificate was called back.

## For whoever runs the Runtime

An address is a [setting of the area](area-settings.md), `eventAddresses.<name>`. The name is `<package>_<workflow>_<start>`, and for one that the area has made, `<package>_<workflow>__` with eight letters and digits. The settings file can hold it too, but never the secret:

```yaml
areas:
  finance:
    features: [event_addresses, settings]
    eventAddresses:
      refunds_refund_order-returned:            # a start of the package
        sign: { form: shopify }
        take: [refunds/create]
        input:
          order: { from: body.order_id }
          reason: { from: body.note, or: none }
          channel: { value: web }
      refunds_refund__k3f9a2xy:                 # one of the area: title has to be there
        title: Returns of the warehouse
        sign: { form: hmac, header: x-signature, before: "sha256=", signs: "{headers.x-time}.{body}", time: headers.x-time }
        event: headers.x-event                  # for a system that is not known: where its name and its id stand
        id: body.id
        most: { kilobytes: 200, perMinute: 600 }
        keepDays: 3
        case: each_event                        # "workflow" without it
    locked: [eventAddresses.refunds_refund_order-returned]   # no page changes this one
    twoPeople: [eventAddresses]                 # each change needs a second administrator
```

`form` is `standard`, `github`, `gitlab`, `stripe`, `shopify`, `slack`, `jira`, `salesforce`, `graph`, `hmac`, `header`, `basic` or `certificate`. An area can have up to 500 of them.

- **Switched off**, the addresses are those of the packages again, with Standard Webhooks or an access key, and with the secret of the settings file. Those that the area has made, and their pages and routes, are not there. What was said is kept, with its secrets, and holds again when the part is switched on.
- **When the workflow is gone**, because a new release does not have it any more, an event gets 404 or 409 and the area hears it under [Problems](console.md) (`event_address.workflow_gone`). It goes on by itself when a release has the workflow again.
- **In the record of the area**: `event_address.secret_made`, `event_address.old_secret_ended`, `event_address.taken_again` and `event_address.example_sent` with who it was, `event_address.message_deleted` with the number of the [request of a person](requests-of-people.md) for which a message was deleted, and `setting.changed`.
- **In the database**: `event_secrets`, `event_messages` and `event_arrivals`. [database.md](database.md) has them.
- **Beside the [refusals](runtime.md#what-an-operator-has-to-repair)** `event.refused` and `start.refused`, nothing new asks for attention.

Measured on 29 December 2026 with one program and PostgreSQL on a machine with 4 processors: 200 events a second for a minute were all taken and began 12,000 runs. Half of the answers were there after 147 ms and 95 of 100 after 356 ms, with the runs working beside them. With 20 events a second it was 8 ms and 15 ms.

| Route | Who | Does |
| --- | --- | --- |
| `POST /api/v1/events/<area>.<package>.<workflow>.<start>` | The other system | Takes an event. For an address of the area, the last part is its name |
| `GET /event-addresses`, `GET /event-addresses/{address}` | Everybody with a role of the area | All of them, or one |
| `GET /event-addresses/{address}/arrivals` and `/arrivals/{arrival}` | Everybody with a role of the area | What arrived, and one of them with its message |
| `POST …/arrivals/{arrival}/again`, `POST …/example` | Operator, administrator | As the buttons. `Idempotency-Key` lets the example be sent twice |
| `POST …/secret`, `POST …/secret/end-old` | Administrator who is signed in | Makes or enters a secret, and ends those of before |
| `GET /event-addresses/choices`, `POST /event-addresses/look` | Administrator | What a form offers, and what would come of a value. Both change nothing |
| `PUT /settings/eventAddresses.<name>` | Administrator | Changes one or makes one, as [every setting](area-settings.md) |

All but the first stand under `/api/v1/areas/<area>`, and [the API](runtime-openapi.json) has every field.

The code is `packages/agent-runtime/src/event-addresses` (`forms.ts` for the ways of signing, `input.ts` for the mapping, `door.ts` for what comes in, `desk.ts` for the page) and `apps/agent-console/src/event-addresses`.
