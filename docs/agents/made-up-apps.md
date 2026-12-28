# Made-up outside services

An agent talks to services of other companies: people write to it in a chat, it sends mail, looks into a calendar, puts a file into a folder, asks an agent of another company. Nobody on the team needs an account at any of them. `bun run agents:dev` ([the local stack](local-stack.md)) starts one program, `infra/dev/fake-apps.ts` on port 4154, that plays them. It holds made-up people only, keeps everything in memory, and sends only to addresses of this machine.

A fake that is too friendly hides mistakes. So these are strict: they refuse what the real service refuses, in its own words, and name the document that says so ([below](#the-services)). Where a document leaves something open, the code says `Not documented` and takes the stricter way.

## Look at it

Open http://127.0.0.1:4154/_dev in a browser. The page lists each service with its made-up sign-ins and addresses, the messages that people and agents wrote, the last calls, and forms: say something as Mia, press a button, order a fault. A program gets the same page as JSON.

## Where a service is

The vendor's host is the first part of the path:

| The real address | Here |
| --- | --- |
| `https://slack.com/api/chat.postMessage` | `http://127.0.0.1:4154/slack.com/api/chat.postMessage` |
| `https://api.telegram.org/bot<token>/sendMessage` | `http://127.0.0.1:4154/api.telegram.org/bot<token>/sendMessage` |

So a program needs one setting to work against the made-up services: the address in front of the vendor's host. Addresses in answers, such as the next page or the place to upload a file to, are made-up ones too and can be called as they stand.

## A person does something

Each service has commands under `/_dev/<service>/`. First tell the service where the app gets its messages, then let a person write:

```sh
curl -X POST http://127.0.0.1:4154/_dev/slack/app -H 'Content-Type: application/json' \
  -d '{"request_url":"http://127.0.0.1:3000/slack/events"}'      # your program has to answer the challenge
curl -X POST http://127.0.0.1:4154/_dev/slack/say -H 'Content-Type: application/json' \
  -d '{"person":"mia","text":"Is invoice 4711 paid?"}'
```

The people are those of the sign-in page (`olivia`, `adam`, `eddie`, `mia`, `victor`, `grace`, `gus`, `gina`), and two more: `nora`, who is in the company and in no area of the Runtime, and `otto`, who is from outside. A command that a person could not do in the real service is refused with a sentence.

`GET /_dev/state` shows what is true in every service now (`?service=slack` for one), and `GET /_dev/log` the last 500 calls of apps and messages to apps. Neither shows a credential.

## Faults on request

```sh
curl -X POST http://127.0.0.1:4154/_dev/faults -H 'Content-Type: application/json' \
  -d '{"fault":"lost_answer","times":1,"service":"slack","path":"/api/chat.postMessage"}'
```

| Fault | Meets | What happens |
| --- | --- | --- |
| `slow` | a call of the app | The work is done when the call arrives. The usual answer comes after `ms` milliseconds (5000 when it is not given) |
| `lost_answer` | a call of the app | The work is done, and the connection is closed without an answer |
| `twice` | a call of the app | The work is done twice, as if the call arrived two times. The answer is the one of the first time |
| `error_500` | a call of the app | The work is not done, and the service says that it failed |
| `limit_429` | a call of the app | The work is not done: 429 with `Retry-After` (`retry_after` seconds, 2 when it is not given) |
| `token_ended` | a call of the app | The token of the call ends now. This call and all later ones with it are refused, until the app gets a new one |
| `small_pages` | a call of the app | A page of a list has at most `size` entries (1 when it is not given), whatever the call asks for |
| `wrong_shape` | a call of the app | The work is done. The answer is 200 with a body of another shape (`as`: `json`, `text` or `broken_json`) |
| `wrong_signature` | a message to the app | It is signed with another key |
| `old_signature` | a message to the app | It is signed as of ten minutes ago, as one that somebody kept and sends again |
| `sent_twice` | a message to the app | The same message arrives two times |

An order holds for the next `times` calls or messages that match its `service`, `method` and `path`: a part of the address of a call, or of the kind of a message, such as `event_callback` (each may be left out). `GET /_dev/faults` shows the orders that wait, and `DELETE /_dev/faults` takes them back.

## Time and limits

- The services send a message again when the app does not answer, after the times that their documents name. `POST /_dev/settle` does now what waits. `POST /_dev/clock` with `{ "forward_ms": 3600000 }` lets an hour pass for the services: tokens and codes end, and what falls into the hour is done.
- They count calls as the vendors do and answer 429 above the limit. `POST /_dev/limits` with `{ "on": false }` turns that off for a test that is about something else.
- `POST /_dev/reset` brings back what they start with.

## A world for each test

Tests that run side by side must not see each other. `POST /_dev/worlds` makes all services once more below an address of its own, `http://127.0.0.1:4154/_worlds/<id>`, with their own messages, faults, log, time and `/_dev`. `DELETE /_dev/worlds/<id>` takes it away. There are at most 1,000.

In a test of this repository:

```ts
import { DEV_SLACK_APP, startFakeApps } from '../../../infra/dev/fake-apps.ts'

const apps = await startFakeApps({ port: 0 })      // a free port; stop it with apps.stop()
const world = apps.openWorld()
await world.do('slack', 'app', { request_url: `${app}/slack/events` })
await world.do('slack', 'say', { person: 'mia', text: 'Is invoice 4711 paid?' })
world.fault({ fault: 'limit_429', service: 'slack' })
world.at('slack.com')                              // where your program calls: http://127.0.0.1:<port>/_worlds/<id>/slack.com
world.state('slack').channels                      // what is true now
await world.settle()                               // what waits is done
world.close()
```

With `NEXGILE_ENV=staging` or `NEXGILE_ENV=production` the program refuses to start.

## The services

Teams, Microsoft 365, Google Workspace and the agent of another company are being written ([#1982](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1982)).

<!-- services: written by `bun infra/dev/fake-apps.ts --write-guide` -->

### A sign-in for apps (OAuth 2.1), of no vendor

`sign_in`, at `/sign-in.fabrikam.test`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A sign-in without PKCE | back with invalid_request | [datatracker.ietf.org](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1) |
| A wrong secret, or an unknown app | 401 invalid_client | [datatracker.ietf.org](https://datatracker.ietf.org/doc/html/rfc6749#section-5.2) |
| A code that is used twice; what was given for it ends | 400 invalid_grant | [datatracker.ietf.org](https://datatracker.ietf.org/doc/html/rfc6749#section-4.1.2) |
| Another redirect_uri than in the first step, or a wrong code_verifier | 400 invalid_grant | [datatracker.ietf.org](https://datatracker.ietf.org/doc/html/rfc7636#section-4.6) |
| A refresh token that was replaced; the whole sign-in ends | 400 invalid_grant | [datatracker.ietf.org](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1) |
| More scopes than the first sign-in gave | 400 invalid_scope | [datatracker.ietf.org](https://datatracker.ietf.org/doc/html/rfc6749#section-6) |
| A token that ran out, or without the right | 401 invalid_token, 403 insufficient_scope, both with WWW-Authenticate | [datatracker.ietf.org](https://datatracker.ietf.org/doc/html/rfc6750#section-3.1) |

It does not play: a password or a second factor; dynamic registration of apps (infra/dev/fake-oauth-mcp.ts has it); device codes; a sign-in of the app with a certificate or a signed statement.

It follows these documents, read on 2026-12-28: [datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1), [datatracker.ietf.org/doc/html/rfc6749](https://datatracker.ietf.org/doc/html/rfc6749), [datatracker.ietf.org/doc/html/rfc6750](https://datatracker.ietf.org/doc/html/rfc6750), [datatracker.ietf.org/doc/html/rfc7009](https://datatracker.ietf.org/doc/html/rfc7009), [datatracker.ietf.org/doc/html/rfc7636](https://datatracker.ietf.org/doc/html/rfc7636), [datatracker.ietf.org/doc/html/rfc8414](https://datatracker.ietf.org/doc/html/rfc8414), [datatracker.ietf.org/doc/html/rfc8707](https://datatracker.ietf.org/doc/html/rfc8707).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/sign_in/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime (3600 at the start) |
| `POST /_dev/sign_in/expire_tokens` | nothing: every access token ends now, refresh tokens stay |

### Slack: an app with a bot in the workspace Fabrikam

`slack`, at `/slack.com`, `/files.slack.com`, `/hooks.slack.com`, `/fabrikam.slack.com`, `/wss-primary.slack.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A scope that the app does not have | missing_scope, with needed and provided | [docs.slack.dev](https://docs.slack.dev/reference/methods/chat.postMessage) |
| A channel that the bot was not invited to, or that is archived | not_in_channel, is_archived | [docs.slack.dev](https://docs.slack.dev/reference/methods/chat.postMessage) |
| A private channel without the bot | channel_not_found, as if it did not exist | [docs.slack.dev](https://docs.slack.dev/reference/methods/conversations.info) |
| An update with more than 4,000 characters, although a new message may have 40,000 | msg_too_long | [docs.slack.dev](https://docs.slack.dev/reference/methods/chat.update) |
| A new message with more than 40,000 characters | taken and cut, with the warning message_truncated | [docs.slack.dev](https://docs.slack.dev/reference/methods/chat.postMessage) |
| More than 50 blocks, a section with more than 3,000 characters, a button with more than 75 | invalid_blocks, with the place | [docs.slack.dev](https://docs.slack.dev/reference/block-kit/blocks/section-block) |
| More than one message a second in a channel, or more calls a minute than the tier of the method | 429 ratelimited with Retry-After | [docs.slack.dev](https://docs.slack.dev/apis/web-api/rate-limits) |
| Arguments in JSON for a method that takes only a form | missing_argument | [docs.slack.dev](https://docs.slack.dev/reference/methods/files.getUploadURLExternal) |
| A token that ran out after 12 hours, or a refresh token that was used | token_expired, invalid_refresh_token | [docs.slack.dev](https://docs.slack.dev/authentication/using-token-rotation) |
| A file without a right to it | 302 to the sign-in page, which answers 200 with HTML | [docs.slack.dev](https://docs.slack.dev/reference/objects/file-object) |
| An address for events that does not give the challenge back | the address is not taken | [docs.slack.dev](https://docs.slack.dev/reference/events/url_verification) |
| A trigger_id after 3 seconds or a second time; a response_url after 30 minutes or a sixth time | expired_trigger_id, exchanged_trigger_id; expired_url, used_url | [docs.slack.dev](https://docs.slack.dev/interactivity/handling-user-interaction) |

It does not play: groups of several people (mpim), Slack Connect and Enterprise Grid; user tokens: only the bot acts; blocks of the types file, video, plan and task_card are taken as they are; the drawing of a message: what a person sees is not checked; more than one app; events that Slack holds back for an hour after three failed attempts (Delayed Events).

It follows these documents, read on 2026-12-28: [docs.slack.dev/apis/events-api](https://docs.slack.dev/apis/events-api/), [docs.slack.dev/authentication/verifying-requests-from-slack](https://docs.slack.dev/authentication/verifying-requests-from-slack), [docs.slack.dev/apis/web-api/rate-limits](https://docs.slack.dev/apis/web-api/rate-limits), [docs.slack.dev/reference/methods/chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage), [docs.slack.dev/reference/methods/chat.update](https://docs.slack.dev/reference/methods/chat.update), [docs.slack.dev/reference/methods/chat.startStream](https://docs.slack.dev/reference/methods/chat.startStream), [docs.slack.dev/reference/methods/conversations.replies](https://docs.slack.dev/reference/methods/conversations.replies), [docs.slack.dev/reference/methods/files.getUploadURLExternal](https://docs.slack.dev/reference/methods/files.getUploadURLExternal), [docs.slack.dev/reference/methods/files.completeUploadExternal](https://docs.slack.dev/reference/methods/files.completeUploadExternal), [docs.slack.dev/reference/methods/views.publish](https://docs.slack.dev/reference/methods/views.publish), [docs.slack.dev/reference/methods/oauth.v2.access](https://docs.slack.dev/reference/methods/oauth.v2.access), [docs.slack.dev/authentication/using-token-rotation](https://docs.slack.dev/authentication/using-token-rotation), [docs.slack.dev/interactivity/handling-user-interaction](https://docs.slack.dev/interactivity/handling-user-interaction), [docs.slack.dev/interactivity/implementing-slash-commands](https://docs.slack.dev/interactivity/implementing-slash-commands), [docs.slack.dev/apis/events-api/using-socket-mode](https://docs.slack.dev/apis/events-api/using-socket-mode), [docs.slack.dev/reference/block-kit/blocks](https://docs.slack.dev/reference/block-kit/blocks).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/slack/app` | `{ request_url?, interactivity_url?, commands_url?, commands?, scopes?, events?, socket_mode? }` is the page of the app in Slack. request_url has to answer the challenge |
| `POST /_dev/slack/say` | `{ person, text, channel?, thread_ts?, files?, mention? }` a person writes to the app: directly, or in a channel with a mention (mention: false leaves it out) |
| `POST /_dev/slack/press` | `{ person, action_id, channel?, ts?, value? }` a person presses a button of a message, or of the Home tab when ts is left out |
| `POST /_dev/slack/command` | `{ person, command, text?, channel? }` a person writes a slash command |
| `POST /_dev/slack/open_home` | `{ person }` a person opens the Home tab of the app |
| `POST /_dev/slack/invite` | `{ person, channel }` a person invites the app into a channel; { remove: true } takes it out |
| `POST /_dev/slack/expire_tokens` | nothing: every token that a sign-in with OAuth gave ends now |
| `POST /_dev/slack/refresh_sockets` | nothing: Slack asks the app to open its sockets anew, as it does every few hours |

### Telegram: one bot, private chats and a group

`telegram`, at `/api.telegram.org`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A wrong token of the bot | 401 Unauthorized | [core.telegram.org](https://core.telegram.org/bots/api#authorizing-your-bot) |
| A text with more than 4,096 characters, a caption with more than 1,024 | 400 | [core.telegram.org](https://core.telegram.org/bots/api#sendmessage) |
| Markup with a character that is not escaped, or a tag without its end | 400 can't parse entities | [core.telegram.org](https://core.telegram.org/bots/api#formatting-options) |
| A message to a person who never wrote to the bot, or who blocked it | 403 | [core.telegram.org](https://core.telegram.org/bots/faq#how-can-i-message-all-of-my-bot-39s-subscribers-at-once) |
| A webhook over HTTP to another machine, or a secret with other signs than A-Z a-z 0-9 _ - | 400 | [core.telegram.org](https://core.telegram.org/bots/api#setwebhook) |
| getUpdates while a webhook is set | 409 | [core.telegram.org](https://core.telegram.org/bots/api#getupdates) |
| A file above 20 MB to load, above 50 MB to send, a photo above 10 MB | 400, 413 | [core.telegram.org](https://core.telegram.org/bots/api#getfile) |
| A button with more than 64 bytes of data | 400 | [core.telegram.org](https://core.telegram.org/bots/api#inlinekeyboardbutton) |
| More than one message a second in a chat, 20 a minute in a group | 429 with parameters.retry_after | [core.telegram.org](https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this) |

It does not play: channels, payments, inline mode, games and mini apps; a file that Telegram loads from an address; parse_mode Markdown (the old one) is taken as plain text; rich messages (sendRichMessage); the texts of errors are not documented and are written from what the server is known to say.

It follows these documents, read on 2026-12-28: [core.telegram.org/bots/api](https://core.telegram.org/bots/api), [core.telegram.org/bots/webhooks](https://core.telegram.org/bots/webhooks), [core.telegram.org/bots/faq](https://core.telegram.org/bots/faq).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/telegram/say` | `{ person, text, files?, in_group?, reply_to? }` a person writes to the bot, or in the group |
| `POST /_dev/telegram/start` | `{ person, payload? }` a person opens the bot by a link (https://t.me/<bot>?start=<payload>) and presses Start |
| `POST /_dev/telegram/press` | `{ person, message_id, data }` a person presses a button of a message |
| `POST /_dev/telegram/group` | `{ person, add }` a person adds the bot to the group, or takes it out with add: false |
| `POST /_dev/telegram/block` | `{ person, blocked? }` a person blocks the bot, or takes that back with blocked: false |
| `POST /_dev/telegram/privacy` | `{ on }` the privacy mode of the bot, which its owner sets in Telegram |

<!-- end of services -->

## What this does not prove

A made-up service is as right as the reading of the document behind it. What nobody can know without an account, such as how a card looks in the real chat, or whether an administrator's settings refuse the app, is on the list of checks with real accounts in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).
