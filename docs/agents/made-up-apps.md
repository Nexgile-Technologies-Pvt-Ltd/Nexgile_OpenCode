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

So a program needs one setting to work against the made-up services: the address in front of the vendor's host. For a [ready connection](ready-connections.md) that is the field **Address of a made-up copy** under **More, which few need** in the Console, or `made_up` in the settings: `http://127.0.0.1:4154`, with no host behind it. Addresses in answers, such as the next page or the place to upload a file to, are made-up ones too and can be called as they stand.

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

An order holds for the next `times` calls or messages that match its `service`, `method` and `path`: a part of the address of a call, or of the kind of a message, such as `event_callback` (each may be left out). `pattern` is the whole address with `{…}` for a part that can be anything: `/api.todoist.com/api/v1/tasks/{task}`. `says` is a part of the body: with GraphQL every call goes to one address, and `mutation` stands in a change only. `GET /_dev/faults` shows the orders that wait, and `DELETE /_dev/faults` takes them back.

## Time and limits

- The services send a message again when the app does not answer, after the times that their documents name. `POST /_dev/settle` does now what waits. `POST /_dev/clock` with `{ "forward_ms": 3600000 }` lets an hour pass for the services: tokens and codes end, and what falls into the hour is done.
- They count calls as the vendors do and answer 429 above the limit. `POST /_dev/limits` with `{ "on": false }` turns that off for a test that is about something else.
- `POST /_dev/reset` brings back what they start with.

## A world for each test

Tests that run side by side must not see each other. `POST /_dev/worlds` makes all services once more below an address of its own, `http://127.0.0.1:4154/_worlds/<id>`, with their own messages, faults, log, time and `/_dev`. `DELETE /_dev/worlds/<id>` takes it away. There are at most 1,000.

A world can begin with something else than the services start with. Todoist, the [agent of another company](#a2a-the-agent-of-another-company-and-an-assistant-that-asks-ours) and the systems for customers have a form of their own for it:

```sh
curl -X POST http://127.0.0.1:4154/_dev/worlds -H 'Content-Type: application/json' \
  -d '{"start":{"todoist":{"tasks":[{"id":"t-1","person":"mia","title":"Call the supplier","due":"2027-03-31"}]}}}'
```

Every other service begins with what people did there before. `did` holds its commands in turn, each with the fields that the tables below name:

```sh
curl -X POST http://127.0.0.1:4154/_dev/worlds -H 'Content-Type: application/json' \
  -d '{"start":{"microsoft":{"did":[{"command":"mail","to":"mia","from":"otto","subject":"Our prices","text":"See the file."}]}}}'
```

In a [test of a package](tests.md) the same stands below the name of the connection: `start: { office: { did: [{ command: mail, to: mia, … }] } }`.

For `a2a` it is `{"card": …, "shipments": […], "next": […]}`, each as the command of that name takes it.

The answer has the address of each service in `urls`; for `a2a` that is the one of the freight company, where its card lies. With that, and with `POST <url>/_dev/accounts` for the access of a person, a world is what the [tests of a package](tests.md) need: `test: { worlds: "http://127.0.0.1:4154/_dev/worlds", system: todoist }`.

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

What each service does, what it refuses and with which answer, and what it does not play is written from the program itself. The page
`/_dev` shows the same.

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
| `POST /_dev/sign_in/take_back` | { "person": "mia", "app"?: "<client_id>" }: the person takes the access of the apps away. Access tokens and refresh tokens end at once |

### Slack: an app with a bot in the workspace Fabrikam

`slack`, at `/slack.com`, `/api.slack.com`, `/files.slack.com`, `/hooks.slack.com`, `/fabrikam.slack.com`, `/wss-primary.slack.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A scope that the app does not have | missing_scope, with needed and provided | [docs.slack.dev](https://docs.slack.dev/reference/methods/chat.postMessage) |
| A channel that the bot was not invited to, or that is archived | not_in_channel, is_archived | [docs.slack.dev](https://docs.slack.dev/reference/methods/chat.postMessage) |
| A slash command of somebody from the company that shares a channel | not sent: only the workspace of the app has it | [docs.slack.dev](https://docs.slack.dev/apis/slack-connect) |
| The search with the token of the bot | invalid_action_token | [docs.slack.dev](https://docs.slack.dev/reference/methods/assistant.search.context) |
| A private channel without the bot | channel_not_found, as if it did not exist | [docs.slack.dev](https://docs.slack.dev/reference/methods/conversations.info) |
| An update with more than 4,000 characters, although a new message may have 40,000 | msg_too_long | [docs.slack.dev](https://docs.slack.dev/reference/methods/chat.update) |
| A new message with more than 40,000 characters | taken and cut, with the warning message_truncated | [docs.slack.dev](https://docs.slack.dev/reference/methods/chat.postMessage) |
| More than 50 blocks, a section with more than 3,000 characters, a button with more than 75 | invalid_blocks, with the place | [docs.slack.dev](https://docs.slack.dev/reference/block-kit/blocks/section-block) |
| More than one message a second in a channel, or more calls a minute than the tier of the method | 429 ratelimited with Retry-After | [docs.slack.dev](https://docs.slack.dev/apis/web-api/rate-limits) |
| Arguments in JSON for a method that takes only a form | missing_argument | [docs.slack.dev](https://docs.slack.dev/reference/methods/files.getUploadURLExternal) |
| A token that ran out after 12 hours, or a refresh token that was used | token_expired, invalid_refresh_token | [docs.slack.dev](https://docs.slack.dev/authentication/using-token-rotation) |
| A file without a right to it | 302 to the sign-in page, which answers 200 with HTML | [docs.slack.dev](https://docs.slack.dev/reference/objects/file-object) |
| An address for events that does not give the challenge back | the address is not taken | [docs.slack.dev](https://docs.slack.dev/reference/events/url_verification) |
| A file of an app with a longer name, an unknown right, or an event without its right | no app is made, and the page names the field | [docs.slack.dev](https://docs.slack.dev/reference/app-manifest) |
| An installation that leads back to another address than the ones of the app | bad_redirect_uri | [docs.slack.dev](https://docs.slack.dev/authentication/installing-with-oauth) |
| An incoming webhook that nobody made, or of an archived channel | 404 no_service, 410 channel_is_archived, as plain text | [docs.slack.dev](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks) |
| A trigger_id after 3 seconds or a second time; a response_url after 30 minutes or a sixth time | expired_trigger_id, exchanged_trigger_id; expired_url, used_url | [docs.slack.dev](https://docs.slack.dev/interactivity/handling-user-interaction) |

It does not play: groups of several people (mpim); of Enterprise Grid, an installation in the whole company; of Slack Connect, the invitations; the search by meaning: a message is found by one of its words; blocks of the types file, video, plan and task_card are taken as they are; the drawing of a message: what a person sees is not checked; more than one app; events that Slack holds back for an hour after three failed attempts (Delayed Events).

It follows these documents, read on 2026-12-28: [docs.slack.dev/apis/events-api](https://docs.slack.dev/apis/events-api/), [docs.slack.dev/apis/slack-connect](https://docs.slack.dev/apis/slack-connect), [docs.slack.dev/authentication/verifying-requests-from-slack](https://docs.slack.dev/authentication/verifying-requests-from-slack), [docs.slack.dev/apis/web-api/rate-limits](https://docs.slack.dev/apis/web-api/rate-limits), [docs.slack.dev/reference/methods/chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage), [docs.slack.dev/reference/methods/chat.update](https://docs.slack.dev/reference/methods/chat.update), [docs.slack.dev/reference/methods/chat.startStream](https://docs.slack.dev/reference/methods/chat.startStream), [docs.slack.dev/reference/methods/conversations.replies](https://docs.slack.dev/reference/methods/conversations.replies), [docs.slack.dev/reference/methods/files.getUploadURLExternal](https://docs.slack.dev/reference/methods/files.getUploadURLExternal), [docs.slack.dev/reference/methods/files.completeUploadExternal](https://docs.slack.dev/reference/methods/files.completeUploadExternal), [docs.slack.dev/reference/methods/views.publish](https://docs.slack.dev/reference/methods/views.publish), [docs.slack.dev/reference/methods/oauth.v2.access](https://docs.slack.dev/reference/methods/oauth.v2.access), [docs.slack.dev/reference/methods/oauth.v2.user.access](https://docs.slack.dev/reference/methods/oauth.v2.user.access), [docs.slack.dev/reference/methods/assistant.search.context](https://docs.slack.dev/reference/methods/assistant.search.context), [docs.slack.dev/messaging/message-metadata](https://docs.slack.dev/messaging/message-metadata), [docs.slack.dev/authentication/using-token-rotation](https://docs.slack.dev/authentication/using-token-rotation), [docs.slack.dev/interactivity/handling-user-interaction](https://docs.slack.dev/interactivity/handling-user-interaction), [docs.slack.dev/interactivity/implementing-slash-commands](https://docs.slack.dev/interactivity/implementing-slash-commands), [docs.slack.dev/apis/events-api/using-socket-mode](https://docs.slack.dev/apis/events-api/using-socket-mode), [docs.slack.dev/reference/block-kit/blocks](https://docs.slack.dev/reference/block-kit/blocks).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/slack/app` | `{ request_url?, interactivity_url?, commands_url?, commands?, scopes?, events?, socket_mode? }` is the page of the app in Slack. request_url has to answer the challenge |
| `POST /_dev/slack/say` | `{ person, text, channel?, thread_ts?, files?, mention? }` a person writes to the app: directly, or in a channel with a mention (mention: false leaves it out). otto is from another company, which shares the channel with-northwind |
| `POST /_dev/slack/press` | `{ person, action_id, channel?, ts?, value?, inputs? }` a person presses a button of a message, or of the Home tab when ts is left out. inputs: what stands in the fields, by action_id. before: true presses one that the message had until it was changed, as somebody does whose screen is behind |
| `POST /_dev/slack/command` | `{ person, command, text?, channel? }` a person writes a slash command |
| `POST /_dev/slack/edit` | `{ person, ts, text, channel? }` a person changes a message of their own |
| `POST /_dev/slack/remove` | `{ person, ts, channel? }` a person deletes a message of their own |
| `POST /_dev/slack/react` | `{ person, ts, reaction, channel?, remove? }` a person puts an emoji on a message, such as "bug" |
| `POST /_dev/slack/program` | `{ name, channel, text?, blocks?, attachments?, thread_ts? }` another program writes into a channel, such as one that tells of errors |
| `POST /_dev/slack/language` | `{ person, locale }` the language in which a person uses Slack, such as de-DE |
| `POST /_dev/slack/open_home` | `{ person }` a person opens the Home tab of the app |
| `POST /_dev/slack/invite` | `{ person, channel }` a person invites the app into a channel; { remove: true } takes it out |
| `POST /_dev/slack/person` | `{ key, name, guest?, bot?, elsewhere?, outside? }` somebody more is in the workspace: a guest, a program of somebody else, somebody of another workspace of the same company, or of another company |
| `POST /_dev/slack/channel` | `{ name, private?, shared?, people? }` a new channel, in which everybody of the workspace is, or the people that are named by their keys. The app is not in it until somebody invites it |
| `POST /_dev/slack/join` | `{ person, channel, leave? }` a person goes into a channel, or leaves it |
| `POST /_dev/slack/rename` | `{ channel, name }` a channel gets another name |
| `POST /_dev/slack/archive` | `{ channel, undo? }` a channel is put away, or comes back |
| `POST /_dev/slack/open` | `{ channel, undo? }` a private channel becomes a public one, or private again. No event tells it: the next answer about the channel does |
| `POST /_dev/slack/share` | `{ channel, undo? }` a channel is shared with another company, or no longer |
| `POST /_dev/slack/shortcut` | `{ person, ts, callback_id, channel? }` a person chooses an entry of the app in the menu of a message |
| `POST /_dev/slack/uninstall` | nothing: an administrator of the workspace takes the app out of it |
| `POST /_dev/slack/grid` | `{ on }` the company has two workspaces (Enterprise Grid), or one |
| `POST /_dev/slack/file` | `{ manifest }` the page on which an app is made from a file |
| `POST /_dev/slack/expire_tokens` | nothing: every token that a sign-in with OAuth gave ends now |
| `POST /_dev/slack/outside_email` | `{ email }` the address that the other company enters for Otto Outside, also one of ours: nobody here checks it |
| `POST /_dev/slack/refresh_sockets` | `{ cut?, warn_ms? }` Slack asks the app to open its sockets anew, as it does every few hours, with a warning so many milliseconds before when warn_ms is there; with cut: true the sockets break without a word |

### Telegram: one bot, private chats and a group

`telegram`, at `/api.telegram.org`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A wrong token of the bot | 401 Unauthorized | [core.telegram.org](https://core.telegram.org/bots/api#authorizing-your-bot) |
| A text with more than 4,096 characters, a caption with more than 1,024 | 400 | [core.telegram.org](https://core.telegram.org/bots/api#sendmessage) |
| Markup with a character that is not escaped, or a tag without its end | 400 can't parse entities | [core.telegram.org](https://core.telegram.org/bots/api#formatting-options) |
| A message to a person who never wrote to the bot, who blocked it, or whose account is gone | 403 | [core.telegram.org](https://core.telegram.org/bots/faq#how-can-i-message-all-of-my-bots-subscribers-at-once) |
| A webhook over HTTP to another machine, or a secret with other signs than A-Z a-z 0-9 _ - | 400 | [core.telegram.org](https://core.telegram.org/bots/api#setwebhook) |
| getUpdates while a webhook is set | 409 | [core.telegram.org](https://core.telegram.org/bots/api#getupdates) |
| A file above 20 MB to load, above 50 MB to send, a photo above 10 MB | 400, 413 | [core.telegram.org](https://core.telegram.org/bots/api#getfile) |
| The number that a group had before it became a supergroup | 400 with parameters.migrate_to_chat_id | [core.telegram.org](https://core.telegram.org/bots/api#responseparameters) |
| To pin, to invite and to delete the messages of others without the right of an administrator | 400 not enough rights | [core.telegram.org](https://core.telegram.org/bots/api#chatmemberadministrator) |
| A poll with more than 12 choices, a question above 300 characters, a choice above 100 | 400 | [core.telegram.org](https://core.telegram.org/bots/api#sendpoll) |
| A second getUpdates at the same moment | 409 | [core.telegram.org](https://core.telegram.org/bots/api#getupdates) |
| A button with more than 64 bytes of data | 400 | [core.telegram.org](https://core.telegram.org/bots/api#inlinekeyboardbutton) |
| More than one message a second in a chat, 20 a minute in a group | 429 with parameters.retry_after | [core.telegram.org](https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this) |

It does not play: channels, payments, inline mode, games and mini apps; a file that Telegram loads from an address; parse_mode Markdown (the old one) is taken as plain text; rich messages (sendRichMessage); the texts of errors are not documented and are written from what the server is known to say.

It follows these documents, read on 2026-12-31: [core.telegram.org/bots/api](https://core.telegram.org/bots/api), [core.telegram.org/bots/webhooks](https://core.telegram.org/bots/webhooks), [core.telegram.org/bots/faq](https://core.telegram.org/bots/faq).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/telegram/say` | `{ person, text, files?, voice?, in_group?, reply_to?, other?, entities? }` a person writes to the bot, or in the group. With voice: 4 the file is a voice message of 4 seconds, several files are an album, and other: "sticker" (location, contact, video, animation, pinned) is what is no text and no file |
| `POST /_dev/telegram/edit` | `{ person, message_id, text }` a person changes the words of a message |
| `POST /_dev/telegram/language` | `{ person, code }` the language of the app of a person, such as "de" |
| `POST /_dev/telegram/start` | `{ person, payload? }` a person opens the bot by a link (https://t.me/<bot>?start=<payload>) and presses Start |
| `POST /_dev/telegram/press` | `{ person, message_id, data }` a person presses a button of a message |
| `POST /_dev/telegram/vote` | `{ person, message_id, choices }` a person votes in a poll, with the numbers of the choices from 0. An empty list takes the vote back |
| `POST /_dev/telegram/admin` | `{ may? }` the owner of the group makes the bot an administrator, with these of its rights, or with all of them. An empty list: it is one no more |
| `POST /_dev/telegram/elsewhere` | `{ times? }` another program asks for the updates of this bot at the same moment, so many times |
| `POST /_dev/telegram/group` | `{ person, add }` a person adds the bot to the group, or takes it out with add: false |
| `POST /_dev/telegram/block` | `{ person, blocked? }` a person blocks the bot, or takes that back with blocked: false |
| `POST /_dev/telegram/delete_account` | `{ person }` a person deletes their account in Telegram. The bot is not told |
| `POST /_dev/telegram/privacy` | `{ on }` the privacy mode of the bot, which its owner sets in Telegram |

### Discord: one bot and the channels of a server

`discord`, at `/discord.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A wrong token of the bot | 401 with the code 0 | [docs.discord.com](https://docs.discord.com/developers/reference#authentication) |
| A request without a User-Agent of the form "DiscordBot ($url, $versionNumber)" | 403 with the code 40333 | [docs.discord.com](https://docs.discord.com/developers/reference#user-agent) |
| A channel that the bot does not see, and one in which it may not write | 403 with the codes 50001 and 50013 | [docs.discord.com](https://docs.discord.com/developers/topics/opcodes-and-status-codes) |
| An empty text, and one with more than 2,000 characters | 400 with the codes 50006 and 50035 | [docs.discord.com](https://docs.discord.com/developers/resources/message#create-message) |
| The same nonce once more within minutes, with enforce_nonce | the first message once more, and no second one | [docs.discord.com](https://docs.discord.com/developers/resources/message#create-message) |
| The text of others without the intent | an empty text | [docs.discord.com](https://docs.discord.com/developers/events/gateway#message-content-intent) |
| To change or to delete a message that somebody else has written | 403 with the codes 50005 and 50013 | [docs.discord.com](https://docs.discord.com/developers/resources/message#edit-message) |
| A second thread for one message | 400 with the code 160004 | [docs.discord.com](https://docs.discord.com/developers/resources/channel#start-thread-from-message) |
| A role that stands above the one of the bot, or that belongs to a program | 403 with the code 50013 | [docs.discord.com](https://docs.discord.com/developers/topics/permissions#permission-hierarchy) |
| The list of the members without the intent "Server Members" | 403 with the code 50001 | [docs.discord.com](https://docs.discord.com/developers/resources/guild#list-guild-members) |
| A file above 20 MiB, or above 25 MiB in a server with the boost level 2 | 413 with the code 40005 | [docs.discord.com](https://docs.discord.com/developers/reference#uploading-files) |
| Too many messages in a channel | 429 with retry_after and Retry-After | [docs.discord.com](https://docs.discord.com/developers/topics/rate-limits) |

It does not play: the gateway and everything that Discord sends; the four channels that stand there cannot be changed or deleted; categories, voice channels and forums; embeds and components; the consent of a person (OAuth).

It follows these documents, read on 2026-12-31: [docs.discord.com/developers/reference](https://docs.discord.com/developers/reference), [docs.discord.com/developers/resources/message](https://docs.discord.com/developers/resources/message), [docs.discord.com/developers/resources/channel](https://docs.discord.com/developers/resources/channel), [docs.discord.com/developers/resources/guild](https://docs.discord.com/developers/resources/guild), [docs.discord.com/developers/topics/permissions](https://docs.discord.com/developers/topics/permissions), [docs.discord.com/developers/topics/rate-limits](https://docs.discord.com/developers/topics/rate-limits), [docs.discord.com/developers/topics/opcodes-and-status-codes](https://docs.discord.com/developers/topics/opcodes-and-status-codes), [docs.discord.com/developers/events/gateway#message-content-intent](https://docs.discord.com/developers/events/gateway#message-content-intent).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/discord/say` | `{ person, text, channel?, answers? }` a person writes in a channel or in a thread: general when none is named |
| `POST /_dev/discord/server` | `{ level?, more_roles?, is_out? }` the boost level of the server, so many more roles that Mia has all of them, and whether the bot was thrown out |
| `POST /_dev/discord/bot` | `{ reads_text?, keeps_nonce?, lists_members? }` whether the bot has the intents for the text of others and for the members, and whether an older message shows its nonce |

### Microsoft Teams, for a bot

`teams`, at `/smba.trafficmanager.net`, `/login.botframework.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A message of the bot in a private channel | 403 | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-and-group-conversations) |
| A first message to a person who does not have the app, with their number of the company. With the one that a team gives of its member it goes | 403 ForbiddenOperationException | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages) |
| A call without a token, with one that ran out, or with one for something else | 401 | [learn.microsoft.com](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication#bot-to-connector) |
| A conversation in which the app is not installed | 403 BotNotInConversationRoster | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability#status-codes-from-agent-conversational-apis) |
| A person who blocked the bot, or an administrator who turned it off | 403 ConversationBlockedByUser or BotDisabledByAdmin | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability#status-codes-from-agent-conversational-apis) |
| A message of more than 100 KB in UTF-16 | 413 MessageSizeTooBig | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/format-your-bot-messages) |
| More than 7 messages in a second in one conversation, 60 in 30 seconds, or 1,800 in an hour | 429 Throttled with Retry-After | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/rate-limit#per-agent-per-thread-limit) |
| A change of a message that a person wrote, or that is gone | 403 or 404 ActivityNotFoundInConversation | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability#update-and-delete-messages-sent-from-agent) |
| A stream whose text does not contain the text before, that is closed, or that is older than 10 minutes | 403 ContentStreamNotAllowed | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/streaming-ux#response-codes) |
| A targeted message without a recipient, or to somebody who is not there | 400 Bad Argument | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/targeted-messages#handle-errors) |
| The address of a file with a token that was got with a secret, or without one (as from 1 March 2027 on) | 401 | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4#authenticate-bot-file-requests) |
| A card with a version above 1.5, with an unknown element, or Action.Execute below 1.4 | 400 Bad Argument | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/universal-actions-for-adaptive-cards/work-with-universal-actions-for-adaptive-cards) |

It does not play: the token service of the Bot Framework (token.botframework.com): a bot takes the token of the person from the call signin/tokenExchange; a dialog that a command opens, a search command, tabs and meetings; a check of the file of an app against the whole schema: it reads what decides how the bot is reached. Without a file `bot` says what its manifest would; the approval of an app by an administrator, its rules for who may agree to rights in a team, and an upgrade of an app that is there already: it is taken out and comes in again; a shared channel in the teams of others, tags; threads in chats, which are a preview; whether Teams sends a message again when the bot does not answer in 15 seconds: no document says so, and the fault `sent_twice` plays it.

It follows these documents, read on 2026-12-28: [learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication), [learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference), [learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability), [learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-and-group-conversations](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-and-group-conversations), [learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/targeted-messages](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/targeted-messages), [learn.microsoft.com/en-us/microsoftteams/platform/bots/streaming-ux](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/streaming-ux), [learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4), [learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/rate-limit](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/rate-limit), [learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/authentication/bot-sso-overview](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/authentication/bot-sso-overview), [learn.microsoft.com/en-us/adaptive-cards/authoring-cards/universal-action-model](https://learn.microsoft.com/en-us/adaptive-cards/authoring-cards/universal-action-model), [learn.microsoft.com/en-us/microsoftteams/platform/resources/schema/manifest-schema](https://learn.microsoft.com/en-us/microsoftteams/platform/resources/schema/manifest-schema), [learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/grant-resource-specific-consent](https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/grant-resource-specific-consent), [learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-messages-for-bots-and-agents](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-messages-for-bots-and-agents), [learn.microsoft.com/en-us/microsoftteams/platform/build-apps-for-shared-private-channels](https://learn.microsoft.com/en-us/microsoftteams/platform/build-apps-for-shared-private-channels), [learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/define-action-command](https://learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/define-action-command), [learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/teams/app_file` | `{ base64 }` somebody uploads the file of the app (a ZIP with manifest.json and its pictures) for the company. What it says holds from then on; teams that have the app already agree to new rights when it comes in again |
| `POST /_dev/teams/consent` | `{ in: "Finance/General", rights }` an owner of a team, or somebody of a chat, takes rights away that the app was given there, or gives them back: the names in rights are the ones that it has then |
| `POST /_dev/teams/action` | `{ person, id, command?, at_once? }` a person takes a command of the app out of the menu of a message, by its title or id. client says what Teams shows then |
| `POST /_dev/teams/person` | `{ key, name, kind?: "colleague" \| "guest" \| "other_company" }` one more person. Somebody of another company comes into a shared channel only |
| `POST /_dev/teams/join` | `{ person, in, leave? }` a person comes into a team, a private or shared channel or a group chat, or leaves it |
| `POST /_dev/teams/team` | `{ name, owner, channels? }` a person makes a team, with a channel General and others |
| `POST /_dev/teams/channel` | `{ team, name, kind?: "private" \| "shared", people? }` a channel more. people: who is in a private or a shared one, beside the owners of the team |
| `POST /_dev/teams/rename` | `{ channel or team, name }` a channel ("Finance/Invoices") or a team gets another name |
| `POST /_dev/teams/remove` | `{ channel, undo? }` somebody deletes a channel, or brings it back |
| `POST /_dev/teams/archive` | `{ team, undo? }` an owner puts a team away, or takes it back into use |
| `POST /_dev/teams/bot` | `{ messaging_endpoint?, all_messages?, supports_files?, file_tokens?: "required" \| "not_yet", sign_in_without_password?, targeted_messages?, disabled?, own_apps?, new_keys?: true }` enters where the bot is reached, and what its manifest and the administrator say. own_apps: whether somebody may upload an app of the company. new_keys: Microsoft signs with another key from now on |
| `POST /_dev/teams/say` | `{ person, text, in?: "personal" \| "Refunds" \| "Finance/General", mention?, files?, reply_to?, private?, at?, at_once?, forged? }` a person writes to the bot. mention: false leaves the mention out; private: only the bot sees it; at: when it was written, now without it; at_once: does not wait for the answer; forged: other_bot, other_tenant, wrong_issuer, other_service_url, not_endorsed, ran_out, none, no_bearer |
| `POST /_dev/teams/edit` | `{ person, id, text }` a person changes their message |
| `POST /_dev/teams/delete` | `{ person, id }` a person deletes their message, or an owner of a team one of the bot |
| `POST /_dev/teams/undelete` | `{ person, id }` a person brings a deleted message back |
| `POST /_dev/teams/press` | `{ person, id, button, inputs?, before?, data? }` a person presses a button of a card, by its title, id or verb. before: also one that was there before the bot changed the card, because the person looks at it still; data: of several with one title, the one that sends this |
| `POST /_dev/teams/file` | `{ person, id, accept }` a person says yes or no to a file that the bot offers |
| `POST /_dev/teams/install` | `{ person, in?, remove?, by_itself? }` a person installs the app for themselves, in a group chat or in a team, or takes it out. by_itself: Teams installs it without them (backgroundInstall), as it does for whoever writes to an app that is not there yet |
| `POST /_dev/teams/block` | `{ person, on?: false }` a person blocks the bot |
| `POST /_dev/teams/crowded` | `{ times? }` the next calls that write get 412 PreconditionFailed: others changed the same conversation at the same moment |
| `POST /_dev/teams/react` | `{ person, id, reaction?: "like", remove? }` a person reacts to a message of the bot |
| `POST /_dev/teams/members` | `{ in, people }` so many people are in a group chat or a team, made up beyond the ones of the company: { "in": "Finance/General", "people": 300 } |
| `POST /_dev/teams/guest` | `{ person, in }` a guest of the company comes into a team or a group chat |

### Microsoft 365: sign-in and Microsoft Graph

`microsoft`, at `/login.microsoftonline.com`, `/graph.microsoft.com`, `/outlook.office.com`, `/fabrikam-my.sharepoint.com`, `/fabrikam.sharepoint.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A wrong secret, and one that ran out | 401 invalid_client with 7000215 or 7000222 | [learn.microsoft.com](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes#aadsts-error-codes) |
| A sign-in at /common of an app that belongs to one tenant | 400 with 50194 | [learn.microsoft.com](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes#aadsts-error-codes) |
| A tenant or an app that is not there | 400 with 90002 or 700016 | [learn.microsoft.com](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes#aadsts-error-codes) |
| An app in its own name that asks for single permissions in place of /.default | 400 invalid_scope with 70011 | [learn.microsoft.com](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow#get-a-token) |
| A code that is used twice, is older than a minute, or comes with a wrong code_verifier | 400 invalid_grant with 54005, 70008 or 501481 | [learn.microsoft.com](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes#aadsts-error-codes) |
| A right to which the person did not agree, or that only an administrator can give | 400 with 65001, or back with access_denied and 90094 | [learn.microsoft.com](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes#aadsts-error-codes) |
| A statement that another certificate signed, or that ran out | 401 invalid_client with 700027 or 50013 | [learn.microsoft.com](https://learn.microsoft.com/en-us/entra/identity-platform/certificate-credentials) |
| A refresh token after a new password | 400 invalid_grant with 50173 | [learn.microsoft.com](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens#token-revocation) |
| A call of Graph without a token, with one that ran out, or with one for something else | 401 InvalidAuthenticationToken | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/errors) |
| A call without the right that the page of the address names | 403 in the words of that part of Graph | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/permissions-reference) |
| /me with a token of the app in its own name | 400 BadRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/auth/auth-concepts) |
| More than 20 calls in one | 400 BadRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/json-batching) |
| A search among the people without the header ConsistencyLevel: eventual | 400 Request_UnsupportedQuery | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/aad-advanced-queries) |
| A shared mailbox that is not open to the person, or without a permission with `.Shared` | 403 ErrorAccessDenied | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/outlook-share-messages-folders) |
| The body of a mail for an app with Mail.ReadBasic | the body is left out; 403 ErrorAccessDenied for a search or a file | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/permissions-reference) |
| `$orderby` with a `$filter` that does not begin with the same fields | 400 InefficientFilter | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/user-list-messages#using-filter-and-orderby-in-the-same-query) |
| `$search` without quotation marks, or together with `$filter` or `$orderby` | 400 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/search-query-parameter) |
| A change of the text or the recipients of a mail that is no draft | 400 ErrorInvalidPropertySet | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/message-update) |
| An answer with a comment and a body | 400 ErrorInvalidRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/message-reply) |
| A file of 3 MB or more without an upload session, and a smaller one with a session | 413, and 400 ErrorAttachmentSizeShouldNotBeLessThanMinimumSize | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/outlook-large-attachments#errors) |
| More than 35 MB in one mail, or more than 500 recipients | 413 ErrorMessageSizeExceeded, 400 ErrorExceededMessageLimit | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/attachment-createuploadsession) |
| `contentId` of a file in `$select` without `microsoft.graph.fileAttachment/` before it | 400 RequestBroker--ParseUri | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/fileattachment) |
| A mail to somebody of the company who is not there or whose mailbox is full, or outside to `nobody@…`, `full@…` or `slow@…` | it is sent, and the report that it did not arrive, or that it is late, comes into the mailbox | [learn.microsoft.com](https://learn.microsoft.com/en-us/exchange/mail-flow/non-delivery-reports-and-bounce-messages/non-delivery-reports-and-bounce-messages) |
| Sending for somebody else without the right | 403 ErrorSendAsDenied | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/outlook-send-mail-from-other-user) |
| A mail that was moved, by its old id | 404 ErrorItemNotFound | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/outlook-immutable-id) |
| An own header that does not begin with `x-`, or one that is added later | 400 InvalidInternetMessageHeader | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/message) |
| A folder with a name that is there already, or a folder of Outlook itself that somebody moves | 409 ErrorFolderExists, 403 ErrorMoveDistinguishedFolder | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/errors) |
| A token of `delta` that is too old, or a filter with it that is no time | 410 SyncStateNotFound, 400 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/message-delta) |
| A mailbox that is full | 507 ErrorQuotaExceeded | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/errors) |
| More than 10,000 calls in ten minutes for one mailbox | 429 TooManyRequests with Retry-After | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/throttling-limits#limits-per-mailbox) |
| A subscription whose address does not give the token back, lasts too long, or is there already | 400 ValidationError, 409 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks) |
| A subscription to somebody else's mailbox with the rights of a person | 403 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/outlook-change-notifications-overview#request-permissions) |
| Somebody else's calendar with the rights of a person | 403 ErrorAccessDenied | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/outlook-get-shared-events-calendars) |
| Free times of more than 20 people, or of 62 days or more | 400 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/outlook-get-free-busy-schedule#limits-and-error-conditions) |
| Free times of an address that nobody has | 200, with an error in the entry of that address | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/outlook-get-free-busy-schedule#limits-and-error-conditions) |
| A time zone that is not known | 400 TimeZoneNotSupportedException | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/datetimetimezone) |
| An end before the start; a whole day that does not begin at midnight | 400 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/event#properties) |
| An attendee who cancels the meeting or moves it | 400 ErrorInvalidRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/event-cancel) |
| A date of a series that is moved over the next one | 400 ErrorOccurrenceCrossingBoundary | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/event-update) |
| A list of dates without its time window | 400 ErrorInvalidParameter | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview) |
| A series without the day of its start, or with another one | 400 ErrorPropertyValidationFailure | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/outlook-schedule-recurring-events) |
| A text without the part that says how to join the meeting | the event is written, and is no online meeting any more | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/event-update) |
| A room that is taken | the meeting is made, and the room declines | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/user-post-events) |
| A file of more than 250 MB in one call | 413 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/driveitem-put-content) |
| A site that did not say yes to an app with `Sites.Selected`, in its own name or for a person who is in the site; a search with that right | 403 accessDenied | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/permissions-selected-overview) |
| A file that somebody did not share, whatever right the app has in the name of a person | 403 accessDenied | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/auth/auth-concepts) |
| A name that is there already | 409 nameAlreadyExists, or another name with `rename` | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession) |
| A change with an old ETag | 412 resourceModified | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/driveitem-update) |
| A file that somebody has open and locked | 423 resourceLocked | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/errors) |
| A file that somebody else has checked out, or one with a retention label that keeps it | 423 resourceLocked | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/errors) |
| Checking in a file that nobody has checked out | 400 invalidRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/driveitem-checkin) |
| A file in a library that asks for a check-out, without one | 423 notAllowed, in the words of SharePoint | [support.microsoft.com](https://support.microsoft.com/en-us/office/set-up-a-library-to-require-check-out-of-files-0c73792b-f727-4e19-a1f9-3173899e695b) |
| A copy where something with this name lies | 202, and "failed" with nameAlreadyExists where the progress stands | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/driveitem-copy#example-3-copy-fails-due-to-a-name-conflict-in-the-destination-folder) |
| The content of the version of now, by its number | 400 invalidRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/driveitemversion-get-contents) |
| A drive without room | 507 quotaLimitReached | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/errors) |
| A link for anyone, or somebody from outside, when the administrator does not allow it | 403 accessDenied | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/driveitem-createlink) |
| A token of `delta` that is too old | 410 resyncRequired | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/driveitem-delta) |
| A part of an upload that is no multiple of 320 KiB, out of order, or with an Authorization header | 400, 416, 401 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession) |
| More than 1,250 resource units in a minute for one app | 429 with Retry-After | [learn.microsoft.com](https://learn.microsoft.com/en-us/sharepoint/dev/general-development/how-to-avoid-getting-throttled-or-blocked-in-sharepoint-online#application-throttling) |
| Excel with a token of the app in its own name, or without `Files.ReadWrite`, for reading too | 403 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/table-list-rows) |
| A row with too few or too many values, or a place that is not an address | 400 badRequest, invalidArgument | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/workbook-error-handling) |
| A sheet, table, column or row that is not there | 404 notFound, itemNotFound | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/workbook-error-handling) |
| A session that ended: 5 minutes without a call, 7 when it keeps nothing | 404 notFound, invalidSessionReCreatable | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/excel) |
| A change while another person has locked the workbook | 409 conflict, accessConflict | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/workbook-error-handling) |
| A file that is no workbook | 400 badRequest, unsupportedWorkbook | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/workbook-error-handling) |
| A change in a protected sheet, unless its options allow it, and ending a protection with a password | 403 forbidden, accessDenied | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/worksheetprotection-protect) |
| Cells that would push others off the sheet, or that take only a part of a table or of a merged area along | 400 nonBlankCellOffSheet, 409 insertDeleteConflict | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/workbook-error-handling) |
| A formula that is none, a format that is none, a text of more than 32,767 signs, sorting over merged cells | 400 badRequest, invalidArgument | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/workbook-error-handling) |
| A session that is lost in the middle (command `excel`), also with what it had changed | 404 notFound, invalidSessionReCreatable | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/workbook-error-handling) |
| The last sheet that can be seen is deleted or hidden | 400 badRequest, unsupportedOperation | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/worksheet-delete) |
| A call that takes too long (command `excel`) | 504 gatewayTimeout: "The appropriate response to this error is to repeat the request" | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/table-post-rows) |
| A call of more than 5 MB, a sheet, a table or a chart with a name that is there, rows into a table that has another one below | 413 payloadTooLarge, 409 itemAlreadyExists, 409 insertDeleteConflict | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/workbook-error-handling) |
| More than 1,500 calls of Excel in 10 seconds | 429 TooManyRequests with retry-after | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/throttling-limits#excel-service-limits) |
| A list with a right for files only, or a line written with `Sites.Read.All` | 403 accessDenied | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/listitem-create) |
| A filter or an order by a column without an index, without `Prefer: HonorNonIndexedQueriesWarningMayFailRandomly` | 400 invalidRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/listitem-list) |
| A column that the list does not have (`status` is not `Status`), or a value of another kind | 400 invalidRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/fieldvalueset) |
| Several choices without the type of the list beside them, or a value for a column that calculates | 400 invalidRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/fieldvalueset) |
| A new list or a column with a right to write only: it needs `Sites.Manage.All`, or the role "manage" of a site | 403 accessDenied | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/list-create) |
| A list or a column with a name that is there already | 409 nameAlreadyExists | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/list-create) |
| A column of no kind or of two, or unique without an index | 400 invalidRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/columndefinition) |
| A filter or an order by a column without an index in a list with more than 5,000 lines | 400 notSupported, "exceeds the list view threshold" | [support.microsoft.com](https://support.microsoft.com/en-us/office/manage-large-lists-and-libraries-b8588dae-9387-48c2-9248-c24122f07c59) |
| A token of `delta` that is too old | 410 resyncChangesApplyDifferences | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/listitem-delta) |
| A change or a deletion with an `If-Match` of before | 412 resourceModified | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/listitem-update) |
| A page without `@odata.type`, a name with .aspx or a title, or a web part that Graph cannot write | 400 invalidRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/sitepage-create) |
| A page with a name that is there already | 409 nameAlreadyExists | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/sitepage-create) |
| A page that somebody else has checked out | 423 resourceLocked | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/errors) |
| A page that was never published, for somebody who only reads in the site | 404 itemNotFound | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/publicationfacet) |
| A search in SharePoint with the yes of one site (`Sites.Selected`), or for entries of lists with a right for files only | 403 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/search-query#permissions) |
| A search in the name of an app without its region | 400 BadRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/search-concept-searchall) |
| More than 500 hits in one page | 400 BadRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/searchrequest) |
| SharePoint's own interface with a token of Microsoft Graph, or in the name of an app that has signed in with a secret | 401 | [learn.microsoft.com](https://learn.microsoft.com/en-us/sharepoint/dev/solution-guidance/security-apponly-azuread) |
| Rights without `AllSites.FullControl`, or of somebody who does not look after the site | 403 | [learn.microsoft.com](https://learn.microsoft.com/en-us/sharepoint/understanding-permission-levels) |
| A right on something that has the rights of what is above it | 500, in the words of SharePoint | [learn.microsoft.com](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/set-custom-permissions-on-a-list-by-using-the-rest-interface) |
| A field that is not there in `$select`, or a change without `IF-MATCH` | 400, 412 | [learn.microsoft.com](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/complete-basic-operations-using-sharepoint-rest-endpoints) |
| Something from the bin whose place is taken | 500, in the words of SharePoint | [support.microsoft.com](https://support.microsoft.com/en-us/office/restore-items-in-the-recycle-bin-that-were-deleted-from-sharepoint-or-teams-6df466b6-55f2-4898-8d6e-c0dff851a0be) |
| Planner: a change or a deletion without `If-Match`, or with one that no version ever had | 412 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/planner-overview#412-precondition-failed) |
| Planner: a change of a field that another person changed since. Other fields are no trouble | 409 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/planner-overview#planner-resource-versioning) |
| Planner: a task without a plan or a title, a bucket of another plan, an assignment without its type, a start after the end, the place of a point that is no order hint | 400 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/planner-overview#common-planner-error-conditions) |
| Planner: a plan of a group in which the person is not; a full plan; more than 20 people, 20 points or 10 links on a task | 403, for a limit with its name such as MaximumTasksInProject | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/resources/planner-overview#403-forbidden) |
| To Do: a task written by the app in its own name, or the list of another person | 403 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/todotasklist-post-tasks) |
| A message into a channel or a chat by the app in its own name: only a person may, or a bot through its own service | 403 Forbidden | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/channel-post-messages) |
| A team or a chat in which the person is not | 403 Forbidden | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/chat-post-messages) |
| A message without a text, a mention without its mark in the text or the other way round, an attachment that the text does not name | 400 BadRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/chatmessage-post) |
| More than one message a second into one channel or chat, or by one person | 429 TooManyRequests with retry-after | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/throttling-limits#microsoft-teams-service-limits) |
| A message of more than about 100 KB | 413 | [learn.microsoft.com](https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams) |
| A chat without the one who makes it, or with a title for two | 403, 400 | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/chat-post) |
| A team without a template, with one that Microsoft does not offer, or with more than one owner at the beginning | 400 BadRequest, 404 NotFound | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/team-post) |
| A channel whose name is taken, is longer than 50 characters or holds a sign such as a slash | 400 BadRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/channel-post) |
| A shared channel that names more than one owner, a private one with somebody who is not in the team | 400 BadRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/channel-post) |
| A change of an archived team, and one by somebody who is no owner of it | 403 Forbidden | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/team-archive) |
| More than four new members in a minute for one team or chat | 429 TooManyRequests with retry-after | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/throttling-limits#microsoft-teams-service-limits) |
| Another kind for a channel that is there | 400 BadRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/channel-patch) |
| A meeting that ends before it begins, or with an end and no beginning | 400 BadRequest | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/onlinemeeting-createorget) |
| The notes of a meeting where the administrator has turned them off for programs | 403 Forbidden, GraphAccessToTranscriptsDisabled | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/calltranscript-get) |
| The notes with the names of the speakers where the administrator does not allow the names | 403 Forbidden, SpeakerAttributionNotAllowed | [learn.microsoft.com](https://learn.microsoft.com/en-us/graph/api/calltranscript-get) |

It does not play: a password, a second factor or a rule of conditional access; an app of several tenants, an app without a secret, a credential of another sign-in service (federated); code_challenge_method plain, response_mode form_post; the addresses below /beta; an error for a name in $select that Graph does not know; a mail in MIME format from the app, an item or a link as an attachment, delta queries, rules, focused inbox; findMeetingTimes, a series such as "the first Monday of a month", files at an event, more than one calendar of a person; hashes, versions, copies and check-out of a file, a file as PDF, OneDrive for private persons; in Excel: functions beside about 70 usual ones, pivot tables, borders, conditional formats, filters by colour, charts beside columns, bars, lines, areas, pies and points; the files of a library as lines of a list, columns with people, links or several choices, a new list over Graph; a new plan or a new part of a plan in Planner, files and steps of a task in To Do; a message of Teams that is changed or deleted over Graph, reactions, pictures in a message, private and shared channels; resource data in a notification, and the slow and drop states of an endpoint.

It follows these documents, read on 2026-12-28: [learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow), [learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow), [learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow), [learn.microsoft.com/en-us/entra/identity-platform/certificate-credentials](https://learn.microsoft.com/en-us/entra/identity-platform/certificate-credentials), [learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens), [learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes), [learn.microsoft.com/en-us/graph/errors](https://learn.microsoft.com/en-us/graph/errors), [learn.microsoft.com/en-us/graph/permissions-reference](https://learn.microsoft.com/en-us/graph/permissions-reference), [learn.microsoft.com/en-us/graph/query-parameters](https://learn.microsoft.com/en-us/graph/query-parameters), [learn.microsoft.com/en-us/graph/json-batching](https://learn.microsoft.com/en-us/graph/json-batching), [learn.microsoft.com/en-us/graph/api/resources/message](https://learn.microsoft.com/en-us/graph/api/resources/message), [learn.microsoft.com/en-us/graph/api/message-copy](https://learn.microsoft.com/en-us/graph/api/message-copy), [learn.microsoft.com/en-us/graph/api/message-delta](https://learn.microsoft.com/en-us/graph/api/message-delta), [learn.microsoft.com/en-us/graph/delta-query-messages](https://learn.microsoft.com/en-us/graph/delta-query-messages), [learn.microsoft.com/en-us/graph/api/mailfolder-update](https://learn.microsoft.com/en-us/graph/api/mailfolder-update), [learn.microsoft.com/en-us/graph/api/mailfolder-move](https://learn.microsoft.com/en-us/graph/api/mailfolder-move), [learn.microsoft.com/en-us/graph/search-query-parameter](https://learn.microsoft.com/en-us/graph/search-query-parameter), [learn.microsoft.com/en-us/graph/outlook-large-attachments](https://learn.microsoft.com/en-us/graph/outlook-large-attachments), [learn.microsoft.com/en-us/graph/outlook-immutable-id](https://learn.microsoft.com/en-us/graph/outlook-immutable-id), [learn.microsoft.com/en-us/graph/outlook-send-mail-from-other-user](https://learn.microsoft.com/en-us/graph/outlook-send-mail-from-other-user), [learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions](https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions), [learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks), [learn.microsoft.com/en-us/graph/outlook-change-notifications-overview](https://learn.microsoft.com/en-us/graph/outlook-change-notifications-overview), [learn.microsoft.com/en-us/graph/api/resources/event](https://learn.microsoft.com/en-us/graph/api/resources/event), [learn.microsoft.com/en-us/graph/api/user-post-events](https://learn.microsoft.com/en-us/graph/api/user-post-events), [learn.microsoft.com/en-us/graph/api/calendar-getschedule](https://learn.microsoft.com/en-us/graph/api/calendar-getschedule), [learn.microsoft.com/en-us/graph/outlook-get-free-busy-schedule](https://learn.microsoft.com/en-us/graph/outlook-get-free-busy-schedule), [learn.microsoft.com/en-us/graph/api/user-list-calendarview](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview), [learn.microsoft.com/en-us/graph/api/place-list](https://learn.microsoft.com/en-us/graph/api/place-list), [learn.microsoft.com/en-us/graph/api/resources/driveitem](https://learn.microsoft.com/en-us/graph/api/resources/driveitem), [learn.microsoft.com/en-us/graph/api/driveitem-put-content](https://learn.microsoft.com/en-us/graph/api/driveitem-put-content), [learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession), [learn.microsoft.com/en-us/graph/api/driveitem-invite](https://learn.microsoft.com/en-us/graph/api/driveitem-invite), [learn.microsoft.com/en-us/graph/api/driveitem-createlink](https://learn.microsoft.com/en-us/graph/api/driveitem-createlink), [learn.microsoft.com/en-us/graph/api/driveitem-delta](https://learn.microsoft.com/en-us/graph/api/driveitem-delta), [learn.microsoft.com/en-us/graph/api/driveitem-list-versions](https://learn.microsoft.com/en-us/graph/api/driveitem-list-versions), [learn.microsoft.com/en-us/graph/api/driveitemversion-restore](https://learn.microsoft.com/en-us/graph/api/driveitemversion-restore), [learn.microsoft.com/en-us/graph/api/driveitem-checkout](https://learn.microsoft.com/en-us/graph/api/driveitem-checkout), [learn.microsoft.com/en-us/graph/api/driveitem-checkin](https://learn.microsoft.com/en-us/graph/api/driveitem-checkin), [learn.microsoft.com/en-us/graph/api/driveitem-copy](https://learn.microsoft.com/en-us/graph/api/driveitem-copy), [learn.microsoft.com/en-us/graph/api/driveitem-getretentionlabel](https://learn.microsoft.com/en-us/graph/api/driveitem-getretentionlabel), [learn.microsoft.com/en-us/graph/api/site-list-subsites](https://learn.microsoft.com/en-us/graph/api/site-list-subsites), [learn.microsoft.com/en-us/graph/permissions-selected-overview](https://learn.microsoft.com/en-us/graph/permissions-selected-overview), [learn.microsoft.com/en-us/sharepoint/dev/general-development/how-to-avoid-getting-throttled-or-blocked-in-sharepoint-online](https://learn.microsoft.com/en-us/sharepoint/dev/general-development/how-to-avoid-getting-throttled-or-blocked-in-sharepoint-online), [learn.microsoft.com/en-us/graph/api/resources/excel](https://learn.microsoft.com/en-us/graph/api/resources/excel), [learn.microsoft.com/en-us/graph/workbook-error-codes](https://learn.microsoft.com/en-us/graph/workbook-error-codes), [learn.microsoft.com/en-us/graph/workbook-error-handling](https://learn.microsoft.com/en-us/graph/workbook-error-handling), [learn.microsoft.com/en-us/graph/workbook-best-practice](https://learn.microsoft.com/en-us/graph/workbook-best-practice), [learn.microsoft.com/en-us/graph/api/resources/list](https://learn.microsoft.com/en-us/graph/api/resources/list), [learn.microsoft.com/en-us/graph/api/resources/listitem](https://learn.microsoft.com/en-us/graph/api/resources/listitem), [learn.microsoft.com/en-us/graph/api/list-list](https://learn.microsoft.com/en-us/graph/api/list-list), [learn.microsoft.com/en-us/graph/api/listitem-list](https://learn.microsoft.com/en-us/graph/api/listitem-list), [learn.microsoft.com/en-us/graph/api/listitem-create](https://learn.microsoft.com/en-us/graph/api/listitem-create), [learn.microsoft.com/en-us/graph/api/listitem-update](https://learn.microsoft.com/en-us/graph/api/listitem-update), [learn.microsoft.com/en-us/graph/api/listitem-delete](https://learn.microsoft.com/en-us/graph/api/listitem-delete), [learn.microsoft.com/en-us/graph/api/listitem-delta](https://learn.microsoft.com/en-us/graph/api/listitem-delta), [learn.microsoft.com/en-us/graph/api/list-create](https://learn.microsoft.com/en-us/graph/api/list-create), [learn.microsoft.com/en-us/graph/api/list-post-columns](https://learn.microsoft.com/en-us/graph/api/list-post-columns), [learn.microsoft.com/en-us/graph/api/columndefinition-update](https://learn.microsoft.com/en-us/graph/api/columndefinition-update), [learn.microsoft.com/en-us/graph/api/columndefinition-delete](https://learn.microsoft.com/en-us/graph/api/columndefinition-delete), [learn.microsoft.com/en-us/graph/api/resources/sitepage](https://learn.microsoft.com/en-us/graph/api/resources/sitepage), [learn.microsoft.com/en-us/graph/api/sitepage-create](https://learn.microsoft.com/en-us/graph/api/sitepage-create), [learn.microsoft.com/en-us/graph/api/sitepage-list](https://learn.microsoft.com/en-us/graph/api/sitepage-list), [learn.microsoft.com/en-us/graph/api/sitepage-get](https://learn.microsoft.com/en-us/graph/api/sitepage-get), [learn.microsoft.com/en-us/graph/api/sitepage-update](https://learn.microsoft.com/en-us/graph/api/sitepage-update), [learn.microsoft.com/en-us/graph/api/sitepage-publish](https://learn.microsoft.com/en-us/graph/api/sitepage-publish), [learn.microsoft.com/en-us/graph/api/basesitepage-delete](https://learn.microsoft.com/en-us/graph/api/basesitepage-delete), [learn.microsoft.com/en-us/graph/api/resources/standardwebpart](https://learn.microsoft.com/en-us/graph/api/resources/standardwebpart), [learn.microsoft.com/en-us/graph/api/resources/textwebpart](https://learn.microsoft.com/en-us/graph/api/resources/textwebpart), [learn.microsoft.com/en-us/graph/api/search-query](https://learn.microsoft.com/en-us/graph/api/search-query), [learn.microsoft.com/en-us/graph/search-concept-files](https://learn.microsoft.com/en-us/graph/search-concept-files), [learn.microsoft.com/en-us/graph/api/site-list-contenttypes](https://learn.microsoft.com/en-us/graph/api/site-list-contenttypes), [learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/get-to-know-the-sharepoint-rest-service](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/get-to-know-the-sharepoint-rest-service), [learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/working-with-lists-and-list-items-with-rest](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/working-with-lists-and-list-items-with-rest), [learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/working-with-folders-and-files-with-rest](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/working-with-folders-and-files-with-rest), [learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/set-custom-permissions-on-a-list-by-using-the-rest-interface](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/set-custom-permissions-on-a-list-by-using-the-rest-interface), [learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn531433(v=office.15)](https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn531433(v=office.15)), [learn.microsoft.com/en-us/graph/api/resources/planner-overview](https://learn.microsoft.com/en-us/graph/api/resources/planner-overview), [learn.microsoft.com/en-us/graph/api/planner-post-tasks](https://learn.microsoft.com/en-us/graph/api/planner-post-tasks), [learn.microsoft.com/en-us/graph/api/plannertask-update](https://learn.microsoft.com/en-us/graph/api/plannertask-update), [learn.microsoft.com/en-us/graph/api/plannertaskdetails-update](https://learn.microsoft.com/en-us/graph/api/plannertaskdetails-update), [learn.microsoft.com/en-us/graph/api/resources/todo-overview](https://learn.microsoft.com/en-us/graph/api/resources/todo-overview), [learn.microsoft.com/en-us/graph/api/todotasklist-post-tasks](https://learn.microsoft.com/en-us/graph/api/todotasklist-post-tasks), [learn.microsoft.com/en-us/graph/api/todotask-update](https://learn.microsoft.com/en-us/graph/api/todotask-update), [learn.microsoft.com/en-us/graph/api/todotask-list-linkedresources](https://learn.microsoft.com/en-us/graph/api/todotask-list-linkedresources), [learn.microsoft.com/en-us/graph/api/channel-post-messages](https://learn.microsoft.com/en-us/graph/api/channel-post-messages), [learn.microsoft.com/en-us/graph/api/chat-post-messages](https://learn.microsoft.com/en-us/graph/api/chat-post-messages), [learn.microsoft.com/en-us/graph/api/chatmessage-post-replies](https://learn.microsoft.com/en-us/graph/api/chatmessage-post-replies), [learn.microsoft.com/en-us/graph/api/chat-post](https://learn.microsoft.com/en-us/graph/api/chat-post), [learn.microsoft.com/en-us/graph/api/channel-list-messages](https://learn.microsoft.com/en-us/graph/api/channel-list-messages), [learn.microsoft.com/en-us/graph/api/resources/chatmessage](https://learn.microsoft.com/en-us/graph/api/resources/chatmessage), [learn.microsoft.com/en-us/graph/api/user-list-joinedteams](https://learn.microsoft.com/en-us/graph/api/user-list-joinedteams), [learn.microsoft.com/en-us/graph/api/team-get](https://learn.microsoft.com/en-us/graph/api/team-get), [learn.microsoft.com/en-us/graph/api/team-post](https://learn.microsoft.com/en-us/graph/api/team-post), [learn.microsoft.com/en-us/graph/api/team-update](https://learn.microsoft.com/en-us/graph/api/team-update), [learn.microsoft.com/en-us/graph/api/team-archive](https://learn.microsoft.com/en-us/graph/api/team-archive), [learn.microsoft.com/en-us/graph/api/team-unarchive](https://learn.microsoft.com/en-us/graph/api/team-unarchive), [learn.microsoft.com/en-us/graph/api/channel-post](https://learn.microsoft.com/en-us/graph/api/channel-post), [learn.microsoft.com/en-us/graph/api/channel-patch](https://learn.microsoft.com/en-us/graph/api/channel-patch), [learn.microsoft.com/en-us/graph/api/team-list-incomingchannels](https://learn.microsoft.com/en-us/graph/api/team-list-incomingchannels), [learn.microsoft.com/en-us/graph/api/channel-get-filesfolder](https://learn.microsoft.com/en-us/graph/api/channel-get-filesfolder), [learn.microsoft.com/en-us/graph/api/team-list-members](https://learn.microsoft.com/en-us/graph/api/team-list-members), [learn.microsoft.com/en-us/graph/api/team-post-members](https://learn.microsoft.com/en-us/graph/api/team-post-members), [learn.microsoft.com/en-us/graph/api/team-delete-members](https://learn.microsoft.com/en-us/graph/api/team-delete-members), [learn.microsoft.com/en-us/graph/api/channel-post-members](https://learn.microsoft.com/en-us/graph/api/channel-post-members), [learn.microsoft.com/en-us/graph/api/chat-post-members](https://learn.microsoft.com/en-us/graph/api/chat-post-members), [learn.microsoft.com/en-us/graph/api/chat-delete-members](https://learn.microsoft.com/en-us/graph/api/chat-delete-members), [learn.microsoft.com/en-us/graph/api/teamsasyncoperation-get](https://learn.microsoft.com/en-us/graph/api/teamsasyncoperation-get), [learn.microsoft.com/en-us/graph/api/application-post-onlinemeetings](https://learn.microsoft.com/en-us/graph/api/application-post-onlinemeetings), [learn.microsoft.com/en-us/graph/api/onlinemeeting-createorget](https://learn.microsoft.com/en-us/graph/api/onlinemeeting-createorget), [learn.microsoft.com/en-us/graph/api/onlinemeeting-get](https://learn.microsoft.com/en-us/graph/api/onlinemeeting-get), [learn.microsoft.com/en-us/graph/api/onlinemeeting-delete](https://learn.microsoft.com/en-us/graph/api/onlinemeeting-delete), [learn.microsoft.com/en-us/graph/api/onlinemeeting-list-transcripts](https://learn.microsoft.com/en-us/graph/api/onlinemeeting-list-transcripts), [learn.microsoft.com/en-us/graph/api/calltranscript-get](https://learn.microsoft.com/en-us/graph/api/calltranscript-get).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/microsoft/app` | `{ "app"?: "connections" \| "bot", "application_permissions"?: ["Mail.Read"], "delegated_permissions"?: […], "agreed_for_everybody"?: ["Place.Read.All"], "secret_ended"?: true }` says what an administrator gave the app |
| `POST /_dev/microsoft/certificate` | `{ "app"?: "connections" \| "bot", "pem": "-----BEGIN CERTIFICATE-----…" }` enters a certificate for the app (never its private key) |
| `POST /_dev/microsoft/take_back` | { "person": "mia", "app"?: "connections" \| "bot" }: the person agrees no longer to what the app may do. Access tokens still last to their end |
| `POST /_dev/microsoft/new_password` | { "person": "mia" }: the person has a new password, and every refresh token of before ends |
| `POST /_dev/microsoft/guest` | { "person": "otto", "on"?: false }: the company invites somebody from outside as a guest, or does no longer |
| `POST /_dev/microsoft/lifetime` | `{ "seconds": 5 }` gives the access tokens from now on that lifetime (3599 at the start) |
| `POST /_dev/microsoft/expire_tokens` | nothing: every access token ends now, refresh tokens stay |
| `POST /_dev/microsoft/miss` | `{ "times"?: 1 }` the next notifications of a subscription get lost; an app that gave a lifecycleNotificationUrl hears `missed` |
| `POST /_dev/microsoft/lifecycle` | `{ "event": "reauthorizationRequired" \| "subscriptionRemoved", "id"?: "…" }` of one subscription or of all: it brings nothing until the app says yes again, or it is gone |
| `POST /_dev/microsoft/mail` | `{ to, from, subject, text? or html?, name?, written_to?, cc?, reply_to?, files?: [{ name, text or base64, type?, cid? }], mail_inside?: { from, subject, text, files? }, answers?: "<message id>", headers?: { "x-…": "…" }, proof?: "good" \\| "none" \\| "bad", sealed?: "signed" \\| "encrypted", importance?, received? }` a mail arrives in the mailbox of a person (`mia`), or of `invoices@fabrikam.test` or `service-desk@fabrikam.test`. `from` is a person, or any address |
| `POST /_dev/microsoft/mailbox` | `{ mailbox, full?: true, empty?: true, forget_changes?: true }` a mailbox is full (507 ErrorQuotaExceeded) or has room again, or everything in it is gone; the tokens of `delta` of all mailboxes are too old (410) |
| `POST /_dev/microsoft/mark` | `{ mailbox, id, read?, folder? }` the owner of the mailbox reads a mail in Outlook, or moves it, while the app works on it |
| `POST /_dev/microsoft/meeting` | `{ person, subject, start, end, zone?: "W. Europe Standard Time", attendees?: ["adam", "room-berlin@fabrikam.test"], show_as?, private?, weekly?: ["monday"], all_day? }` a person makes a meeting in Outlook. `person` is also the address of a room |
| `POST /_dev/microsoft/respond` | `{ person, ical, answer: "accept" \\| "decline" \\| "tentativelyAccept", comment?, other_start?, other_end? }` a person who was invited answers in Outlook, or proposes another time with the answer |
| `POST /_dev/microsoft/file` | `{ in: "mia" \\| "Finance" \\| "Finance/Contracts", path: "Invoices/4711.pdf", text? or base64?, by?: "adam", virus?, seems?: 2147483648 }`, or `{ in, path, to: "Paid" }` a person puts a file into a OneDrive or a site, changes it, or moves it into another folder, which says nothing about a change of the file. `seems`: the size that it says, for a very large one |
| `POST /_dev/microsoft/check_out` | `{ in, path, by: "adam", on?: false, comment?: "…" }` a person checks a file out: nobody else can change it. on: false checks it in again with a comment |
| `POST /_dev/microsoft/label` | `{ in, path, name: "Contract, 10 years" \\| null, changes?: true, delete?: true }` the company keeps the file with a retention label: a change and a deletion get 423, or only one of them |
| `POST /_dev/microsoft/library` | `{ in: "Finance/Contracts", wants_check_out?, keeps_drafts?, needs?: "Cost center" \\| null, new?: true, holds?: 100000 }` the settings of a library: a file is changed only after a check-out, new versions are drafts, a column without which nothing is checked in; `new` makes the library, and `holds` puts so many small files into its folder "Archive" |
| `POST /_dev/microsoft/open` | `{ in, path, on?: false }` somebody has the file open and it is locked: a change gets 423. on: false closes it |
| `POST /_dev/microsoft/sharepoint` | `{ full?: "mia" \\| "Finance", links_for_anyone?, people_from_outside?, search_after?: 30, forget_changes?: true, copy_takes?: 3, copy_breaks?: true }` a drive without room (507), what the administrator allows for sharing, after how many seconds a new file is found by a search, tokens of `delta` that are too old (410), after how many looks a copy is there, and one that goes wrong |
| `POST /_dev/microsoft/site` | `{ site: "Finance", app?: "read" \\| "write" \\| "manage" \\| "fullcontrol" \\| null, owners?: ["olivia"], members?: ["mia"], visitors?: ["victor"] }` what a site gives an app with `Sites.Selected`, and who is in it |
| `POST /_dev/microsoft/workbook` | `{ in: "mia" \\| "Finance", path: "Payments.xlsx", tables: { "Payments": [["Invoice", "Amount"], ["4711", 120]] } }` a person puts a workbook there, with one sheet and one table for each name; the first row holds the names of the columns. In place of `tables`: `sheets: { "April": { rows: [["Item", "Plan"], ["Rent", 1200]], cells: { "D1": "=SUM(B2:B9)" }, formats: { "B2:B9": "#,##0.00" }, tables: { "Costs": "A1:B2" }, totals: ["Costs"], merged: ["D3:E3"], hidden: true, protected: true \\| "password", allows: ["sort"], charts: { "Costs in April": { kind: "ColumnClustered", data: "A1:B2", title: "Costs" } } } }`, `names: { "Rate": "April!$G$1", "April!Head": "April!$A$1:$C$1" }` (the second one counts only in its sheet), `comments: [{ sheet: "April", at: "B2", by: "Nora Nord", text: "Too high?", replies: ["No"] }]` |
| `POST /_dev/microsoft/excel` | `{ timeouts: 1, done?: true }` the next calls get 504, before the work or (done) after it. Microsoft says to repeat them: with `done` a row is there twice then. `{ end_sessions: 3, keep?: false }` after three more calls every session is gone, and without `keep` what it had changed too. `{ language: "de" }` what is typed is read and shown as in a German Excel |
| `POST /_dev/microsoft/list` | `{ site: "Finance", name: "Suppliers", columns: { Country: "text, indexed", Rating: "number", Kind: "choice: A, B" }, items?: [{ Title: "Northwind", Rating: 3 }], forget_changes?: true }` a new list, or the same one from the start. A column is a text, long, number, boolean, dateTime, moment, choice, choices, person or calculated. `forget_changes`: tokens of `delta` are too old (410) |
| `POST /_dev/microsoft/list_item` | `{ list: "Approvals", id?, fields: { Status: "Approved" }, by?: "adam", folder?: "2026", is_folder?: true, files?: [{ name, text }] }` a person writes a new line, or changes the one with this id; a folder in the list; files that hang on the line |
| `POST /_dev/microsoft/page` | `{ site: "Finance", name: "Limits.aspx", title?, html?: "<p>…</p>", parts?: [web parts], by?: "adam", language?: "de", published?: true, out?: true, id? }` a person writes a page, or changes the one with this id; `out`: they still work on it |
| `POST /_dev/microsoft/content_kind` | `{ site: "Finance", name: "Contract", about?: "…" }` the company makes a kind of content of its own |
| `POST /_dev/microsoft/task` | `{ title?, id?, done?: true, assign?: "mia", by?: "adam", full?: true }` a person writes a task into the plan "Month end" of Finance, or changes the one with this id. `full`: the plan takes no more tasks (403) |
| `POST /_dev/microsoft/talks` | `{ in, messages: [{ person, text or html, at, answers, attachments, mentions, subject, event, pictures: [{ data, type }] }] }` messages that were written at certain times, into Finance/General or Refunds. A picture is base64, and stands in the html as <img src="picture:0"> |
| `POST /_dev/microsoft/teams-take` | `{ looks, breaks }` how often somebody has to ask before a new, archived or brought back team is ready, or why it is never ready |
| `POST /_dev/microsoft/shared-channel` | `{ with, name, company }` another company shares a channel with a team of this one: { "with": "Finance", "name": "Joint delivery", "company": "Adatum" } |
| `POST /_dev/microsoft/transcript` | `{ meeting, says: [{ who, text }], at }` what was said in a meeting, as Teams wrote it down; or { transcripts, speakers } what the administrator of the tenant allows |

### Google Workspace: sign-in, Gmail, Pub/Sub, Calendar, contacts, Drive, Sheets, Docs, Slides, Tasks and YouTube

`google`, at `/accounts.google.com`, `/oauth2.googleapis.com`, `/openidconnect.googleapis.com`, `/www.googleapis.com`, `/gmail.googleapis.com`, `/pubsub.googleapis.com`, `/people.googleapis.com`, `/sheets.googleapis.com`, `/docs.googleapis.com`, `/lh7-rt.googleusercontent.com`, `/slides.googleapis.com`, `/tasks.googleapis.com`, `/youtube.googleapis.com`, `/youtubeanalytics.googleapis.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| An address to come back to that is not entered, a client that is not there, a scope that Google does not know | a page with redirect_uri_mismatch, invalid_client or invalid_scope | [developers.google.com](https://developers.google.com/identity/protocols/oauth2/web-server#authorization-errors) |
| A person who says no; one who leaves out single scopes | back with access_denied; `scope` holds what was given | [developers.google.com](https://developers.google.com/identity/protocols/oauth2/web-server#handlingresponse) |
| A scope that the administrator forbids | a page with admin_policy_enforced | [developers.google.com](https://developers.google.com/identity/protocols/oauth2/web-server#authorization-errors-admin-policy-enforced) |
| Somebody from outside, while the app is only for the company | a page with org_internal | [developers.google.com](https://developers.google.com/identity/protocols/oauth2/web-server#authorization-errors-org-internal) |
| A code that was used, is unknown or comes with a wrong code_verifier; another redirect_uri | 400 invalid_grant; 400 redirect_uri_mismatch | [developers.google.com](https://developers.google.com/identity/protocols/oauth2/web-server#exchange-errors) |
| A second sign-in without prompt=consent | no refresh_token in the answer | [developers.google.com](https://developers.google.com/identity/protocols/oauth2/web-server#offline) |
| A refresh token that was taken back, that the 101st replaced, after a new password (with Gmail), after 7 days of an app in testing | 400 invalid_grant | [developers.google.com](https://developers.google.com/identity/protocols/oauth2#expiration) |
| A statement of the service account with a wrong signature, more than an hour long, or for another address | 400 invalid_grant | [developers.google.com](https://developers.google.com/identity/protocols/oauth2/service-account#jwt-auth) |
| The service account for somebody who is not in the company | 400 invalid_grant, "Invalid email or User ID" | [developers.google.com](https://developers.google.com/identity/protocols/oauth2/service-account#error-codes) |
| The service account with a scope that the administrator did not enter | 401 unauthorized_client | [developers.google.com](https://developers.google.com/identity/protocols/oauth2/service-account#error-codes) |
| A call without a token, or with one that ran out or was taken back | 401 with UNAUTHENTICATED or authError | [developers.google.com](https://developers.google.com/workspace/gmail/api/guides/handle-errors#401-errors) |
| A call without a scope that its page names | 403 insufficientPermissions, ACCESS_TOKEN_SCOPE_INSUFFICIENT | [cloud.google.com](https://cloud.google.com/apis/design/errors) |
| A name in the query or in the body that the method does not know | 400 invalidArgument | [cloud.google.com](https://cloud.google.com/apis/design/errors) |
| More than 100 calls in one | 400 badRequest | [developers.google.com](https://developers.google.com/workspace/gmail/api/guides/batch) |
| The mailbox of somebody else | 403 forbidden, "Delegation denied" | [developers.google.com](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile) |
| The service account without a person to act for | 400 failedPrecondition | [developers.google.com](https://developers.google.com/workspace/gmail/api/auth/web-server) |
| The text of a mail, or a search, with nothing but gmail.metadata | 403 forbidden | [developers.google.com](https://developers.google.com/workspace/gmail/api/auth/scopes) |
| A mail without a recipient, with a broken address, without `raw`, larger than 35 MB | 400 invalidArgument, or 413 | [developers.google.com](https://developers.google.com/workspace/gmail/api/guides/sending) |
| A label that is not there, that only Gmail sets (SENT, DRAFT), or a name twice | 400 invalidArgument, or 409 aborted | [developers.google.com](https://developers.google.com/workspace/gmail/api/guides/labels) |
| An answer whose subject or whose In-Reply-To does not fit the conversation | it is sent, and begins a conversation of its own | [developers.google.com](https://developers.google.com/workspace/gmail/api/guides/threads) |
| A `startHistoryId` that is too old | 404 notFound: read everything once | [developers.google.com](https://developers.google.com/workspace/gmail/api/guides/sync#limitations) |
| A watch on a topic that is not there, or to which Gmail may not write | 404 notFound and 403 forbidden | [developers.google.com](https://developers.google.com/workspace/gmail/api/guides/push#grant-publish) |
| A mail to somebody of the company who is not there, or outside to `nobody@…`, `full@…` or `slow@…` | it is sent, and the report that it did not arrive, or that it is late, comes into the mailbox | [support.google.com](https://support.google.com/mail/answer/6596) |
| More than one message about changes within a second | the others are dropped, and nobody is told | [developers.google.com](https://developers.google.com/workspace/gmail/api/guides/push#max-rate) |
| More than 6,000 units a minute for one person | 403 userRateLimitExceeded | [developers.google.com](https://developers.google.com/workspace/gmail/api/reference/quota) |
| More mails than one may send in a day | 429 userRateLimitExceeded | [developers.google.com](https://developers.google.com/workspace/gmail/api/guides/handle-errors) |
| A person, or the service account for somebody, at Pub/Sub | 403 PERMISSION_DENIED | [cloud.google.com](https://cloud.google.com/pubsub/docs/access-control) |
| A topic or a subscription that is not there, and one that is there already | 404 NOT_FOUND and 409 ALREADY_EXISTS | [cloud.google.com](https://cloud.google.com/pubsub/docs/reference/error-codes) |
| Asking a subscription that pushes | 400 FAILED_PRECONDITION | [cloud.google.com](https://cloud.google.com/pubsub/docs/reference/error-codes) |
| A message that the app did not acknowledge | it comes again: pushed after 10 seconds and then ever later, asked for after its deadline | [cloud.google.com](https://cloud.google.com/pubsub/docs/push#receive_push) |
| A calendar that is not there, or of which the person sees nothing | 404 notFound; in freeBusy an error beside the other calendars | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/errors#404_not_found) |
| Writing into a calendar that one can only read | 403 requiredAccessLevel | [developers.google.com](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) |
| An event without a start or an end, one that ends before it begins, a time without a zone | 400 required, timeRangeEmpty, invalid | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/errors#400_bad_request) |
| An id that was used before, also by an event that is deleted | 409 duplicate | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/errors#409_the_requested_identifier_already_exists) |
| A guest who changes what belongs to the organizer | 403 forbiddenForNonOrganizer | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/errors#403_forbidden_for_non-organizer) |
| The service account that invites somebody in its own name | 403 forbiddenForServiceAccounts | [developers.google.com](https://developers.google.com/workspace/calendar/api/v3/reference/events) |
| An event that was deleted already | 410 deleted | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/errors#410_gone) |
| A change with an etag that is old | 412 conditionNotMet | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/version-resources) |
| A syncToken that ran out, or with a filter | 410 fullSyncRequired and 400 invalidParameterCombination | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/sync) |
| orderBy=startTime without singleEvents=true | 400 invalid | [developers.google.com](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) |
| An invitation without `sendUpdates` | only guests from outside get a mail | [developers.google.com](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) |
| More than 600 calls a minute for one person | 403 userRateLimitExceeded | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/quota) |
| A channel with an id that another one has, of another type, or whose address is no address of this machine | 400 channelIdNotUnique, invalidArgument, push.webhookUrlNotHttps | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/push#create-notification-channels) |
| Stopping a channel that somebody else made, or that is not there | 403 forbidden and 404 notFound | [developers.google.com](https://developers.google.com/workspace/calendar/api/guides/push#stop-notifications) |
| A search or a list without `readMask` or `personFields`, or with a field that is not there | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/people/api/rest/v1/people/searchContacts) |
| The first search after a new contact | the state of before: Google wants a search with an empty query first | [developers.google.com](https://developers.google.com/people/v1/contacts#search_the_users_contacts) |
| The directory for somebody who is not in the company | 403 PERMISSION_DENIED | [developers.google.com](https://developers.google.com/people/v1/directory) |
| A contact that somebody else changed in the meantime | 400 FAILED_PRECONDITION | [developers.google.com](https://developers.google.com/people/api/rest/v1/people/updateContact) |
| A syncToken older than 7 days | 400 FAILED_PRECONDITION with EXPIRED_SYNC_TOKEN | [developers.google.com](https://developers.google.com/people/api/rest/v1/people.connections/list) |
| A file that is not there, that the person does not see, or that is in a shared drive while the call has no `supportsAllDrives=true` | 404 notFound | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/enable-shareddrives) |
| A list without `includeItemsFromAllDrives=true`: nothing of the shared drives. With `corpora=user`: only what the person opened, changed or was given | 200, and the files are missing | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/enable-shareddrives) |
| Changing, trashing, deleting or sharing with too small a role. Only the owner puts a file into the trash | 403 insufficientFilePermissions | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors#insufficient-file-permissions) |
| With `drive.file` a file that the app did not make and nobody opened with it | 404 notFound to read it, 403 appNotAuthorizedToFile to change it | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors#app-not-authorized) |
| Downloading a document, a spreadsheet, slides, a folder or a shortcut | 403 fileNotDownloadable | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors#file-not-downloadable) |
| Exporting a file that has bytes, into a type that is not there, or more than 10 MB | 403 fileNotExportable, 400 badRequest, 403 exportSizeLimitExceeded | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/manage-downloads#export-content) |
| Downloading a file that was found to be harmful, or one that readers may not copy | 403 cannotDownloadAbusiveFile and cannotDownloadFile | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/manage-downloads) |
| A new file of the service account in its own name outside a shared drive | 403 storageQuotaExceeded | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/about-shareddrives) |
| An id from `generateIds` a second time, and one for a document, a spreadsheet or slides | 409 fileIdInUse and 400 invalidArgument | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/create-file#generate-ids) |
| More than 5 MB with a simple or multipart upload | 413 uploadTooLarge | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/manage-uploads) |
| `parents` in a change, and fields that only Google writes | 403 fieldNotWritable | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/folder#move-files) |
| A second folder for a file, or none | 403 cannotAddParent, in a shared drive teamDrivesParentLimit | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors#shared-drive-parent-limit) |
| A folder that is moved into a shared drive, a file of somebody who is no member, more than 100 folders in each other | 403 teamDrivesFolderMoveInNotSupported, fileOwnerNotMemberOfTeamDrive, myDriveHierarchyDepthLimitExceeded, teamDriveHierarchyTooDeep | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors#move-folders-into-shared-drive) |
| Sharing that the administrator forbids, a mail that could not be sent although the file is shared, an address without an account while `sendNotificationEmail=false` | 400 invalidSharingRequest | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors#invalid-request) |
| `emailMessage` without a mail, `sendNotificationEmail` for a domain or for everybody | 403 emailMessage and sendNotificationEmail | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors#email-message) |
| Changing a right that comes from the shared drive or from a folder | 403 cannotModifyInheritedTeamDrivePermission | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors#modify-permissions-shared-drive) |
| A mistake in `q`; `orderBy` together with fullText | 400 invalid and 400 badRequest | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors#bad-request) |
| A name in `fields` that is not there, such as those of v2; `about.get` without `fields` | 400 invalidParameter and 400 required | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/fields-parameter) |
| More than 325,000 units a minute for one person (5 to read, 100 for a list, 50 to change, 200 for a download) | 403 userRateLimitExceeded | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/limits) |
| Limits that a test cannot reach: the command `drive_refuses` orders them | 403 domainPolicy, 403 dailyLimitExceeded, 429 rateLimitExceeded, 403 storageQuotaExceeded, 403 activeItemCreationLimitExceeded, 403 numChildrenInNonRootLimitExceeded, 403 teamDriveFileLimitExceeded, 403 sharingRateLimitExceeded, 403 fileWriterTeamDriveMoveInDisabled, 403 exportSizeLimitExceeded | [developers.google.com](https://developers.google.com/workspace/drive/api/guides/handle-errors) |
| A spreadsheet that is not there, one that the person does not see, and an Excel file that lies in Drive | 404 NOT_FOUND, 403 PERMISSION_DENIED, 400 FAILED_PRECONDITION | [developers.google.com](https://developers.google.com/workspace/sheets/api/guides/concepts) |
| A sheet that is not there, a range that nobody can read, one that begins beyond the end | 400 INVALID_ARGUMENT: Unable to parse range, exceeds grid limits | [developers.google.com](https://developers.google.com/workspace/sheets/api/guides/concepts#cell) |
| Writing without `valueInputOption` | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/sheets/api/reference/rest/v4/ValueInputOption) |
| More rows or columns than the range has, a list or a record as a value, more than 50,000 signs in a cell, more than 10 million cells | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/sheets/api/guides/values) |
| `append` without `insertDataOption=INSERT_ROWS`: what stands below the table is overwritten | 200 | [developers.google.com](https://developers.google.com/workspace/sheets/api/guides/values#append-values) |
| `USER_ENTERED`: a text that begins with = becomes a formula, 1/2/2026 a date, in the language of the spreadsheet | 200; formulas that fetch something stand in `state` | [developers.google.com](https://developers.google.com/workspace/sheets/api/reference/rest/v4/ValueInputOption) |
| A batch in which one request is wrong | 400 INVALID_ARGUMENT, and nothing of it is done | [developers.google.com](https://developers.google.com/workspace/sheets/api/guides/batchupdate) |
| A mark (developer metadata) with a number that is there already | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/sheets/api/guides/metadata) |
| Cells that somebody else locked | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/sheets/api/samples/ranges) |
| More than 60 reads or 60 writes a minute for one person, 300 for the project | 429 RESOURCE_EXHAUSTED | [developers.google.com](https://developers.google.com/workspace/sheets/api/limits) |
| A document that is not there, one that the person does not see, and a file of Word that lies in Drive | 404 NOT_FOUND, 403 PERMISSION_DENIED, 400 FAILED_PRECONDITION | [developers.google.com](https://developers.google.com/workspace/docs/api/concepts/document) |
| Reading without `includeTabsContent=true`: only the first tab, in the fields of before there were tabs | 200 | [developers.google.com](https://developers.google.com/workspace/docs/api/how-tos/tabs) |
| A new document with content: only its title counts | 200, and it is empty | [developers.google.com](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/create) |
| A place that is not in a paragraph or beyond the end, an empty range, the last line end, half a table | 400 INVALID_ARGUMENT: Invalid requests[0].insertText | [developers.google.com](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/request#DeleteContentRangeRequest) |
| A batch in which one request is wrong | 400 INVALID_ARGUMENT, and nothing of it is done | [developers.google.com](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/batchUpdate) |
| A place of a template that is not in the document | 200, and the reply is without `occurrencesChanged` | [developers.google.com](https://developers.google.com/workspace/docs/api/how-tos/merge) |
| `writeControl.requiredRevisionId` after somebody else changed the document | 400 FAILED_PRECONDITION | [developers.google.com](https://developers.google.com/workspace/docs/api/how-tos/best-practices#establish-state-consistency) |
| `writeControl.targetRevisionId` of an older revision | 200, and the places move with what others changed. Too far behind: 400 FAILED_PRECONDITION | [developers.google.com](https://developers.google.com/workspace/docs/api/how-tos/best-practices#establish-state-consistency) |
| `commentsViewMode` without the tabs, or beside a view without suggestions | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/docs/api/how-tos/suggestions) |
| Making a named range, a header or a tab only as a suggestion | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/docs/api/how-tos/suggestions#unsupported_requests_in_suggest_mode) |
| Deleting the comment or the suggestion of somebody else | 400 INVALID_ARGUMENT, 403 PERMISSION_DENIED | [developers.google.com](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/request#DeleteCommentRequest) |
| Comments and suggestions that could not be saved | 200 with `commentUpdateState: ALL_FAILED_UNKNOWN_REASON` | [developers.google.com](https://developers.google.com/workspace/docs/api/how-tos/suggestions#comment_and_suggestion_update_status) |
| A picture that is not on the open internet, whose address ended, or that is no PNG, JPEG or GIF | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/docs/api/how-tos/images) |
| A note at the foot, or a page break, in a header, a footer or a note | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/request#CreateFootnoteRequest) |
| A tab, a header or a named range that is not there; a second header | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/docs/api/how-tos/tabs) |
| More than 300 reads or 60 writes a minute for one person, 3,000 and 600 for the project | 429 RESOURCE_EXHAUSTED | [developers.google.com](https://developers.google.com/workspace/docs/api/limits) |
| A presentation that is not there, one that the person does not see, and a file of PowerPoint that lies in Drive | 404 NOT_FOUND, 403 PERMISSION_DENIED, 400 FAILED_PRECONDITION | [developers.google.com](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/get) |
| An object that is not there, an id that is there already or that is too short | 400 INVALID_ARGUMENT: The object (x) could not be found. | [developers.google.com](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/request#CreateSlideRequest) |
| Text beyond the end, a range without a type, deleting where there is no text | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/request#Range) |
| A place of a template that is on no slide | 200, and the reply is without `occurrencesChanged` | [developers.google.com](https://developers.google.com/workspace/slides/api/guides/merge) |
| A picture that is not public, or whose address is longer than 2 kB | 400 INVALID_ARGUMENT; those that Google would fetch stand in `state` | [developers.google.com](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/request#CreateImageRequest) |
| A batch in which one request is wrong | 400 INVALID_ARGUMENT, and nothing of it is done | [developers.google.com](https://developers.google.com/workspace/slides/api/guides/batch) |
| `writeControl.requiredRevisionId` after somebody else changed the slides | 400 FAILED_PRECONDITION | [developers.google.com](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/batchUpdate#WriteControl) |
| More than 600 reads or 60 writes a minute for one person, 3,000 and 600 for the project | 429 RESOURCE_EXHAUSTED | [developers.google.com](https://developers.google.com/workspace/slides/api/limits) |
| A list or a task that is not there, or that belongs to somebody else | 404 notFound | [developers.google.com](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/get) |
| Deleting the first list of somebody | 400 invalid | [developers.google.com](https://developers.google.com/workspace/tasks/reference/rest/v1/tasklists/delete) |
| A title with more than 1,024 characters, a note with more than 8,192 | 400 invalid | [developers.google.com](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks#Task) |
| A day with a time | 200, and the time is left out | [developers.google.com](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks#Task.FIELDS.due) |
| A task below an assigned one, or below one that stands below another | 400 invalid | [developers.google.com](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/move) |
| Tasks that were finished in the app of Google, or assigned in a document: only with `showHidden` and `showAssigned` | 200, and they are left out | [developers.google.com](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/list) |
| A video that is private and belongs to somebody else | a list without it, or 404 videoNotFound | [developers.google.com](https://developers.google.com/youtube/data/reference/rest/v3/videos/list) |
| More than 100 searches, 100 new videos or 10,000 units in a day, which begins at midnight in California | 403 quotaExceeded | [developers.google.com](https://developers.google.com/youtube/v3/determine_quota_cost) |
| A change of a video without its title and its category | 400 invalidTitle or invalidCategoryId, and what else is left out is empty afterwards | [developers.google.com](https://developers.google.com/youtube/data/reference/rest/v3/videos/update) |
| A time to publish for a video that is not private | 400 invalidPublishAt | [developers.google.com](https://developers.google.com/youtube/data/reference/rest/v3/videos) |
| The text of captions of a video of somebody else | 403 forbidden | [developers.google.com](https://developers.google.com/youtube/data/reference/rest/v3/captions/download) |
| Captions with a language and a name that are there already | 409 captionExists | [developers.google.com](https://developers.google.com/youtube/data/reference/rest/v3/captions/insert) |
| Comments of a video that has none | 403 commentsDisabled | [developers.google.com](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list) |
| An answer to an answer | 400 operationNotSupported | [developers.google.com](https://developers.google.com/youtube/data/reference/rest/v3/comments/insert) |
| Hiding a comment below a video of somebody else | 400 processingFailure | [developers.google.com](https://developers.google.com/youtube/data/reference/rest/v3/comments/setModerationStatus) |
| A picture that is no JPG and no PNG | 400 invalidImage | [developers.google.com](https://developers.google.com/youtube/data/reference/rest/v3/thumbnails/set) |
| A report by video without `sort` and `maxResults` | 400 badRequest | [developers.google.com](https://developers.google.com/youtube/analytics/channel_reports#top-videos) |

It does not play: a password, a second factor, the choice between several accounts; code_challenge_method plain; DPoP and refresh tokens that end after a time that the person chose; a header Retry-After: Google sends none, so the app waits by itself, longer each time; in the search of Gmail: AROUND, category:reservations and category:purchases, colours of stars; gmail/v1 import, insert, filters, forwarding and the other settings; BYSETPOS, BYWEEKNO, BYYEARDAY and hours in the rule of a series, more than ten years of it; importing events; colours of calendars; changing several contacts in one call, groups of contacts, photos; schemas, snapshots, filters and dead letters of Pub/Sub; in Drive: comments, revisions, labels, approvals, requests for access, folders with limited access, the space appDataFolder, themes and colours, `useDomainAdminAccess`, `files.download`; a PDF or a picture as a document; the text of Office files in a search; in Sheets: charts, filters, colours, merged cells, tables, comments, connected data, a search by a pattern, most of the functions; languages besides en_US, en_GB and de_DE; in Docs: suggestions of tables, pictures and looks of paragraphs, persons and dates that the app puts in, a table of contents, equations that somebody writes, several sections, a search by a pattern, tabs that are made while somebody else changes the document, HTML that becomes a document; in Slides: pictures of slides, lines, videos, charts, groups, themes, speaker notes that are made anew, export as PowerPoint or PDF, and PowerPoint that becomes slides; a name in the query that Calendar and Drive would leave out in silence is refused here.

It follows these documents, read on 2026-12-28: [developers.google.com/identity/protocols/oauth2/web-server](https://developers.google.com/identity/protocols/oauth2/web-server), [developers.google.com/identity/protocols/oauth2/service-account](https://developers.google.com/identity/protocols/oauth2/service-account), [developers.google.com/identity/protocols/oauth2](https://developers.google.com/identity/protocols/oauth2), [developers.google.com/identity/openid-connect/openid-connect](https://developers.google.com/identity/openid-connect/openid-connect), [cloud.google.com/apis/design/errors](https://cloud.google.com/apis/design/errors), [developers.google.com/workspace/gmail/api/reference/rest](https://developers.google.com/workspace/gmail/api/reference/rest), [developers.google.com/workspace/gmail/api/guides/sending](https://developers.google.com/workspace/gmail/api/guides/sending), [developers.google.com/workspace/gmail/api/guides/threads](https://developers.google.com/workspace/gmail/api/guides/threads), [developers.google.com/workspace/gmail/api/guides/labels](https://developers.google.com/workspace/gmail/api/guides/labels), [developers.google.com/workspace/gmail/api/guides/filtering](https://developers.google.com/workspace/gmail/api/guides/filtering), [developers.google.com/workspace/gmail/api/guides/sync](https://developers.google.com/workspace/gmail/api/guides/sync), [developers.google.com/workspace/gmail/api/guides/push](https://developers.google.com/workspace/gmail/api/guides/push), [developers.google.com/workspace/gmail/api/guides/handle-errors](https://developers.google.com/workspace/gmail/api/guides/handle-errors), [developers.google.com/workspace/gmail/api/reference/quota](https://developers.google.com/workspace/gmail/api/reference/quota), [support.google.com/mail/answer/7190](https://support.google.com/mail/answer/7190), [cloud.google.com/pubsub/docs/push](https://cloud.google.com/pubsub/docs/push), [cloud.google.com/pubsub/docs/authenticate-push-subscriptions](https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions), [cloud.google.com/pubsub/docs/pull](https://cloud.google.com/pubsub/docs/pull), [cloud.google.com/pubsub/docs/reference/error-codes](https://cloud.google.com/pubsub/docs/reference/error-codes), [developers.google.com/workspace/calendar/api/v3/reference](https://developers.google.com/workspace/calendar/api/v3/reference), [developers.google.com/workspace/calendar/api/guides/create-events](https://developers.google.com/workspace/calendar/api/guides/create-events), [developers.google.com/workspace/calendar/api/guides/recurringevents](https://developers.google.com/workspace/calendar/api/guides/recurringevents), [developers.google.com/workspace/calendar/api/guides/sync](https://developers.google.com/workspace/calendar/api/guides/sync), [developers.google.com/workspace/calendar/api/guides/push](https://developers.google.com/workspace/calendar/api/guides/push), [developers.google.com/workspace/calendar/api/guides/errors](https://developers.google.com/workspace/calendar/api/guides/errors), [developers.google.com/workspace/calendar/api/guides/quota](https://developers.google.com/workspace/calendar/api/guides/quota), [developers.google.com/people/v1/contacts](https://developers.google.com/people/v1/contacts), [developers.google.com/people/v1/directory](https://developers.google.com/people/v1/directory), [developers.google.com/people/api/rest](https://developers.google.com/people/api/rest), [developers.google.com/workspace/drive/api/reference/rest/v3](https://developers.google.com/workspace/drive/api/reference/rest/v3), [developers.google.com/workspace/drive/api/guides/handle-errors](https://developers.google.com/workspace/drive/api/guides/handle-errors), [developers.google.com/workspace/drive/api/guides/limits](https://developers.google.com/workspace/drive/api/guides/limits), [developers.google.com/workspace/drive/api/guides/ref-search-terms](https://developers.google.com/workspace/drive/api/guides/ref-search-terms), [developers.google.com/workspace/drive/api/guides/manage-uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads), [developers.google.com/workspace/drive/api/guides/manage-downloads](https://developers.google.com/workspace/drive/api/guides/manage-downloads), [developers.google.com/workspace/drive/api/guides/manage-sharing](https://developers.google.com/workspace/drive/api/guides/manage-sharing), [developers.google.com/workspace/drive/api/guides/ref-roles](https://developers.google.com/workspace/drive/api/guides/ref-roles), [developers.google.com/workspace/drive/api/guides/about-shareddrives](https://developers.google.com/workspace/drive/api/guides/about-shareddrives), [developers.google.com/workspace/drive/api/guides/about-changes](https://developers.google.com/workspace/drive/api/guides/about-changes), [developers.google.com/workspace/drive/api/guides/shortcuts](https://developers.google.com/workspace/drive/api/guides/shortcuts), [developers.google.com/workspace/sheets/api/reference/rest](https://developers.google.com/workspace/sheets/api/reference/rest), [developers.google.com/workspace/sheets/api/guides/values](https://developers.google.com/workspace/sheets/api/guides/values), [developers.google.com/workspace/sheets/api/guides/batchupdate](https://developers.google.com/workspace/sheets/api/guides/batchupdate), [developers.google.com/workspace/sheets/api/guides/metadata](https://developers.google.com/workspace/sheets/api/guides/metadata), [developers.google.com/workspace/sheets/api/guides/formats](https://developers.google.com/workspace/sheets/api/guides/formats), [developers.google.com/workspace/sheets/api/limits](https://developers.google.com/workspace/sheets/api/limits), [developers.google.com/workspace/docs/api/reference/rest](https://developers.google.com/workspace/docs/api/reference/rest), [developers.google.com/workspace/docs/api/concepts/structure](https://developers.google.com/workspace/docs/api/concepts/structure), [developers.google.com/workspace/docs/api/how-tos/merge](https://developers.google.com/workspace/docs/api/how-tos/merge), [developers.google.com/workspace/docs/api/how-tos/tabs](https://developers.google.com/workspace/docs/api/how-tos/tabs), [developers.google.com/workspace/docs/api/how-tos/best-practices](https://developers.google.com/workspace/docs/api/how-tos/best-practices), [developers.google.com/workspace/docs/api/how-tos/suggestions](https://developers.google.com/workspace/docs/api/how-tos/suggestions), [developers.google.com/workspace/docs/api/how-tos/images](https://developers.google.com/workspace/docs/api/how-tos/images), [developers.google.com/workspace/docs/api/limits](https://developers.google.com/workspace/docs/api/limits), [developers.google.com/workspace/slides/api/reference/rest](https://developers.google.com/workspace/slides/api/reference/rest), [developers.google.com/workspace/slides/api/guides/merge](https://developers.google.com/workspace/slides/api/guides/merge), [developers.google.com/workspace/slides/api/concepts/page-elements](https://developers.google.com/workspace/slides/api/concepts/page-elements), [developers.google.com/workspace/slides/api/concepts/text](https://developers.google.com/workspace/slides/api/concepts/text), [developers.google.com/workspace/slides/api/guides/batch](https://developers.google.com/workspace/slides/api/guides/batch), [developers.google.com/workspace/slides/api/limits](https://developers.google.com/workspace/slides/api/limits), [developers.google.com/workspace/tasks/reference/rest/v1/tasklists](https://developers.google.com/workspace/tasks/reference/rest/v1/tasklists), [developers.google.com/workspace/tasks/reference/rest/v1/tasks](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks), [developers.google.com/workspace/tasks/reference/rest/v1/tasks/move](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/move), [developers.google.com/youtube/data/reference/rest/v3/videos/insert](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert), [developers.google.com/youtube/data/reference/rest/v3/videos/update](https://developers.google.com/youtube/data/reference/rest/v3/videos/update), [developers.google.com/youtube/data/reference/rest/v3/videos/list](https://developers.google.com/youtube/data/reference/rest/v3/videos/list), [developers.google.com/youtube/data/reference/rest/v3/thumbnails/set](https://developers.google.com/youtube/data/reference/rest/v3/thumbnails/set), [developers.google.com/youtube/data/reference/rest/v3/captions/insert](https://developers.google.com/youtube/data/reference/rest/v3/captions/insert), [developers.google.com/youtube/data/reference/rest/v3/captions/download](https://developers.google.com/youtube/data/reference/rest/v3/captions/download), [developers.google.com/youtube/data/reference/rest/v3/commentThreads/list](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list), [developers.google.com/youtube/data/reference/rest/v3/comments/insert](https://developers.google.com/youtube/data/reference/rest/v3/comments/insert), [developers.google.com/youtube/data/reference/rest/v3/comments/setModerationStatus](https://developers.google.com/youtube/data/reference/rest/v3/comments/setModerationStatus), [developers.google.com/youtube/data/reference/rest/v3/search/list](https://developers.google.com/youtube/data/reference/rest/v3/search/list), [developers.google.com/youtube/data/reference/rest/v3/playlistItems/list](https://developers.google.com/youtube/data/reference/rest/v3/playlistItems/list), [developers.google.com/youtube/v3/docs/errors](https://developers.google.com/youtube/v3/docs/errors), [developers.google.com/youtube/v3/determine_quota_cost](https://developers.google.com/youtube/v3/determine_quota_cost), [developers.google.com/youtube/v3/guides/using_resumable_upload_protocol](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol), [developers.google.com/youtube/analytics/reference/reports/query](https://developers.google.com/youtube/analytics/reference/reports/query).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/google/service_account` | { "new_key"?: true, "delegated_scopes"?: ["gmail.modify"], "disabled"?: true, "without_keys"?: true }: `new_key` answers with the JSON file that Google gives an administrator. The key is made now and stands nowhere; `delegated_scopes` is what the administrator entered for the whole company |
| `POST /_dev/google/take_back` | { "person": "mia" }: the person takes the access of the app away in their Google Account. Access tokens and refresh tokens end at once |
| `POST /_dev/google/new_password` | { "person": "mia" }: the person has a new password. Refresh tokens with a scope of Gmail end, the others stay |
| `POST /_dev/google/policy` | { "forbidden_scopes"?: ["drive"], "internal"?: false, "testing"?: true }: what the administrator of the company forbids to this app, whether only accounts of the company may use it (so at the start), and whether it is only being tested (its refresh tokens then end after 7 days) |
| `POST /_dev/google/leave` | { "person": "eddie" }: the person leaves the company and the account is deleted. Nobody can sign in as this person or act for them any more |
| `POST /_dev/google/lifetime` | `{ "seconds": 5 }` gives the access tokens from now on that lifetime (3599 at the start) |
| `POST /_dev/google/expire_tokens` | nothing: every access token ends now, refresh tokens stay |
| `POST /_dev/google/topic` | { "name": "mail", "gmail_may_write"?: false, "push_to"?: "http://127.0.0.1:4150/…", "audience"?: "…", "unsigned"?: true }: a topic to which Gmail may write, with a subscription of the same name. With `push_to` it sends each message there with a signed token, without it the messages wait until the app asks (pull) |
| `POST /_dev/google/mail` | { "to": "mia", "from"?: "otto", "subject"?, "text"?, "html"?, "written_to"?, "cc"?, "files"?: [{ "name", "text" \| "base64", "type"?, "cid"? }], "answers"?: "<id of a message in this mailbox>", "spam"?: true, "headers"?: { "Auto-Submitted": "auto-replied" }, "proof"?: "good" \| "none" \| "bad", "sealed"?: "signed" \| "encrypted" }: a mail arrives |
| `POST /_dev/google/raw_mail` | { "to": "mia", "base64": "…" }: a mail arrives exactly as these bytes, for one that a mail program wrote badly |
| `POST /_dev/google/touch` | { "person": "mia", "message": "<id>", "add"?: ["STARRED"], "remove"?: ["UNREAD"], "delete"?: true }: the person changes a mail in Gmail |
| `POST /_dev/google/forget_history` | { "person": "mia" }: what changed until now is forgotten. A `startHistoryId` of before answers 404, and the app reads everything once |
| `POST /_dev/google/sends_left` | { "person": "mia", "left": 0 }: to how many recipients the person can still write today (2,000 at the start) |
| `POST /_dev/google/event` | { "person": "eddie", "summary"?: "Customer", "start": "2026-12-28T10:00:00" \| "2026-12-28", "end": …, "zone"?: "Europe/Berlin", "guests"?: ["mia"], "repeats"?: "RRULE:FREQ=WEEKLY", "private"?: true, "free"?: true, "location"? }: a person writes something into their calendar |
| `POST /_dev/google/answer_event` | { "person": "mia", "event": "<id>", "answer": "accepted" \| "declined" \| "tentative", "comment"? }: somebody who is invited answers, from outside the company too |
| `POST /_dev/google/change_event` | { "event": "<id>", "start"?, "end"?, "summary"?, "cancel"?: true }: the organizer changes or cancels it in the calendar |
| `POST /_dev/google/share_calendar` | { "person"?: "eddie", "with"?: "mia", "role": "none" \| "freeBusyReader" \| "reader" \| "writer" \| "owner" }: without `person` what the whole company sees of every calendar (freeBusyReader at the start) |
| `POST /_dev/google/forget_calendar_sync` | nothing: every syncToken of before answers 410 fullSyncRequired, and the app reads everything once |
| `POST /_dev/google/contact` | { "person": "mia", "name": "Carla Customer", "email"?, "phone"?, "company"?, "other"?: true }: the person has a contact. `other`: only among "Other contacts", which Gmail collects by itself. A search finds it from the second time on |
| `POST /_dev/google/file` | { "in": "mia" \| "mia/Invoices/2026" \| "Finance", "name": "4711.pdf", "text"? or "base64"?, "type"?: "folder" \| "document" \| "spreadsheet" \| "presentation" \| "application/pdf", "by"?: "adam", "nowhere"?: true, "abusive"?: true, "leads_to"?: "<id of a file>", "id"?: "1Contract_of_the_test_0123456789abcd" }: a person puts a file into their drive or into a shared drive, a second one of the same name too. id: its number, for a test that has to know it before. text of a document is Markdown, of a spreadsheet CSV. nowhere: it lies in no folder any more; leads_to: a shortcut |
| `POST /_dev/google/change_file` | { "file": "<id or name>", "by"?: "eddie", "name"?, "text"? or "base64"?, "into"?: "mia/Archive", "trash"?: true \| false, "delete"?: true, "opened"?: true, "for_the_app"?: true }: a person changes, renames, moves, trashes or deletes a file, opens it, or opens it with the app (then the scope drive.file reaches it) |
| `POST /_dev/google/share_file` | { "file": "<id or name, or the name of a shared drive>", "with": "mia" \| "accounting@fabrikam.test" \| "domain" \| "anyone", "role"?: "reader" \| "commenter" \| "writer" \| "fileOrganizer" \| "organizer" \| "none", "found"?: true }: a person shares a file or a folder, or takes the right away; found: a search finds it, and not only the link |
| `POST /_dev/google/shared_drive` | { "name": "Finance", "by"?: "mia", "members"?: { "eddie": "writer", "accounting@fabrikam.test": "reader" }, "restrictions"?: { "domainUsersOnly": true } }: a shared drive. Whoever made it is its organizer. The service account is no member unless it is named here with its address |
| `POST /_dev/google/drive_policy` | { "outside"?: false, "links"?: false, "mails"?: false, "incomplete"?: true }: what the administrator allows: sharing with somebody outside, links for everybody. mails: false: a file is shared, and the answer is a 400 because the mail could not be sent. incomplete: a search over all drives did not reach every one |
| `POST /_dev/google/drive_refuses` | { "reason": "domainPolicy" \| "dailyLimitExceeded" \| "rateLimitExceeded" \| "storageQuotaExceeded" \| "activeItemCreationLimitExceeded" \| "numChildrenInNonRootLimitExceeded" \| "teamDriveFileLimitExceeded" \| "sharingRateLimitExceeded" \| "fileWriterTeamDriveMoveInDisabled" \| "exportSizeLimitExceeded", "times"?: 1 }: the next calls that Google could refuse for this reason are refused: limits that a test cannot reach by itself |
| `POST /_dev/google/sheet` | { "file": "<id or name>", "range"?: "Sheet1!A1", "values"?: [["Name", 12, "=A1&\"x\""]], "add_sheet"?: "Orders", "rename_sheet"?: { "Sheet1": "Orders" }, "delete_rows"?: { "sheet": "Sheet1", "from": 2, "count": 1 }, "lock"?: "Sheet1!A1:C1", "locale"?: "de_DE", "zone"?: "America/New_York", "by"?: "eddie" }: a person writes into a spreadsheet as if they typed it, renames a sheet, deletes rows, locks cells for everybody else, or takes another language |
| `POST /_dev/google/fill_sheet` | { "file": "<id or name>", "sheet"?: "Sheet1", "rows": 100000, "columns"?: 5 }: a large sheet: numbers, texts, dates and amounts below a line with names, up to 10 million cells |
| `POST /_dev/google/type_in_document` | { "document": "<id or name>", "text": " today", "at"?: "start" \| "end" \| "<words of the document>", "by"?: "eddie", "before"?: "reads" \| "writes", "times"?: 3 }: a person types, behind these words. With "before": each time that the app reads or writes the document, just before it, so many times |
| `POST /_dev/google/change_document` | { "document": "<id or name>", "requests": [{ "insertComment": { … } }], "by"?: "eddie", "suggest"?: true }: a person changes, comments or suggests, in the words of documents.batchUpdate |
| `POST /_dev/google/put_in_document` | { "document": "<id or name>", "what": "person" \| "date" \| "file" \| "line" \| "formula" \| "picture" \| "drawing", "at"?: "start" \| "end" \| "<words of the document>", "words"?: "Kim Example", "base64"?: "<a picture>" }: a person puts something in that is no text |
| `POST /_dev/google/docs_answer` | { "too_old"?: 3, "comments_fail"?: 1 }: the next so many batches find a document that somebody has just changed, whatever revision they name; or their comments and suggestions are not saved |
| `POST /_dev/google/task` | { "person"?: "mia", "list"?: "<title; one that is not there is made>", "title": "Call Fabrikam", "notes"?, "due"?: "2027-01-31", "below"?: "<title of a task>", "done"?: true, "from"?: "document" \| "space" }: a task that a person made in the app of Google, or that somebody assigned to them in a document or a space |
| `POST /_dev/google/change_task` | { "person"?: "mia", "task": "<id or title>", "title"?, "notes"?, "due"?: "2027-01-31" \| "", "done"?: true, "delete"?: true }: a person changes, finishes or deletes a task in the app of Google |
| `POST /_dev/google/video` | { "title": "New", "by"?: "kim", "seconds"?: 60, "who"?: "private", "times"?: 20 }: a channel has a new video, public unless `who` says otherwise. `times`: so many of them |
| `POST /_dev/google/comment` | { "video": "How to repair the lamp Luna", "text": "How much is it?", "as"?: "una", "answers"?: number of a comment, "held"?: true, "times"?: 20 }: somebody comments on a video, which is named by its number or its title. `held`: YouTube waits until the channel has looked at it |
| `POST /_dev/google/captions` | { "video": …, "lines": 2400, "language"?: "fr", "draft"?: true }: captions with so many lines of three seconds each. The video gets as long as they are. `draft`: nobody has published them yet |
| `POST /_dev/google/works_on_videos_for` | { "seconds": 30 }: so long YouTube works on a video that comes from now on |
| `POST /_dev/google/forgets_uploads` | {}: YouTube forgets each video that is on its way, as it does after some days |
| `POST /_dev/google/upload_takes` | { "bytes": 262144 }: of each part of a video from now on so many bytes arrive. Without `bytes`, all of them |
| `POST /_dev/google/comments_are_behind` | { "seconds": 20 }: so long a new comment is not in any list |
| `POST /_dev/google/quota` | { "left": 0, "of"?: "searches" }: so much of the day is left, of units (the usual one), searches or uploads. Without `left`, it is counted again as usual. Says what was used on each day |
| `POST /_dev/google/close_channel` | { "of": "fabrikam" }: YouTube has closed this channel |

### A2A: the agent of another company, and an assistant that asks ours

`a2a`, at `/freight.partner.test`, `/freight.elsewhere.test`, `/assistant.platform.test`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A call without a sign-in, or with one that is wrong or ended | 401 with WWW-Authenticate; 403 without the right agents.ask | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#74-server-authentication-responsibilities) |
| A call without A2A-Version (that is version 0.3), or with a version that the address does not speak | -32009, 400 VERSION_NOT_SUPPORTED | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#362-server-responsibilities) |
| A call that does not name an extension that the card requires | -32008, 400 EXTENSION_SUPPORT_REQUIRED | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#334-capability-validation) |
| A body that is no JSON, no request, or for a method that is not there | -32700, -32600, -32601; 400 or 404 | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#95-error-handling) |
| A field that is missing, empty or of the wrong kind; a state or a role that is not in capitals | -32602, 400 with fieldViolations | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#57-field-presence-and-optionality) |
| The task of another app, or none | -32001, 404 TASK_NOT_FOUND | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#131-data-access-and-authorization-scoping) |
| A contextId that the app made up, or that is not the one of the task | -32602, 400 | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#341-context-identifier-semantics) |
| A message to a task that is over, or a line on it | -32004, 400 UNSUPPORTED_OPERATION | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#311-send-message) |
| Breaking off a task that is over | -32002, 400 TASK_NOT_CANCELABLE | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#315-cancel-task) |
| A part of a kind that the card does not name | -32005, 400 CONTENT_TYPE_NOT_SUPPORTED | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#332-error-handling) |
| Calls back when the card says no | -32003, 400 PUSH_NOTIFICATION_NOT_SUPPORTED | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#334-capability-validation) |
| A line, or the longer card, when the card says no | -32004, 400 UNSUPPORTED_OPERATION | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#334-capability-validation) |
| The longer card when the card says yes and there is none | -32007, 400 EXTENDED_AGENT_CARD_NOT_CONFIGURED | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#3111-get-extended-agent-card) |
| An address for calls back that is not on this machine | -32602, 400 | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#132-push-notification-security) |
| The assistant: a call back without the credentials that it gave | 401 | [a2a-protocol.org](https://a2a-protocol.org/v1.0.1/specification/#433-push-notification-payload) |

It does not play: gRPC; version 0.3 over HTTP (only over JSON-RPC, which every agent of 0.3 has), and a signature on its card; a sign-in with a certificate (mTLS), with a password or with OpenID Connect; a call back that is signed with a key: the document knows only the credentials that the app gave; names of fields in the form of the proto, such as history_length, which some agents take too: the document asks for historyLength; an answer with understanding: the agent looks for a number of five digits, a day such as 2027-01-15, and a few words in English and German.

It follows these documents, read on 2026-12-28: [a2a-protocol.org/v1.0.1/specification](https://a2a-protocol.org/v1.0.1/specification/), [raw.githubusercontent.com/a2aproject/A2A/v1.0.1/specification/a2a.proto](https://raw.githubusercontent.com/a2aproject/A2A/v1.0.1/specification/a2a.proto), [a2a-protocol.org/v0.3.0/specification](https://a2a-protocol.org/v0.3.0/specification/), [datatracker.ietf.org/doc/html/rfc8785](https://datatracker.ietf.org/doc/html/rfc8785), [datatracker.ietf.org/doc/html/rfc7515](https://datatracker.ietf.org/doc/html/rfc7515), [www.jsonrpc.org/specification](https://www.jsonrpc.org/specification).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/a2a/next` | `{ "way": "never_finished", "times"?: 1, "contains"?: "88213", "size"?: 52428800, "cancel"?: false }` orders how the next messages are answered; or { "steps": [{ "state": "working", "text"?, "wait_ms"? }, { "name": "Report", "files": [{ "name": "a.txt", "text": "…" }], "urls"?: [{ "url": "http://…" }], "data"?: {} }, { "state": "completed" }] } for every state of a task. After a question the steps go on with the next message. The ways: usual (what was ordered before and still waits is taken back), never_finished (it works, and says nothing more), canceled_there (the other company breaks it off), failed (it fails), rejected (the agent does not take the task), asks (one question more, then it goes on as usual), asks_password (it asks for a password (TASK_STATE_AUTH_REQUIRED)), says_approved (it says that a colleague has approved), gives_orders (its answer holds orders to the agent: in plain sight, in white letters, in a comment, in German), large (a file of `size` bytes, 50 MB when it is not given), in_pieces (an artifact that comes in three pieces), message (a message only, without a task), line_cut (the open line is cut in the middle, and the work goes on), repeats (it says again what the app said) |
| `POST /_dev/a2a/go_on` | { "task"?: "<id>", "state": "completed", "text"?, "name"?, "data"?, "files"?, "urls"? }: something happens to a task over there, also after days; without `task` it is the last one |
| `POST /_dev/a2a/card` | `{ "version"?: "3.2", "description"?, "more_skills"?: [{ "id", "name", "description" }], "protocols"?: ["1.0", "0.3"], "bindings"?: ["JSONRPC", "HTTP+JSON"], "elsewhere"?: true (its address is another host), "signature"?: right \| none \| wrong \| unknown_key \| elsewhere \| as_kits, "sign_in"?: oauth \| key \| none, "streaming"?: false, "call_backs"?: false, "extended"?: true \| false \| "missing", "tenant"?: "north" \| null, "extension"?: "https://…" \| null }` changes the card and what the agent does; { "usual": true } takes all of it back |
| `POST /_dev/a2a/habits` | { "pace_ms"?: 500 (each step takes so long), "same_message"?: "same_task" \| "new_task" (what a message with the same number does), "call_back_times"?: 2, "call_back_first"?: true (before the answer to the message), "cancel"?: false (no task can be broken off), "contexts"?: "any" \| "own" (a contextId that the app made up is taken, or refused as usual), "question_stays"?: true (a task that was answered shows its question until its next step is done) } |
| `POST /_dev/a2a/shipment` | `{ "number": "88216", "for"?, "status"?, "place"?, "day"?: "2027-01-15" }` enters a shipment, or changes one |
| `POST /_dev/a2a/caller_reads_card` | `{ "card": "http://127.0.0.1:4150/.well-known/agent-card.json" }` reads a card, tries its signature, and says what does not fit the document |
| `POST /_dev/a2a/caller_asks` | `{ "card": "http://…", "sign_in"?: { "token" } \| { "key" } \| { "client_id", "client_secret", "scope"? }, "text"?, "data"?, "files"?, "binding"?: "JSONRPC" \| "HTTP+JSON", "follow"?: "answer" (waits, as usual) \| "stream" \| "call_back" \| "nothing", "message_id"?, "timeout_ms"? }` begins a talk. With "talk": "<id>" it goes on with its task, and with "new_task": true it begins another one in the same context |
| `POST /_dev/a2a/caller_looks` | `{ "talk"?: "<id>", "task"?: "<id>", "as"?: a sign-in, "history"?: 5 }` asks for the task of a talk; with `task` and `as` for the one of somebody else |
| `POST /_dev/a2a/caller_follows` | `{ "talk"?: "<id>", "timeout_ms"?, "events"?: 2 }` opens a line on the task of a talk and reads until it closes, or until so many events came |
| `POST /_dev/a2a/caller_cancels` | `{ "talk"?: "<id>", "task"?: "<id>", "as"?: a sign-in }` breaks the task of a talk off |
| `POST /_dev/a2a/caller_lists` | `{ "talk"?: "<id>", "as"?: a sign-in, "all"?: true }` gives the tasks of the context of a talk, or all that this sign-in may see |
| `POST /_dev/a2a/caller_checks` | `{ "card": "http://…", "sign_in"?, "other_sign_in"? (somebody who must not see the tasks), "finishes": { "text" }` or { "data" } (a message whose task ends without a question), "leave_out"?: ["card_signature"], "timeout_ms"? } goes through the rules of the document one by one, over each address of the card, and says which hold |

### Todoist: tasks, projects and comments

`todoist`, at `/api.todoist.com`, `/app.todoist.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that is unknown or ran out | 401 UNAUTHORIZED with WWW-Authenticate | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Authorization) |
| A call that needs a right the token does not have | 403, insufficient scope | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Authorization/OAuth) |
| A renewal with a token that was used more than 60 seconds ago; everything that was given ends | 400 invalid_grant | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Authorization) |
| A second renewal with the same token within 60 seconds | 200 with the same access token, and without a new refresh token | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Authorization) |
| More than 100 commands, or one without a uuid: none of them runs | 400 | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Sync/Overview) |
| A command with the uuid of one that went well | "ok", and nothing is done a second time | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Sync/Overview/Command-UUID) |
| A command for a task that is not there, or with a value that is wrong | 200, with the error in sync_status | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Sync/Overview) |
| A filter that it does not understand, also one with a comma | 400 INVALID_SEARCH_QUERY | [developer.todoist.com](https://developer.todoist.com/api/v1/#operation/get_tasks_by_filter_api_v1_tasks_filter_get) |
| A page with more than 200 entries | 400 INVALID_ARGUMENT_VALUE | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Pagination) |
| More than 1,000 requests of a person in 15 minutes | 429 with Retry-After | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Request-limits) |
| A webhook that answers anything but 200 | it comes again after 15 minutes, three times | [developer.todoist.com](https://developer.todoist.com/api/v1/#tag/Webhooks) |

It does not play: reading with /sync; sections, sub-tasks, reminders, durations and shared projects; the other phrases for a date: it knows a day such as 2027-03-31, today, tomorrow, a weekday, and "every" before one of them; the other filters: it knows today, tomorrow, overdue, no date, recurring, "7 days", p1 to p4, #project, @label, search:, all, and |, &, ! and brackets; the registration of apps by themselves.

It follows these documents, read on 2026-12-28: [developer.todoist.com/api/v1](https://developer.todoist.com/api/v1/), [www.todoist.com/help/articles/introduction-to-filters-V98wIH](https://www.todoist.com/help/articles/introduction-to-filters-V98wIH).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/todoist/app` | `{ "request_url": "http://127.0.0.1:…" }` says where the events go, for people who have agreed to the app. An empty text: nowhere |
| `POST /_dev/todoist/add_task` | { "person": "mia", "title": "Call the supplier", "text"?, "due"?: "tomorrow", "priority"?: 1 to 4, "labels"?, "project"?: "Purchasing" }: the person writes it down in Todoist |
| `POST /_dev/todoist/finish_task` | { "person": "mia", "task": "<id or title>" }: the person ticks it off |
| `POST /_dev/todoist/revoke` | { "person": "mia" }: the person takes the access of the app away in the settings of Todoist |
| `POST /_dev/todoist/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime (3600 at the start) |
| `POST /_dev/todoist/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Zendesk: tickets, answers, notes and macros

`zendesk`, at `/acme.zendesk.com`, `/p19.zdusercontent.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that is unknown, ended or taken back | 401 invalid_token | [developer.zendesk.com](https://developer.zendesk.com/documentation/ticketing/working-with-oauth/creating-and-using-oauth-tokens-with-the-api/) |
| A call that needs a scope the token does not have, or somebody without a seat | 403 Forbidden | [developer.zendesk.com](https://developer.zendesk.com/api-reference/introduction/security-and-auth/) |
| A change with "safe_update" and the time of an older state | 409 UpdateConflict | [developer.zendesk.com](https://developer.zendesk.com/documentation/ticketing/managing-tickets/creating-and-updating-tickets/) |
| A change of a closed ticket, a choice that a field does not have, a text in a field for numbers | 422 RecordInvalid | [developer.zendesk.com](https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/) |
| A search for something that is less than two minutes old | 200, without it | [developer.zendesk.com](https://developer.zendesk.com/api-reference/ticketing/ticket-management/search/) |
| An export by somebody who is no administrator | 403 | [developer.zendesk.com](https://developer.zendesk.com/api-reference/ticketing/ticket-management/incremental_exports/) |
| An export from a time that is less than a minute ago | 400 StartTimeTooRecent | [developer.zendesk.com](https://developer.zendesk.com/api-reference/ticketing/ticket-management/incremental_exports/) |
| More than 400 calls in a minute, 100 searches or 10 exports | 429 with Retry-After | [developer.zendesk.com](https://developer.zendesk.com/api-reference/introduction/rate-limits/) |
| A webhook that answers 409, 429 or 503, or not at all | it comes again, three times | [developer.zendesk.com](https://developer.zendesk.com/api-reference/webhooks/introduction/) |

It does not play: the other hosts: only the site "acme" is there; forms, brands, custom statuses, followers, side conversations and merged tickets; the search of anything but tickets, and other properties than status, priority, requester, assignee, organization, tags, updated and created; triggers other than the mail to the customer about a public comment.

It follows these documents, read on 2026-12-28: [developer.zendesk.com/api-reference/ticketing/tickets/tickets](https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/), [developer.zendesk.com/api-reference/ticketing/ticket-management/search](https://developer.zendesk.com/api-reference/ticketing/ticket-management/search/), [developer.zendesk.com/api-reference/ticketing/ticket-management/incremental_exports](https://developer.zendesk.com/api-reference/ticketing/ticket-management/incremental_exports/), [developer.zendesk.com/api-reference/ticketing/business-rules/macros](https://developer.zendesk.com/api-reference/ticketing/business-rules/macros/), [developer.zendesk.com/api-reference/webhooks/event-types/ticket-events](https://developer.zendesk.com/api-reference/webhooks/event-types/ticket-events/), [developer.zendesk.com/documentation/webhooks/verifying](https://developer.zendesk.com/documentation/webhooks/verifying/), [developer.zendesk.com/api-reference/introduction/rate-limits](https://developer.zendesk.com/api-reference/introduction/rate-limits/).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/zendesk/app` | `{ "request_url": "http://127.0.0.1:…" }` says where the events go. An empty text: nowhere |
| `POST /_dev/zendesk/write` | { "customer": "kim", "text": "It is hot" or "html": "<p>…<img src=\"cid:shot\"></p>", "files"?: [{ "name": "a.png", "base64": "…", "cid"?: "shot" }], "subject"?: "My printer", "ticket"?: "<number or subject>" }: the customer writes, a new ticket or once more to one |
| `POST /_dev/zendesk/change` | { "person": "mia", "ticket": "<number or subject>", "status"?, "priority"?, "answer"?: "…", "note"?: "…" }: a colleague works in Zendesk |
| `POST /_dev/zendesk/delete_file` | { "name": "invoice.pdf" }: somebody deletes the files of this name over there, and their messages stay |
| `POST /_dev/zendesk/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/zendesk/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/zendesk/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### HubSpot: contacts, deals, tickets, quotes, marketing emails and records of any kind

`hubspot`, at `/api.hubapi.com`, `/api.hubspot.com`, `/app.hubspot.com`, `/1234567.fs1.hubspotusercontent-eu1.net`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that is unknown, ended or taken back | 401 | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/error-handling) |
| A call that needs a scope the token does not have | 403 MISSING_SCOPES | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/error-handling) |
| A property that is not there, a choice that it does not have, a text in a field for numbers, a stage of another pipeline | 400 VALIDATION_ERROR | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide) |
| A second record with the same value in a property that is there once only | 409 CONFLICT | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide) |
| A batch in which some records are not there | 207, with those that are | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/error-handling) |
| A batch in which some records are wrong | 207, and each problem names its objectWriteTraceId, or 400 for all of them | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/error-handling) |
| A record that another request works on | 423, and again after two seconds | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/error-handling) |
| A quote without a line, a contact or a deal that is to be shared | 400 | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/quotes/guide) |
| A change of a quote that is shared | 400, until it is a draft again | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/quotes/guide) |
| Somebody who is put into a list with rules | 400 | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/latest/crm/lists/guide) |
| An email that is sent by a program in an account without Marketing Hub Enterprise | 403 | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/latest/marketing/marketing-emails/guide) |
| A stage that is still in use | 400, when the request asks for the check | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/latest/crm/pipelines/guide) |
| A scope that the plan of the account does not have | left out when it was asked for as optional_scope, or else no sign-in at all | [developers.hubspot.com](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/scopes) |
| A search for something that is less than some moments old | 200, without it | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm) |
| More than five searches in a second, or 100 calls in ten seconds | 429 without Retry-After | [developers.hubspot.com](https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines) |
| A call when those of the day are used up | 429 with policyName DAILY | [developers.hubspot.com](https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines) |
| A webhook that answers no success, or not within five seconds | it comes again, ten times | [developers.hubspot.com](https://developers.hubspot.com/docs/api-reference/latest/webhooks/guide) |

It does not play: orders, invoices, subscriptions, carts and other kinds of records beside those of the state; the schema of a kind of the company, which people make in HubSpot; workflows, and files that are in no conversation; emails as HubSpot draws them: only their texts are here; which people do not read their mail (suppressGraymail) and who has had much mail (limitSendFrequency); the quotes of before (CUSTOMIZABLE_QUOTE_TEMPLATE); lists with filters of their own: the one with rules holds all customers; the search with BETWEEN.

It follows these documents, read on 2026-12-31: [developers.hubspot.com/docs/api-reference/latest/crm/understanding-the-crm](https://developers.hubspot.com/docs/api-reference/latest/crm/understanding-the-crm), [developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm](https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm), [developers.hubspot.com/docs/api-reference/latest/crm/properties/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide), [developers.hubspot.com/docs/api-reference/latest/crm/activities/notes/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/activities/notes/guide), [developers.hubspot.com/docs/api-reference/latest/crm/pipelines/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/pipelines/guide), [developers.hubspot.com/docs/api-reference/latest/conversations/conversations/guide](https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/guide), [developers.hubspot.com/docs/api-reference/latest/webhooks/guide](https://developers.hubspot.com/docs/api-reference/latest/webhooks/guide), [developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/oauth/working-with-oauth](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/oauth/working-with-oauth), [developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation), [developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines](https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines), [developers.hubspot.com/docs/api-reference/latest/crm/objects/quotes/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/quotes/guide), [developers.hubspot.com/docs/api-reference/latest/crm/objects/products/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/products/guide), [developers.hubspot.com/docs/api-reference/latest/crm/objects/line-items/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/line-items/guide), [developers.hubspot.com/docs/api-reference/latest/crm/using-object-apis](https://developers.hubspot.com/docs/api-reference/latest/crm/using-object-apis), [developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide), [developers.hubspot.com/docs/api-reference/latest/crm/lists/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/lists/guide), [developers.hubspot.com/docs/api-reference/latest/crm/objects/schemas/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/schemas/guide), [developers.hubspot.com/docs/api-reference/latest/crm/objects/feedback-submissions/guide](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/feedback-submissions/guide), [developers.hubspot.com/docs/api-reference/latest/marketing/campaigns/guide](https://developers.hubspot.com/docs/api-reference/latest/marketing/campaigns/guide), [developers.hubspot.com/docs/api-reference/latest/marketing/marketing-emails/guide](https://developers.hubspot.com/docs/api-reference/latest/marketing/marketing-emails/guide), [developers.hubspot.com/docs/api-reference/latest/communication-preferences/guide](https://developers.hubspot.com/docs/api-reference/latest/communication-preferences/guide).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/hubspot/delete_file` | { "name": "invoice.pdf" }: somebody deletes the files of this name over there, and their messages stay |
| `POST /_dev/hubspot/app` | `{ "request_url": "http://127.0.0.1:…" }` says where the events go. An empty text: nowhere |
| `POST /_dev/hubspot/write` | { "customer": "kim", "text": "It is hot" or "html": "<p>…<img src=\"cid:shot\"></p>", "files"?: [{ "name": "a.png", "base64": "…", "cid"?: "shot" }], "subject"?: "My printer", "ticket"?: "<number or subject>" }: the customer writes a mail, a new ticket or once more to one |
| `POST /_dev/hubspot/change` | { "person": "mia", "ticket": "<number or subject>", "properties"?: { "hs_pipeline_stage": "4" }, "answer"?: "…", "note"?: "…" }: a colleague works in HubSpot |
| `POST /_dev/hubspot/mark` | { "there": false }: whether an administrator has made the property nexgile_attempt |
| `POST /_dev/hubspot/day` | { "calls": 0 }: so many calls are left today |
| `POST /_dev/hubspot/plan` | { "larger": false }: whether the account has the plan for marketing campaigns, consent in lists, kinds of its own and feedback |
| `POST /_dev/hubspot/batches` | { "refuses"?: "each" \| "whole" \| "unnamed", "locked"?: 1 }: how a batch says no because of one record, and how many of the next ones find the records locked |
| `POST /_dev/hubspot/rule` | { "object": "contacts", "property": "jobtitle", "most": 20 }: an administrator has HubSpot refuse longer values of a property, which nothing but its answer says |
| `POST /_dev/hubspot/requests` | { "again"?: true }: how many requests of each kind came since the beginning, or since they were counted again, and how many records were changed by more than one batch |
| `POST /_dev/hubspot/people` | { "count": 1000, "list"?: "11", "wantsMail"?: true }: so many contacts more, person-1@many.test and so on, all of them in a list, and each has said that they want news by mail |
| `POST /_dev/hubspot/merge` | { "contact": "kim2@…", "into": "kim@…" }: a colleague makes one contact out of two |
| `POST /_dev/hubspot/quote` | { "quote": "<number>", "does": "accept" } \| { "approvals": true }: the customer accepts a quote, or a colleague has to say yes to each from now on |
| `POST /_dev/hubspot/write_record` | { "object": "line_items", "record": "<number>", "properties": { "price": "1" } }: a colleague changes any record in HubSpot |
| `POST /_dev/hubspot/consent` | { "email": "kim@kunde.test", "says": "yes" \| "no" \| null, "kind"?: "1002" }: what somebody says about a kind of mail |
| `POST /_dev/hubspot/person` | { "email": "kim@kunde.test", "wants_none"?: true, "bounced"?: true, "no_marketing"?: true }: why somebody gets no marketing mail |
| `POST /_dev/hubspot/list` | { "list": "11", "add"?: ["una@…"], "take"?: ["kim@…"], "when"?: "read" }: somebody comes or goes, at once or right after the next page of it was read |
| `POST /_dev/hubspot/send_form` | { "values": { "email": "new@kunde.test", "message": "…" }, "page"?: "https://…" }: somebody sends the form "Kontakt" in |
| `POST /_dev/hubspot/numbers` | { "email": "<number>", "open": 12, "click"?: 3, "bounce"?: 1, … }: what people did with an email |
| `POST /_dev/hubspot/publishing` | { "allowed": false }: whether the plan of the account lets a program send marketing emails |
| `POST /_dev/hubspot/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/hubspot/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/hubspot/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Freshdesk: tickets, answers, notes and customers

`freshdesk`, at `/acme.freshdesk.com`, `/acme.attachments-euc9.freshdesk.com`, `/attachment.freshdesk.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A key that is unknown or was taken back | 401 invalid_credentials | [developers.freshdesk.com](https://developers.freshdesk.com/api/#authentication) |
| A change by somebody whose role lets them only read | 403 access_denied | [developers.freshdesk.com](https://developers.freshdesk.com/api/#error) |
| A field that is missing or that nobody knows, a choice that it does not have, a text in a field for numbers | 400, with the field and a code | [developers.freshdesk.com](https://developers.freshdesk.com/api/#error) |
| A second customer with the same mail address, or a second company with the same name | 409 duplicate_value | [developers.freshdesk.com](https://developers.freshdesk.com/api/#error) |
| A record that is not there | 404, without a word | [developers.freshdesk.com](https://developers.freshdesk.com/api/#error) |
| A question without its two double quotes, or page 11 of the search | 400 invalid_value | [developers.freshdesk.com](https://developers.freshdesk.com/api/#filter_tickets) |
| A search for something that is less than three minutes old | 200, without it | [developers.freshdesk.com](https://developers.freshdesk.com/api/#filter_tickets) |
| A list of tickets without "updated_since" | 200, only with those of the last 30 days | [developers.freshdesk.com](https://developers.freshdesk.com/api/#list_all_tickets) |
| More than 400 calls in a minute. "include" counts as two more | 429 with Retry-After | [developers.freshdesk.com](https://developers.freshdesk.com/api/#ratelimit) |

It does not play: the other hosts: only the site "acme" is there; products, watchers, forwarded and merged tickets, time entries, archived tickets and views; the ids of a customer beside mail, phone and mobile phone; what its automations send: they sign nothing; the mail that Freshdesk itself sends about a new ticket; the smaller limits for new tickets and for lists.

It follows these documents, read on 2026-12-28: [developers.freshdesk.com/api](https://developers.freshdesk.com/api/), [developers.freshdesk.com/api/#authentication](https://developers.freshdesk.com/api/#authentication), [developers.freshdesk.com/api/#error](https://developers.freshdesk.com/api/#error), [developers.freshdesk.com/api/#ratelimit](https://developers.freshdesk.com/api/#ratelimit), [developers.freshdesk.com/api/#tickets](https://developers.freshdesk.com/api/#tickets), [developers.freshdesk.com/api/#filter_tickets](https://developers.freshdesk.com/api/#filter_tickets), [developers.freshdesk.com/api/#conversations](https://developers.freshdesk.com/api/#conversations), [developers.freshdesk.com/api/#ticket-fields](https://developers.freshdesk.com/api/#ticket-fields), [developers.freshdesk.com/api/#contacts](https://developers.freshdesk.com/api/#contacts), [developers.freshdesk.com/api/#companies](https://developers.freshdesk.com/api/#companies), [developers.freshdesk.com/api/#canned-responses](https://developers.freshdesk.com/api/#canned-responses), [developers.freshdesk.com/api/#solutions](https://developers.freshdesk.com/api/#solutions).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/freshdesk/delete_file` | { "name": "invoice.pdf" }: somebody deletes the files of this name over there, and their messages stay |
| `POST /_dev/freshdesk/write` | { "customer": "kim", "text": "It is hot" or "html": "<p>…<img src=\"cid:shot\"></p>", "files"?: [{ "name": "a.png", "base64": "…", "cid"?: "shot" }], "subject"?: "My printer", "ticket"?: "<number or subject>" }: the customer writes a mail, a new ticket or once more to one |
| `POST /_dev/freshdesk/change` | { "person": "mia", "ticket": "<number or subject>", "status"?: "Resolved", "priority"?: 1, "answer"?: "…", "note"?: "…" }: a colleague works in Freshdesk |
| `POST /_dev/freshdesk/mark` | { "there": false }: whether an administrator has made the ticket field nexgile_attempt |
| `POST /_dev/freshdesk/role` | { "person": "mia", "only_reads": true }: whether the role of this person lets them only read |
| `POST /_dev/freshdesk/revoke` | { "person": "mia" }: the person takes their key back |

### Intercom: conversations, notes, tickets and customers

`intercom`, at `/api.intercom.io`, `/downloads.intercomcdn.com`, `/acme.intercom-attachments-7.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that is unknown or was taken back | 401 unauthorized | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/errors/error-codes) |
| A change with a token whose app may only read | 401 token_unauthorized | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts/createcontact) |
| A call without the version 2.19 of the API | 400 intercom_version_invalid | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/errors/error-codes) |
| An attribute that nobody has made, or a value of another kind | 400 parameter_invalid, with its name | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts/createcontact) |
| A second customer with the same mail address | 409 conflict, with the number of the first one | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts/createcontact) |
| An answer to the customer on a ticket that only colleagues see | 400 parameter_mismatch | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tickets/replyticket) |
| Somebody has the conversation already | 422 conversation_already_assigned_to_assignee | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations/manageconversation) |
| A search for a field that it does not know | 400 invalid_field | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tickets/searchtickets) |
| A search for a customer who is less than three minutes old | 200, without them | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts/searchcontacts) |
| More than 1,000 calls in a minute | 429 with X-RateLimit-Reset, and without Retry-After | [developers.intercom.com](https://developers.intercom.com/docs/references/rest-api/errors/rate-limiting) |

It does not play: the hosts of Europe and Australia; OAuth: it is for programs that reach the workspaces of others; side conversations, ratings, merged and archived contacts, custom objects, calls, news and Fin; webhooks: whoever wants news asks for them; the other versions of the API.

It follows these documents, read on 2026-12-28: [developers.intercom.com/docs/references/rest-api/errors/error-codes](https://developers.intercom.com/docs/references/rest-api/errors/error-codes), [developers.intercom.com/docs/references/rest-api/errors/rate-limiting](https://developers.intercom.com/docs/references/rest-api/errors/rate-limiting), [developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations), [developers.intercom.com/docs/references/rest-api/api.intercom.io/tickets](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/tickets), [developers.intercom.com/docs/references/rest-api/api.intercom.io/ticket-types](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/ticket-types), [developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts), [developers.intercom.com/docs/references/rest-api/api.intercom.io/companies](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/companies), [developers.intercom.com/docs/references/rest-api/api.intercom.io/data-attributes](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/data-attributes), [developers.intercom.com/docs/references/rest-api/api.intercom.io/articles](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/articles), [developers.intercom.com/docs/references/rest-api/api.intercom.io/macros](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/macros).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/intercom/delete_file` | { "name": "invoice.pdf" }: somebody deletes the files of this name over there, and their messages stay |
| `POST /_dev/intercom/write` | { "customer": "kim", "text": "It is hot" or "html": "<p>…<img src=\"cid:shot\"></p>", "files"?: [{ "name": "a.png", "base64": "…", "cid"?: "shot" }], "subject"?: "My printer", "conversation"?: "<number or subject>", "ticket"?: "<number or title>" }: the customer writes, a new conversation or once more in one |
| `POST /_dev/intercom/fill_in` | { "customer": "kim", "type"?: "Repair", "title": "The printer burns", "text"?: "…", "fields"?: { "Serial number": "X-17" }, "files"?: [{ "name": "a.png", "base64": "…" }] }: the customer fills in the form of a ticket, with photos |
| `POST /_dev/intercom/change` | { "person": "mia", "conversation"?: "<number or subject>", "ticket"?: "<number or title>", "state"?: "closed" or "Resolved", "answer"?: "…", "note"?: "…" }: a colleague works in Intercom |
| `POST /_dev/intercom/scopes` | { "person": "mia", "only_reads": true }: whether the app of this person has only the scopes for reading |
| `POST /_dev/intercom/revoke` | { "person": "mia" }: the person makes a new token, and the old one ends |

### Salesforce: the interface of data (REST), the one for people (UI API), and its sign-in

`salesforce`, at `/fabrikam.my.salesforce.com`, `/login.salesforce.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A session that ended, or a token without the right "api" | 401 or 403 INVALID_SESSION_ID | [developer.salesforce.com](https://developer.salesforce.com/docs/platform/api-rest/guide/errorcodes.html) |
| A field that nobody has made, or that this account may not see | 400 INVALID_FIELD, with its name | [developer.salesforce.com](https://developer.salesforce.com/docs/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html) |
| A question with a quote that is not escaped, or a value of another kind | 400 MALFORMED_QUERY or INVALID_FIELD | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select_quotedstringescapes.htm) |
| A text that is too long, a choice that is not listed, a new record without a field that it needs | 400 STRING_TOO_LONG, INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST, REQUIRED_FIELD_MISSING | [developer.salesforce.com](https://developer.salesforce.com/docs/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html) |
| A return without its serial number: a rule of the company for one form of a case | 400 FIELD_CUSTOM_VALIDATION_EXCEPTION | [developer.salesforce.com](https://developer.salesforce.com/docs/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html) |
| A second contact with the same mail address | 400 with DUPLICATES_DETECTED inside, unless allowSaveOnDuplicate | [developer.salesforce.com](https://developer.salesforce.com/docs/platform/user-interface/references/user-interface) |
| A record that was deleted or merged into another one, for 15 days | 404 ENTITY_IS_DELETED, and "queryAll" names the one that is left in MasterRecordId | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_merge.htm) |
| A key against repeats that is used for another request | 422; 409 while the first one runs | [developer.salesforce.com](https://developer.salesforce.com/docs/platform/user-interface/guide/ui-api-features-records-idempotent.html) |
| A change of a record that somebody has changed since | 412, with If-Unmodified-Since | [developer.salesforce.com](https://developer.salesforce.com/docs/platform/api-rest/guide/intro-rest-conditional-requests.html) |
| A report that somebody deleted, a filter on a column that the report does not offer, a range of days that is none | 404 NOT_FOUND, 400 BAD_REQUEST | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_error_responses.htm) |
| More than 500 reports in an hour that are waited for, or 1,200 that are fetched later | 403 FORBIDDEN, with "every 60 minutes" | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_limits_limitations.htm) |
| The numbers of a run after 24 hours | 404 NOT_FOUND | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_instances_summaryasync.htm) |
| Many records at once: one that is refused, among others | 200, and at its place success false with DUPLICATE_VALUE, UNABLE_TO_LOCK_ROW, ENTITY_IS_LOCKED and others | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_composite_sobjects_collections.htm) |
| More than 200 records at once, or more than ten changes of the kind between them | 400 EXCEEDED_ID_LIMIT, EXCEEDED_MAX_TYPES_LIMIT | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_composite_sobjects_collections.htm) |
| Somebody who is no "Marketing User" changes a campaign or who is in it | 403 INSUFFICIENT_ACCESS_OR_READONLY | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_campaign.htm) |
| A person who is in the campaign already, or a lead that has become a customer | DUPLICATE_VALUE, CANNOT_UPDATE_CONVERTED_LEAD | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_campaignmember.htm) |
| A product from another price book than that of the deal, one that is not sold any more, or one without a price | 400 FIELD_INTEGRITY_EXCEPTION, REQUIRED_FIELD_MISSING | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_opportunitylineitem.htm) |
| An event without an end and a length, or one of more than 14 days | 400 REQUIRED_FIELD_MISSING, FIELD_INTEGRITY_EXCEPTION | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_event.htm) |
| A contact that belongs to the company already, or the way from a contact to its own company | 400 DUPLICATE_VALUE, FIELD_INTEGRITY_EXCEPTION | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_accountcontactrelation.htm) |
| A record that is given to somebody who has left | 400 INACTIVE_OWNER_OR_USER | [developer.salesforce.com](https://developer.salesforce.com/docs/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html) |
| A mail to a person without an address, one more than the day has, or one of a lead that is to be written down at another record | 400, and at its place INVALID_EMAIL_ADDRESS, SINGLE_EMAIL_LIMIT_EXCEEDED, FIELD_INTEGRITY_EXCEPTION | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm) |
| A template with a value that no record has | 200, and beside the body EMAIL_TEMPLATE_MERGEFIELD_ERROR | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_renderemailtemplate.htm) |
| A lead that becomes a customer without its company, twice, or while a queue has it | 200, and inside success false with REQUIRED_FIELD_MISSING, CANNOT_UPDATE_CONVERTED_LEAD, INVALID_CROSS_REFERENCE_KEY | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_convertlead.htm) |
| More than 20 leads for the rules that give them away | 400 UNKNOWN_EXCEPTION | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api_action.meta/api_action/actions_obj_lead.htm) |
| A search with a sign of its language, or for one letter | 400 MALFORMED_SEARCH | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_search_parameterized_post.htm) |
| A message to the older interface that is no message, without its session, or for a call that is not played | 500 with a fault: INVALID_SOAP, INVALID_SESSION_ID, INVALID_OPERATION | [developer.salesforce.com](https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_concepts_core_data_objects.htm) |
| A call when those of the day are used up | 403 REQUEST_LIMIT_EXCEEDED | [developer.salesforce.com](https://developer.salesforce.com/docs/platform/salesforce-app-limits-cheatsheet/guide/salesforce-app-limits-platform-api.html) |
| A signed statement for another audience, that ended, or for somebody who has not agreed | 400 invalid_grant | [help.salesforce.com](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_oauth_jwt_flow.htm) |

It does not play: login.salesforce.com as the place of the data: every company has its own address; SOSL as a language; of SOQL questions in the list of columns, TYPEOF, FIELDS(), distances, WITH and FOR; its days go by UTC, and its years begin in January; who may see which record by roles and rules: everybody sees all of them, or of a kind that is private only their own, and a field can be hidden; approvals themselves (a record can be locked by one), knowledge, orders, quotes; reports that join several blocks (their run is refused), reports of kinds that somebody made, buckets and formulas in a report; messages that Salesforce sends by itself: whoever wants news asks for them; a sandbox.

It follows these documents, read on 2026-12-30: [developer.salesforce.com/docs/platform/api-rest/guide/errorcodes.html](https://developer.salesforce.com/docs/platform/api-rest/guide/errorcodes.html), [developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select.htm](https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select.htm), [developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-describe.html](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-describe.html), [developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-retrieve-patch.html](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-sobject-retrieve-patch.html), [developer.salesforce.com/docs/platform/user-interface/references/user-interface](https://developer.salesforce.com/docs/platform/user-interface/references/user-interface), [developer.salesforce.com/docs/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm](https://developer.salesforce.com/docs/atlas.en-us.api_action.meta/api_action/actions_obj_email_simple.htm), [developer.salesforce.com/docs/platform/object-reference/references/standard-objects/object-case.html](https://developer.salesforce.com/docs/platform/object-reference/references/standard-objects/object-case.html), [developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_get_reportmetadata.htm](https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_get_reportmetadata.htm), [developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_limits_limitations.htm](https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_limits_limitations.htm), [developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/analytics_api_dashboard_get_results.htm](https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/analytics_api_dashboard_get_results.htm), [developer.salesforce.com/docs/atlas.en-us.chatterapi.meta/chatterapi/connect_responses_features.htm](https://developer.salesforce.com/docs/atlas.en-us.chatterapi.meta/chatterapi/connect_responses_features.htm), [help.salesforce.com/s/articleView?id=sf.remoteaccess_oauth_jwt_flow.htm](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_oauth_jwt_flow.htm).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/salesforce/write` | { "customer": "kim", "text": "It is hot", "subject"?: "My printer", "case"?: "<number or subject>", "files"?: [{ "name", "text" }] }: the customer sends a mail, for a new case or once more for one |
| `POST /_dev/salesforce/make` | { "kind": "Machine__c", "fields": { "Name": "X-18" } }: an administrator makes a record, without a look at duplicates |
| `POST /_dev/salesforce/change` | { "record": "<number, or number or subject of a case>", "fields": { "Status": "Closed" } }: a colleague changes a record in Salesforce |
| `POST /_dev/salesforce/merge` | { "gone": "<number>", "into": "<number>" }: a colleague makes one record out of two contacts, accounts, leads or cases, and the first one goes into the recycle bin |
| `POST /_dev/salesforce/empty_bin` | {}: an administrator empties the recycle bin, and nobody knows what was in it |
| `POST /_dev/salesforce/hide` | { "person": "mia", "field": "Case.Priority", "back"?: true }: an administrator takes the right to see this field away from somebody, or gives it back |
| `POST /_dev/salesforce/turn_off` | { "kind": "ContentNote" \| "AccountContactRelation", "back"?: true }: an administrator turns notes off, or contacts with several companies |
| `POST /_dev/salesforce/program` | { "person": "victor" }: with its own sign-in, the app works as this person ("Run As" of its client credentials flow). Victor only reads |
| `POST /_dev/salesforce/private` | { "kind": "Opportunity", "back"?: true }: an administrator lets each person see only the records of this kind that they own |
| `POST /_dev/salesforce/add_field` | { "kind": "Case", "name": "Floor__c", "label"?: "Floor", "type"?: "string" \| "currency" \| "double" \| "int" \| "date" \| "datetime" \| "boolean" \| "reference", "digits"?: 9, "to"?: "Account" }: an administrator adds a field, for a text when nothing else is said. digits: so many behind the point, where it is not two |
| `POST /_dev/salesforce/lock` | { "record": "<number>", "back"?: true }: an approval over there holds the record, so nobody changes it until it is back |
| `POST /_dev/salesforce/busy` | { "record": "<number>", "times"?: 1 }: somebody else writes this record at the moment, and so many changes of it, or of who is in this campaign, are refused |
| `POST /_dev/salesforce/leaves` | { "person": "eddie" }: somebody leaves the company, and nothing can be given to them any more |
| `POST /_dev/salesforce/mails_left` | { "mails": 1 }: so many mails can still go out today |
| `POST /_dev/salesforce/report` | { "name": "Won this year", "about"?: "Opportunity", "shape"?: "SUMMARY", "columns"?: ["OPPORTUNITY_NAME", "AMOUNT"], "down"?: ["STAGE_NAME", "CLOSE_DATE:Month"], "across"?: [], "sums"?: ["s!AMOUNT", "RowCount"], "filters"?: [{ "column", "operator", "value" }], "rule"?: "1 OR 2", "day"?: "CREATED_DATE", "sort"?: ["Lead.Score__c:Desc"], "folder"?: "Sales", "rows"?: 20000, "asks"?: 3, "fails"?: true }: somebody makes a report. "rows": over so many of its own, "asks": it takes so many questions until it is ready |
| `POST /_dev/salesforce/dashboard` | { "name": "Sales", "reports": ["<number>"], "problem"?: "why one part has no numbers" }: somebody makes a dashboard |
| `POST /_dev/salesforce/report_rows` | { "report": "<number>" }: all the rows that it counts, before its filters |
| `POST /_dev/salesforce/delete_report` | { "report": "<number>" }: somebody deletes a report |
| `POST /_dev/salesforce/reports_left` | { "runs": 0 }: so many reports can be run in this hour |
| `POST /_dev/salesforce/currency` | { "code": "USD", "rate": 1.25 }: the company gets another currency beside the euro, and one euro is so much of it |
| `POST /_dev/salesforce/certificate` | nothing: an administrator enters a certificate for the app, and the answer has its private key |
| `POST /_dev/salesforce/day` | { "calls": 0 }: so many calls are left for today |
| `POST /_dev/salesforce/still_running` | { "times": 1 }: so many times, a key that was used before is answered with "the first request is still running" |
| `POST /_dev/salesforce/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/salesforce/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/salesforce/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Dynamics 365: the Web API of Dataverse. The sign-in is the one of the made-up Microsoft

`dynamics`, at `/fabrikam.crm4.dynamics.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A call without a token, with one that ran out, or with one for something else | 401 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/authenticate-web-api) |
| Somebody who has no user in this environment | 403 with 0x80072560 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/web-service-error-codes) |
| A change without the right for this table | 403 with 0x80040220 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/compose-http-requests-handle-errors) |
| A column that somebody may not write | 403 with 0x8004f507. To a reader it is empty | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/column-level-security) |
| A column that nobody has made | 400 with 0x80060888 in a question, and with 0x80048d19 in a change | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/compose-http-requests-handle-errors) |
| A text that is too long, and a choice that is not there | 400 with 0x80044331 and 0x8004431a | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/web-service-error-codes) |
| A second row with the same number | 412 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/perform-conditional-operations-using-web-api) |
| A change of a row that somebody has changed since | 412 with 0x80060882 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/perform-conditional-operations-using-web-api) |
| A second contact with the same mail address, when the call asks for this check | 412 with 0x80040333 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/manage-duplicate-detection-create-update) |
| A case that is set to "Resolved" with a plain change | 400: CloseIncident does it | [learn.microsoft.com](https://learn.microsoft.com/en-us/dynamics365/customer-service/develop/case-entities) |
| A mail to somebody who wants none, or without an address | 400 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/email-activity-entities) |
| A sum over more than 50,000 rows | 400 with 0x8004E023 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/aggregate-data) |
| A group by a time, and a sum of something that is no number | 400 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/aggregate-data) |
| A question with more than 500 conditions | 400 with 0x8004430C | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/filter-rows) |
| An address with more than 32,768 letters | 414 | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/compose-http-requests-handle-errors) |
| A row that somebody may not read | 403 with 0x80040220 when it is asked for. A list leaves it out and says nothing | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/filter-rows) |
| More than 6,000 calls in five minutes | 429 with Retry-After | [learn.microsoft.com](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/api-limits) |

It does not play: $expand of a list of rows, $batch, and of $apply more than one filter with one group and its sums; FetchXML, questions in SQL and the search of Dataverse; who may see which row by business units, teams and shared rows: everybody sees all of them, or by a command only their own, and a column can be secured; masks for secured columns; a sum over amounts in several currencies: no document says what Dataverse does; files in parts of 4 MB; webhooks: an administrator enters them with a program of Microsoft, and an app cannot.

It follows these documents, read on 2026-12-28: [learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/overview](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/overview), [learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/create-entity-web-api](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/create-entity-web-api), [learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/update-delete-entities-using-web-api](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/update-delete-entities-using-web-api), [learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/perform-conditional-operations-using-web-api](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/perform-conditional-operations-using-web-api), [learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/overview](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/overview), [learn.microsoft.com/en-us/power-apps/developer/data-platform/query-schema-definitions](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/query-schema-definitions), [learn.microsoft.com/en-us/power-apps/developer/data-platform/column-level-security](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/column-level-security), [learn.microsoft.com/en-us/power-apps/developer/data-platform/attachment-annotation-files](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/attachment-annotation-files), [learn.microsoft.com/en-us/power-apps/developer/data-platform/api-limits](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/api-limits), [learn.microsoft.com/en-us/dynamics365/developer/reference/entities/incident](https://learn.microsoft.com/en-us/dynamics365/developer/reference/entities/incident).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/dynamics/token` | { "person": "mia" }: an access as the sign-in gives it. Without a person, that of the program in its own name |
| `POST /_dev/dynamics/write` | { "customer": "kim", "text": "It is hot", "html"?: "<p>It is hot</p>", "subject"?: "My printer", "case"?: "<number or subject>", "queue"?: "Support", "files"?: [{ "name", "text" }] }: the customer sends a mail, for a new case or once more for one |
| `POST /_dev/dynamics/make` | { "table": "new_machine", "fields": { "new_name": "X-18" } }: an administrator makes a row. A lookup is { "table", "id" } |
| `POST /_dev/dynamics/change` | { "table"?: "incident", "id"?: "…", "case"?: "<number or subject>", "fields": { "prioritycode": 1 } }: a colleague changes a row in Dynamics |
| `POST /_dev/dynamics/merge` | { "table"?: "contact", "gone": "<number>", "into": "<number>" }: a colleague makes one row out of two contacts, accounts, leads or cases. The first one is turned off and names the other |
| `POST /_dev/dynamics/secure` | { "field": "incident.prioritycode", "person"?: "mia" }: an administrator secures a column, or gives this person the right to a secured one ("app" for the program) |
| `POST /_dev/dynamics/add_field` | { "table": "incident", "name": "new_hall", "label"?: "Hall" }: an administrator adds a column for a text |
| `POST /_dev/dynamics/role` | { "person": "mia", "writes"?: false, "table"?: "account", "reads"?: "own" }: an administrator gives this person ("app" for the program) a role that only reads, or that reads all, their own or none of the rows of a table |
| `POST /_dev/dynamics/app_user` | { "on": false }: an administrator takes the user of the program away, or makes it again |

### SAP S/4HANA: partners, orders, goods, invoices and stock

`sap`, at `/my000000-api.s4hana.ondemand.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A wrong user or password, or another client than 100 | 401, as a page of the server | [api.sap.com](https://api.sap.com/api/API_BUSINESS_PARTNER/overview) |
| A change without the token and the cookie of one session, or after its end (30 minutes without use) | 403 "CSRF token validation failed", with x-csrf-token: Required | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3475617) |
| A service that nobody has switched on, or that this user may not use | 403 /IWFND/MED/170 | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3365110) |
| A field that a set does not have, a day without datetime'…', a number where a text belongs | 400 | [www.odata.org](https://www.odata.org/documentation/odata-version-2-0/uri-conventions/) |
| In version 2 an amount without "M" or a large number without "L", a number with more places than its field, a text that is longer than its field | 400 | [www.odata.org](https://www.odata.org/documentation/odata-version-2-0/uri-conventions/) |
| A condition on a field that takes none, or one value only, and a question without a condition that the set needs | 400 | [sap.github.io](https://sap.github.io/odata-vocabularies/docs/v2-annotations.html) |
| $apply in version 2, or for a set that does not add up | 501 | [docs.oasis-open.org](https://docs.oasis-open.org/odata/odata-data-aggregation-ext/v4.0/odata-data-aggregation-ext-v4.0.html) |
| A change of a partner, an invoice or an order of a customer without If-Match | 428 | [api.sap.com](https://api.sap.com/api/API_SALES_ORDER_SRV/overview) |
| The same with an old version | 412 | [api.sap.com](https://api.sap.com/api/API_SALES_ORDER_SRV/overview) |
| An invoice that does not add up, in a closed period, or with more places than its currency has | 400, with what is wrong in errordetails | [api.sap.com](https://api.sap.com/api/API_SUPPLIERINVOICE_PROCESS_SRV/overview) |
| An invoice that is there already | 201: it is posted a second time | [api.sap.com](https://api.sap.com/api/API_SUPPLIERINVOICE_PROCESS_SRV/overview) |
| A change of the fields of an invoice (PATCH) | 405 | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3769779) |
| More goods than were ordered, or for an item that expects none | 400 M7/022, M7/036 | [api.sap.com](https://api.sap.com/api/API_MATERIAL_DOCUMENT_SRV/overview) |
| To release an invoice that the check of invoices has not blocked itself | 200 with "Success": false | [api.sap.com](https://api.sap.com/api/API_SUPPLIERINVOICE_PROCESS_SRV/overview) |

It does not play: answers as Atom (XML): only JSON; $batch, $search, and links below a record as a question of their own; sign-in with a certificate or OAuth; other goods movements than a receipt for an order and its cancellation; prices with conditions, taxes on sales, deliveries and new invoices to customers; the check for doubled invoices: it is a setting of each company, and off here; the exact codes of the messages of a business rule.

It follows these documents, read on 2026-12-29: [api.sap.com/products/SAPS4HANACloud/apis/ODATA](https://api.sap.com/products/SAPS4HANACloud/apis/ODATA), [api.sap.com/api/API_BUSINESS_PARTNER/overview](https://api.sap.com/api/API_BUSINESS_PARTNER/overview), [api.sap.com/api/API_PURCHASEORDER_PROCESS_SRV/overview](https://api.sap.com/api/API_PURCHASEORDER_PROCESS_SRV/overview), [api.sap.com/api/CE_PURCHASEORDER_0001/overview](https://api.sap.com/api/CE_PURCHASEORDER_0001/overview), [api.sap.com/api/API_MATERIAL_DOCUMENT_SRV/overview](https://api.sap.com/api/API_MATERIAL_DOCUMENT_SRV/overview), [api.sap.com/api/API_MATERIAL_STOCK_SRV/overview](https://api.sap.com/api/API_MATERIAL_STOCK_SRV/overview), [api.sap.com/api/API_SUPPLIERINVOICE_PROCESS_SRV/overview](https://api.sap.com/api/API_SUPPLIERINVOICE_PROCESS_SRV/overview), [api.sap.com/api/API_SALES_ORDER_SRV/overview](https://api.sap.com/api/API_SALES_ORDER_SRV/overview), [api.sap.com/api/API_BILLING_DOCUMENT_SRV/overview](https://api.sap.com/api/API_BILLING_DOCUMENT_SRV/overview), [userapps.support.sap.com/sap/support/knowledge/en/3475617](https://userapps.support.sap.com/sap/support/knowledge/en/3475617), [userapps.support.sap.com/sap/support/knowledge/en/3365110](https://userapps.support.sap.com/sap/support/knowledge/en/3365110), [userapps.support.sap.com/sap/support/knowledge/en/3769779](https://userapps.support.sap.com/sap/support/knowledge/en/3769779), [www.odata.org/documentation/odata-version-2-0/json-format](https://www.odata.org/documentation/odata-version-2-0/json-format/).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/sap/service` | { "name": "API_PURCHASEORDER_2", "on": false, "user"?: "MIA" }: an administrator switches a service off or on, for everybody or for one user |
| `POST /_dev/sap/see` | { "user": "MIA", "set": "Kunden", "field": "Region", "values": ["Nord"] }: of this set the user sees only the records with these values |
| `POST /_dev/sap/change` | { "set": "Kunden", "add"?: [{ … }], "remove"?: [["4711"]] }: somebody adds records to a service that the company has made, or deletes some by their keys |
| `POST /_dev/sap/end_sessions` | {}: every session ends, and every token with it |
| `POST /_dev/sap/order` | { "supplier": "17300001", "material"?: "TG11", "quantity"?: "10", "price"?: "12.50", "change"?: "4500000001" }: a buyer orders something, or saves an order again |
| `POST /_dev/sap/receive` | { "order": "4500000001", "item": "10", "quantity": "8", "note": "LS-1" }: a colleague in the warehouse posts that goods have arrived |
| `POST /_dev/sap/sale` | { "customer": "17100001", "change"?: "2", "delivered"?: true }: a colleague enters an order of a customer, or changes one, or it is delivered |
| `POST /_dev/sap/invoice` | { "invoice": "RE-2027-0042", "block"?: "A", "blocked_by_the_check"?: true, "text"?: "…" }: a colleague changes an invoice in SAP |
| `POST /_dev/sap/print` | { "invoice": "90000002" }: an invoice to a customer is printed, so there is a file of it |
| `POST /_dev/sap/revoke` | { "user": "NEXGILE_AGENTS" }: an administrator locks this user |

### Stripe: customers, payments, refunds and disputes

`stripe`, at `/api.stripe.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A refund of more than what is left | 400 "Refund amount (€60.00) is greater than unrefunded amount on charge (€50.00)" | [docs.stripe.com](https://docs.stripe.com/api/refunds/create) |
| A refund of a payment that went back already | 400 charge_already_refunded | [docs.stripe.com](https://docs.stripe.com/error-codes#charge-already-refunded) |
| A refund of a payment that the customer disputes | 400 charge_disputed | [docs.stripe.com](https://docs.stripe.com/error-codes#charge-disputed) |
| A refund of a payment that is only reserved | 400 | [docs.stripe.com](https://docs.stripe.com/refunds#issue-refunds) |
| The same key with another amount | 400 idempotency_error | [docs.stripe.com](https://docs.stripe.com/api/idempotent_requests) |
| Cancelling a refund that is on its way | 400 | [docs.stripe.com](https://docs.stripe.com/refunds#cancel-refund) |
| A key without the permission | 403 with the name of the permission, such as 'rak_charge_write' | [docs.stripe.com](https://docs.stripe.com/keys/permissions-reference) |
| A key that was taken back, or none | 401 | [docs.stripe.com](https://docs.stripe.com/api/errors) |
| Something with a number that is not there | 404 resource_missing | [docs.stripe.com](https://docs.stripe.com/error-codes#resource-missing) |
| A field that the API does not know | 400 parameter_unknown | [docs.stripe.com](https://docs.stripe.com/error-codes#parameter-unknown) |
| A search with AND and OR, with more than ten parts, or in a field that it does not know | 400 | [docs.stripe.com](https://docs.stripe.com/search#search-query-language) |
| More than 100 requests in a second, or 20 searches | 429 rate_limit, and no Retry-After | [docs.stripe.com](https://docs.stripe.com/rate-limits) |

It does not play: how a customer pays: the command pay says that somebody has; subscriptions, invoices, products, payouts and the balance; accounts that work for other accounts (Connect); a search that is more than a minute behind; two requests that hold the same record (lock_timeout); GET /v1/account, which most keys with chosen permissions may not ask.

It follows these documents, read on 2026-12-29: [docs.stripe.com/api](https://docs.stripe.com/api), [docs.stripe.com/api/idempotent_requests](https://docs.stripe.com/api/idempotent_requests), [docs.stripe.com/refunds](https://docs.stripe.com/refunds), [docs.stripe.com/search](https://docs.stripe.com/search), [docs.stripe.com/webhooks](https://docs.stripe.com/webhooks), [docs.stripe.com/keys/permissions-reference](https://docs.stripe.com/keys/permissions-reference), [docs.stripe.com/currencies](https://docs.stripe.com/currencies), [docs.stripe.com/error-codes](https://docs.stripe.com/error-codes), [docs.stripe.com/payments/multicapture](https://docs.stripe.com/payments/multicapture).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/stripe/app` | `{ "request_url": "http://127.0.0.1:…" }` says where the events go. An empty text: nowhere |
| `POST /_dev/stripe/roll_secret` | {}: the secret of the address is changed, and for a day both sign ("Stripe generates one signature for each secret") |
| `POST /_dev/stripe/pay` | { "customer": "kim", "coins"?: 12000, "currency"?: "eur", "order"?: "B-2027-20", "about"?: "An order", "by"?: "card" \| "customer_balance", "reserve"?: true }: a customer pays in the shop, or only allows it |
| `POST /_dev/stripe/capture` | { "payment": "B-2027-19", "coins"?: 5000, "more"?: true, "older"?: true }: the shop takes the money that is reserved, or a part. more: another part comes. older: the shop speaks a version of before 2025-03-31, and the rest counts as refunded |
| `POST /_dev/stripe/refund` | { "payment": "B-2027-17", "coins"?: 1000, "reason"?: "duplicate" }: a colleague refunds in the Dashboard |
| `POST /_dev/stripe/refund_becomes` | { "refund": "re_…", "status": "pending" \| "succeeded" \| "failed", "because"?: "lost_or_stolen_card" }: the bank of the customer answers |
| `POST /_dev/stripe/dispute` | { "payment": "B-2027-17", "reason"?: "product_not_received", "no_answer"?: true }: the customer complains at the bank. no_answer: the bank takes none |
| `POST /_dev/stripe/customer` | { "customer": "kim", "name"?: "Kim Neu", "phone"?: "+49 30 0000009" }: a colleague changes a customer in the Dashboard |
| `POST /_dev/stripe/balance` | { "empty": true }: there is no money left at Stripe, so a refund to a card waits, and another one fails |
| `POST /_dev/stripe/search` | { "on": false }: this account may not search, as one in India |
| `POST /_dev/stripe/may` | { "person": "eddie", "permissions": ["charge_read"] }: what the key of this person may do: charge_read, charge_write, customer_read, customer_write, event_read |
| `POST /_dev/stripe/revoke` | { "person": "adam" }: the key of this person is taken back |

### Shopify

`shopify`, at `/acme-outdoor.myshopify.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A refund of more than what is left of a payment | 200 with userErrors: "Refund amount cannot exceed the amount that is available for refund" | [shopify.dev](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/refundCreate) |
| A refund of more goods than were bought, or a return of goods that were never sent | 200 with userErrors | [shopify.dev](https://shopify.dev/docs/api/admin-rest/latest/resources/refund) |
| A refund in another currency than the customer paid in, or without one when it is another one than that of the shop | 200 with userErrors | [shopify.dev](https://shopify.dev/docs/api/admin-graphql/2026-10/input-objects/RefundInput) |
| A refund or a change of the stock without a key | 200 with errors: "The @idempotent directive is required" | [shopify.dev](https://shopify.dev/docs/api/usage/idempotent-requests) |
| The same key with something else | 200 with userErrors: IDEMPOTENCY_KEY_PARAMETER_MISMATCH | [shopify.dev](https://shopify.dev/docs/apps/build/apis/graphql-admin/implementing-idempotency) |
| A change of the stock that names another number than the one that is there | 200 with userErrors: CHANGE_FROM_QUANTITY_STALE | [shopify.dev](https://shopify.dev/docs/apps/build/orders-fulfillment/inventory-management-apps/manage-quantities-states) |
| An order that is cancelled already | 200 with orderCancelUserErrors | [shopify.dev](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/orderCancel) |
| A field for which the app has no scope, or who has ordered without the access to protected customer data | 200 with errors: ACCESS_DENIED | [shopify.dev](https://shopify.dev/docs/api/usage/access-scopes) |
| An order that is older than 60 days, without read_all_orders | 200 with order: null | [shopify.dev](https://shopify.dev/docs/api/usage/access-scopes#orders-permissions) |
| A question that does not fit the schema | 200 with errors | [shopify.dev](https://shopify.dev/docs/api/admin-graphql/2026-10) |
| A question that costs more than 1,000 points | 200 with errors: MAX_COST_EXCEEDED | [shopify.dev](https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits) |
| More than 2,000 points at once, or 100 in a second for longer | 200 with errors: THROTTLED, and no Retry-After | [shopify.dev](https://shopify.dev/docs/api/admin-graphql/2026-10#status-and-error-codes) |
| No token, or one that is over | 401 | [shopify.dev](https://shopify.dev/docs/api/admin-graphql/2026-10#authentication) |
| A wrong name or secret of the app, or an app that is not installed | 400 application_cannot_be_found, invalid_client, app_not_installed | [shopify.dev](https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/client-credentials-grant) |

It does not play: how a customer orders and how the goods are sent: the commands order and send say that somebody has; discounts, duties, exchanges and returns with a parcel; store credit as the way of a refund; products that are made or changed; the words of a refused refund: the documents have only those about too many goods; what the search says about a wrong name of a field, beside giving everything; the REST Admin API.

It follows these documents, read on 2026-12-29: [shopify.dev/docs/api/admin-graphql/2026-10](https://shopify.dev/docs/api/admin-graphql/2026-10), [shopify.dev/docs/api/usage/access-scopes](https://shopify.dev/docs/api/usage/access-scopes), [shopify.dev/docs/api/usage/search-syntax](https://shopify.dev/docs/api/usage/search-syntax), [shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits](https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits), [shopify.dev/docs/apps/build/apis/graphql-admin/implementing-idempotency](https://shopify.dev/docs/apps/build/apis/graphql-admin/implementing-idempotency), [shopify.dev/docs/apps/build/authentication-authorization/access-tokens/client-credentials-grant](https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/client-credentials-grant), [shopify.dev/docs/apps/build/webhooks/subscribe/https](https://shopify.dev/docs/apps/build/webhooks/subscribe/https), [shopify.dev/docs/apps/build/orders-fulfillment/inventory-management-apps/manage-quantities-states](https://shopify.dev/docs/apps/build/orders-fulfillment/inventory-management-apps/manage-quantities-states).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/shopify/app` | { "request_url"?: "http://127.0.0.1:…", "secret"?: "…", "scopes"?: ["read_orders"], "sees_people"?: false, "installed"?: false }: where the events go, with which secret they are signed, and what the app of the company may do: read_orders, write_orders, read_all_orders, read_customers, read_products, read_inventory, write_inventory, read_locations |
| `POST /_dev/shopify/order` | { "customer"?: "kim", "items"?: { "LAMP-1": 1 }, "by"?: ["gift_card", "card", "bank"], "currency"?: "EUR" \| "JPY" \| "CHF", "shipping"?: 490, "reserve"?: true, "sent"?: true, "tags"?: ["vip"], "note"? }: a customer orders. Two ways of paying: the first one takes 20 euros |
| `POST /_dev/shopify/refund` | { "order": "#1001", "cents"?: 1000, "note"?: "…" }: a colleague refunds in Shopify, without goods |
| `POST /_dev/shopify/send` | { "order": "#1004" }: the goods are sent |
| `POST /_dev/shopify/change` | { "order": "#1001", "note"?: "…", "tags"?: ["vip"], "cancelled"?: true }: a colleague changes or cancels an order in Shopify |
| `POST /_dev/shopify/sell` | { "sku": "LAMP-1", "quantity"?: 1, "location"?: "7001" }: the shop sells some of them, or gets new ones with a quantity below zero |
| `POST /_dev/shopify/product` | { "title": "A new lamp", "quantity"?: 5 }: a colleague makes a product whose stock is counted |
| `POST /_dev/shopify/bank` | { "does": "answers" \| "is_slow" \| "refuses" }: what happens with the next refunds to a card. With "answers", those that wait are done |
| `POST /_dev/shopify/location` | { "location": "7002", "open": false }: a colleague closes a location, or opens it again |
| `POST /_dev/shopify/jobs` | { "seconds": 20 }: so long Shopify needs until an order is cancelled |
| `POST /_dev/shopify/search` | { "behind": 60 }: so many seconds the search does not know a new order |
| `POST /_dev/shopify/may` | { "person": "eddie", "scopes": ["read_orders"] }: what the token of this person may do: read_orders, write_orders, read_all_orders, read_customers, read_products, read_inventory, write_inventory, read_locations |
| `POST /_dev/shopify/revoke` | { "person": "adam" }: the token of this person is taken back |

### Workday: people, units, absences, business processes and reports of one tenant, and its sign-in

`workday`, at `/wd2-impl-services1.workday.com`, `/impl.workday.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that ended or that nobody gave | 401 with the code S19 | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| A functional area that the program does not have, such as what somebody earns | 403 with the code S22 | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| Somebody or something that is not there, and the work of an integration system user | 404 with the code S21 | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| A page of more than 100, or a day that is none | 400 with the code S25 | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| Time off on a day that is taken already | 400 with the code A1008 | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| More days than are left | 400 with the code A1011 | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| A kind that the person cannot have, or a leave | 400 with the code A1026 | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| Something that the company warns of, unless the header wd-warning-action says updateonwarning | 400 with the warning | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| Cancelling what is finished, or rescinding what is not | 400 | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| A change that took too long: it is made, and the answer is a failure | 504 with the code S38 | [community.workday.com](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html) |
| A signed statement for another audience, that ended, or for somebody who is not there | 400 invalid_grant | [doc.workday.com](https://doc.workday.com/admin-guide/en-us/authentication-and-security/authentication/api-clients/dan1370797831010.html) |

It does not play: who may see which person: here everybody sees all of them, and the absences only of themselves and of those whom they lead; steps of approval that a company adds: here the manager approves, and nobody else; corrections of a request, delegation, and times of a day; reports in another form than JSON.

It follows these documents, read on 2026-12-29: [community.workday.com/sites/default/files/file-hosting/restapi/index.html](https://community.workday.com/sites/default/files/file-hosting/restapi/index.html), [doc.workday.com/admin-guide/en-us/reporting-and-analytics/custom-reports-and-analytics/reports-as-a-service-raas-/dan1370797813643.html](https://doc.workday.com/admin-guide/en-us/reporting-and-analytics/custom-reports-and-analytics/reports-as-a-service-raas-/dan1370797813643.html), [doc.workday.com/admin-guide/en-us/reporting-and-analytics/custom-reports-and-analytics/reports-as-a-service-raas-/dan1370796320263.html](https://doc.workday.com/admin-guide/en-us/reporting-and-analytics/custom-reports-and-analytics/reports-as-a-service-raas-/dan1370796320263.html), [doc.workday.com/admin-guide/en-us/authentication-and-security/authentication/api-clients/dan1370797831010.html](https://doc.workday.com/admin-guide/en-us/authentication-and-security/authentication/api-clients/dan1370797831010.html).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/workday/decide` | { "request": "<number, or a person>", "answer": "approve" \| "deny" \| "send_back" }: whoever leads the person answers in Workday |
| `POST /_dev/workday/enter` | { "person": "mia", "kind"?: "vacation", "from": "2027-04-05", "to"?: "2027-04-09" }: somebody enters time off in Workday itself, and it is approved |
| `POST /_dev/workday/hire` | { "name": "Nina Neu", "unit"?: "repairs" }: somebody new begins. The business process is finished at once |
| `POST /_dev/workday/areas` | { "areas": ["Staffing"] }: with which functional areas the program is registered: Staffing, Organizations and Roles, Time Off and Leave, System |
| `POST /_dev/workday/processes` | { "more": 130 }: how many kinds of business process the company has beside the ones that happen here |
| `POST /_dev/workday/late` | { "times": 1 }: so many changes are made and answered with "S38, timed out after the update" |
| `POST /_dev/workday/long_report` | { "rows": 5000 }: the report Headcount_by_Unit has so many rows |
| `POST /_dev/workday/vacation` | { "person": "mia", "days": 5 }: how many days of vacation the person has in the year |
| `POST /_dev/workday/comment` | { "request": "<number>", "text": "…" }: somebody writes a comment to a request |
| `POST /_dev/workday/certificate` | nothing: an administrator registers the program with a certificate, and the answer has its private key |
| `POST /_dev/workday/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/workday/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/workday/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### SAP SuccessFactors: people, units, absences and who approves them, and its sign-in with a signed statement

`successfactors`, at `/api55.sapsf.eu`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that ended or that nobody gave | 401 with [LGN0007] | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3363304) |
| A set of records for which the account has no permission, such as what somebody earns | 403 | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/2736579) |
| Somebody or something that is not there | 404 | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3363304) |
| A property that does not exist, in a filter or among the columns | 400 with [COE0021] | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3363304) |
| Balances without a filter on the person, or with a filter on something else | 400 COE_UNSUPPORTED_FEATURE | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3755271) |
| An absence on days that are taken, without working time, over what is left, or of a kind that the person does not have | 200, with status ERROR and httpCode 500 inside | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3288045) |
| A leave without the day after its last one as the expected return | 200, with status ERROR and "Expected return date must be one day later than end date." | [learning.sap.com](https://learning.sap.com/courses/sap-successfactors-time-management-academy/handling-leave-absences) |
| Taking back what was refused or taken back already | 200, with status ERROR inside | [userapps.support.sap.com](https://userapps.support.sap.com/sap/support/knowledge/en/3288045) |
| A signed statement with another key, for somebody else, for another client, or that ended | 401 with errorHttpCode and errorMessage | [www.npmjs.com](https://www.npmjs.com/package/sf-oauth) |

It does not play: who may see which person: the account sees everybody; more than one step of an approval, and somebody who sends a request back; records with a history: there is only what holds today; times of a day, recurring absences, and rules of a company of its own; every other object, such as a new employee.

It follows these documents, read on 2026-12-29: [userapps.support.sap.com/sap/support/knowledge/en/3288045](https://userapps.support.sap.com/sap/support/knowledge/en/3288045), [userapps.support.sap.com/sap/support/knowledge/en/3708464](https://userapps.support.sap.com/sap/support/knowledge/en/3708464), [userapps.support.sap.com/sap/support/knowledge/en/2736579](https://userapps.support.sap.com/sap/support/knowledge/en/2736579), [userapps.support.sap.com/sap/support/knowledge/en/2772208](https://userapps.support.sap.com/sap/support/knowledge/en/2772208), [userapps.support.sap.com/sap/support/knowledge/en/3700589](https://userapps.support.sap.com/sap/support/knowledge/en/3700589), [userapps.support.sap.com/sap/support/knowledge/en/3755271](https://userapps.support.sap.com/sap/support/knowledge/en/3755271), [api.sap.com/package/SuccessFactorsEmployeeCentral/overview](https://api.sap.com/package/SuccessFactorsEmployeeCentral/overview).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/successfactors/decide` | { "request": "<external code, or a person>", "answer": "approve" \| "deny" }: whoever has to approve it answers in SuccessFactors, also whether an absence may be taken back |
| `POST /_dev/successfactors/enter` | { "person": "mia", "kind"?: "VACATION", "from": "2027-04-05", "to"?: "2027-04-09" }: somebody enters an absence in SuccessFactors itself, and it is approved |
| `POST /_dev/successfactors/hire` | { "name": "Nina Neu", "unit"?: "REP" }: somebody new begins, and takes a day off for a move, which is approved |
| `POST /_dev/successfactors/touch` | { "request": "<external code>" }: SuccessFactors works out the absence anew, as after a change of the calendar. Nothing about it is different |
| `POST /_dev/successfactors/rights` | { "rights": ["Employee Export"] }: which permissions the account has: Employee Export, Employee Central HRIS OData API (read-only), Employee Central Foundation OData API (read-only), Time Management Object Permissions, Manage Workflow Requests |
| `POST /_dev/successfactors/administrator` | { "yes": true }: whether the account has "Admin Access to MDF OData API". What it enters is then approved without asking anybody |
| `POST /_dev/successfactors/units` | { "more": 1500 }: how many units the company has beside the five that are here |
| `POST /_dev/successfactors/vacation` | { "person": "mia", "days": 5 }: how many days of vacation the person has in the year |
| `POST /_dev/successfactors/certificate` | { "pem"?: "-----BEGIN CERTIFICATE-----…" }: an administrator registers the program with this certificate (never its private key), or with a new one. The answer has what a connection needs |

### Jira (cloud)

`jira`, at `/api.atlassian.com`, `/auth.atlassian.com`, `/acme.atlassian.net`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that ended or is unknown | 401 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/#status-codes) |
| A call outside the scopes of the token | 401 "Unauthorized; scope does not match" | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/scopes-for-oauth-2-3LO-and-forge-apps/) |
| A refresh token that was used before, or is unknown | 403 invalid_grant | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/) |
| A sign-in without "audience" or "prompt" | a page that says so | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/) |
| A search without a condition | 400 Unbounded JQL queries are not allowed here | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/#api-rest-api-3-search-jql-post) |
| A document that is not in the format of Atlassian | 400 that says where | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/) |
| More than 100 calls at once | 429 with Retry-After | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/) |
| A field that is not on the screen of this type in this project, or one that is required and missing | 400 with the field in "errors" | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-post) |
| A way that the workflow does not have from here | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-transitions-post) |
| More than 20 changes of one issue in two seconds | 429 with Retry-After | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/) |
| A file without "X-Atlassian-Token: no-check" | 403 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-attachments/#api-rest-api-3-issue-issueidorkey-attachments-post) |
| An issue that this account may not see | 404, as if it were not there | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-get) |
| Sprints of a board that has none | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/#api-rest-agile-1-0-board-boardid-sprint-get) |
| A sprint that starts without both days, or ends before it began | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/software/rest/api-group-sprint/#api-rest-agile-1-0-sprint-sprintid-post) |
| More than 50 issues for a sprint at once, or one for a sprint that is over | 400, and none has moved | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/software/rest/api-group-sprint/#api-rest-agile-1-0-sprint-sprintid-issue-post) |
| The issues of a board or a sprint at /rest/agile/1.0, which ends on 30 January 2027 | 410. They stand at /rest/software/1.0 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/software/rest/api-group-other-operations/) |
| More than 50 new issues with one call | 400. Of 50, those that cannot be made stand in "errors" with their place | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-bulk-post) |
| The work log of somebody else | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-worklogs/#api-rest-api-3-issue-issueidorkey-worklog-id-put) |
| A version by somebody who does not administer the project | 404 for a new one, 400 for a change | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-project-versions/#api-rest-api-3-version-post) |
| A project by somebody who does not administer Jira | 403 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/#api-rest-api-3-project-post) |
| A notice to nobody but the sender | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-notify-post) |

It does not play: quick filters, swimlanes and reports of a board, its settings, and epics as such; a custom estimate with a work log; parts of a project (components), roles, schemes, and deleting a project; requests of a customer in their portal, queues and times of a service project; the points that a call costs in an hour; the other scopes, one for each kind of thing; a list of the sites of an app (accessible-resources).

It follows these documents, read on 2026-12-28: [developer.atlassian.com/cloud/jira/platform/rest/v3/intro](https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/), [developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/), [developer.atlassian.com/cloud/jira/platform/webhooks](https://developer.atlassian.com/cloud/jira/platform/webhooks/), [developer.atlassian.com/cloud/jira/platform/rate-limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/), [developer.atlassian.com/cloud/jira/platform/apis/document/structure](https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/), [support.atlassian.com/user-management/docs/create-oauth-2-0-credential-for-service-accounts](https://support.atlassian.com/user-management/docs/create-oauth-2-0-credential-for-service-accounts/), [support.atlassian.com/jira-software-cloud/docs/use-advanced-search-with-jira-query-language-jql](https://support.atlassian.com/jira-software-cloud/docs/use-advanced-search-with-jira-query-language-jql/).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/jira/issue` | `{ "project": "PAY", "title": "…", "kind"?: "Bug", "text"?, "person"?: "eddie", "assignee"?, "labels"?: [], "parent"? }` makes an issue as a person |
| `POST /_dev/jira/change` | `{ "issue": "PAY-2", "person"?: "eddie", "title"?, "text"?, "state"?: "Done", "priority"?, "assignee"?: "mia" or "" for nobody, "labels"?: [], "fields"?: {} }` changes an issue as a person |
| `POST /_dev/jira/comment` | `{ "issue": "HELP-1", "text": "…", "person"?: "kim", "internal"?: true, "only_for"?: "<group>" }` comments on an issue as a person |
| `POST /_dev/jira/file` | `{ "issue": "PAY-2", "name": "a.txt", "text": "…", "person"?: "eddie" }` attaches a file as a person |
| `POST /_dev/jira/delete` | `{ "issue": "PAY-3" }` deletes an issue |
| `POST /_dev/jira/workflow` | `{ "ways": [{ "from"?: "To Do", "to": "In Progress", "resolution"?: "may" or "must", "needs"?: [{ "id", "name" }], "refuses"?: "…" }] }` are the only ways between the states from now on |
| `POST /_dev/jira/refuse` | { "field": "summary" or "status", "words": "…", "project"?: "PAY" }: a rule of the company refuses each change of this field with these words. No words: it is gone |
| `POST /_dev/jira/readers` | { "project": "PAY", "people": ["mia"] }: only they see the project from now on. "people": null for everybody |
| `POST /_dev/jira/role` | { "person": "eddie", "only_reads"?: true, "administers"?: true, "without"?: ["ADMINISTER_PROJECTS"] }: this person can only read from now on, administers Jira, or has everything but these permissions |
| `POST /_dev/jira/webhook` | { "request_url": "http://127.0.0.1:…", "secret"?: "…", "project"?: "PAY" }: an administrator enters a webhook. An empty address: there is none any more |
| `POST /_dev/jira/board` | `{ "name": "…", "kind"?: "scrum", "kanban" or "simple", "projects": ["PAY"] }` makes a board |
| `POST /_dev/jira/sprint` | { "sprint": "Sprint 14", "state"?: "active" or "closed", "name"?, "issues"?: ["PAY-3"], "to"?: "Sprint 15" or "" for the backlog, "person"? }: a person begins or ends a sprint, names it anew, or puts issues into it. When it ends, what is open goes to "to". With "board" in place of "sprint" they make one: { "board": "Payments board", "name": "Sprint 16", "starts"?, "ends"? } |
| `POST /_dev/jira/version` | { "project": "PAY", "name": "2.0", "released"?: true, "archived"?: true, "day"?: "2027-04-30", "issues"?: ["PAY-3"] }: a person makes this version or changes it, and names it at these issues |
| `POST /_dev/jira/log_work` | { "issue": "PAY-2", "minutes": 90, "text"?: "…", "person"?: "eddie" }: a person logs work, now |
| `POST /_dev/jira/turned_off` | { "what": ["links", "work", "watching", "voting", "mail"] }: an administrator has turned these off for the whole Jira. An empty list: all is on again |
| `POST /_dev/jira/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/jira/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/jira/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Jira Data Center

`jira_data_center`, at `/jira.acme.test`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that ended or is unknown | 401 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/#status-codes) |
| A sign-in with a name and a password | 401 | [confluence.atlassian.com](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html) |
| A field that is not on the screen of this type in this project, or one that is required and missing | 400 with the field in "errors" | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-post) |
| A way that the workflow does not have from here | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-transitions-post) |
| More than 20 changes of one issue in two seconds | 429 with Retry-After | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/) |
| A file without "X-Atlassian-Token: no-check" | 403 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-attachments/#api-rest-api-3-issue-issueidorkey-attachments-post) |
| An issue that this account may not see | 404, as if it were not there | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-get) |
| Sprints of a board that has none | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/#api-rest-agile-1-0-board-boardid-sprint-get) |
| A sprint that starts without both days, or ends before it began | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/software/rest/api-group-sprint/#api-rest-agile-1-0-sprint-sprintid-post) |
| More than 50 issues for a sprint at once, or one for a sprint that is over | 400, and none has moved | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/software/rest/api-group-sprint/#api-rest-agile-1-0-sprint-sprintid-issue-post) |
| More than 50 new issues with one call | 400. Of 50, those that cannot be made stand in "errors" with their place | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-bulk-post) |
| The work log of somebody else | 403 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-worklogs/#api-rest-api-3-issue-issueidorkey-worklog-id-put) |
| A version by somebody who does not administer the project | 404 for a new one, 403 for a change | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-project-versions/#api-rest-api-3-version-post) |
| A project by somebody who does not administer Jira | 403 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/#api-rest-api-3-project-post) |
| A notice to nobody but the sender | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-notify-post) |

It does not play: quick filters, swimlanes and reports of a board, its settings, and epics as such; a custom estimate with a work log; parts of a project (components), roles, schemes, and deleting a project; requests of a customer in their portal, queues and times of a service project; the points that a call costs in an hour; a sign-in with OAuth 2.0 of the data center.

It follows these documents, read on 2026-12-28: [docs.atlassian.com/software/jira/docs/api/REST/latest](https://docs.atlassian.com/software/jira/docs/api/REST/latest/), [confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html), [developer.atlassian.com/server/jira/platform/webhooks](https://developer.atlassian.com/server/jira/platform/webhooks/), [jira.atlassian.com/secure/WikiRendererHelpAction.jspa?section=all](https://jira.atlassian.com/secure/WikiRendererHelpAction.jspa?section=all).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/jira_data_center/issue` | `{ "project": "PAY", "title": "…", "kind"?: "Bug", "text"?, "person"?: "eddie", "assignee"?, "labels"?: [], "parent"? }` makes an issue as a person |
| `POST /_dev/jira_data_center/change` | `{ "issue": "PAY-2", "person"?: "eddie", "title"?, "text"?, "state"?: "Done", "priority"?, "assignee"?: "mia" or "" for nobody, "labels"?: [], "fields"?: {} }` changes an issue as a person |
| `POST /_dev/jira_data_center/comment` | `{ "issue": "HELP-1", "text": "…", "person"?: "kim", "internal"?: true, "only_for"?: "<group>" }` comments on an issue as a person |
| `POST /_dev/jira_data_center/file` | `{ "issue": "PAY-2", "name": "a.txt", "text": "…", "person"?: "eddie" }` attaches a file as a person |
| `POST /_dev/jira_data_center/delete` | `{ "issue": "PAY-3" }` deletes an issue |
| `POST /_dev/jira_data_center/workflow` | `{ "ways": [{ "from"?: "To Do", "to": "In Progress", "resolution"?: "may" or "must", "needs"?: [{ "id", "name" }], "refuses"?: "…" }] }` are the only ways between the states from now on |
| `POST /_dev/jira_data_center/refuse` | { "field": "summary" or "status", "words": "…", "project"?: "PAY" }: a rule of the company refuses each change of this field with these words. No words: it is gone |
| `POST /_dev/jira_data_center/readers` | { "project": "PAY", "people": ["mia"] }: only they see the project from now on. "people": null for everybody |
| `POST /_dev/jira_data_center/role` | { "person": "eddie", "only_reads"?: true, "administers"?: true, "without"?: ["ADMINISTER_PROJECTS"] }: this person can only read from now on, administers Jira, or has everything but these permissions |
| `POST /_dev/jira_data_center/webhook` | { "request_url": "http://127.0.0.1:…", "secret"?: "…", "project"?: "PAY" }: an administrator enters a webhook. An empty address: there is none any more |
| `POST /_dev/jira_data_center/board` | `{ "name": "…", "kind"?: "scrum", "kanban" or "simple", "projects": ["PAY"] }` makes a board |
| `POST /_dev/jira_data_center/sprint` | { "sprint": "Sprint 14", "state"?: "active" or "closed", "name"?, "issues"?: ["PAY-3"], "to"?: "Sprint 15" or "" for the backlog, "person"? }: a person begins or ends a sprint, names it anew, or puts issues into it. When it ends, what is open goes to "to". With "board" in place of "sprint" they make one: { "board": "Payments board", "name": "Sprint 16", "starts"?, "ends"? } |
| `POST /_dev/jira_data_center/version` | { "project": "PAY", "name": "2.0", "released"?: true, "archived"?: true, "day"?: "2027-04-30", "issues"?: ["PAY-3"] }: a person makes this version or changes it, and names it at these issues |
| `POST /_dev/jira_data_center/log_work` | { "issue": "PAY-2", "minutes": 90, "text"?: "…", "person"?: "eddie" }: a person logs work, now |
| `POST /_dev/jira_data_center/turned_off` | { "what": ["links", "work", "watching", "voting", "mail"] }: an administrator has turned these off for the whole Jira. An empty list: all is on again |

### Confluence (cloud)

`confluence`, at `/api.atlassian.com`, `/auth.atlassian.com`, `/acme.atlassian.net`, `/api.media.atlassian.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that ended or is unknown | 401 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/intro/#auth) |
| A call outside the scopes of the token | 401 "Unauthorized; scope does not match" | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/scopes-for-oauth-2-3LO-and-forge-apps/) |
| A token with scopes at the address of the site | 401 | [support.atlassian.com](https://support.atlassian.com/user-management/docs/manage-api-tokens-for-service-accounts/) |
| A document that is not in the format of Atlassian | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/) |
| A comment with a page and a comment that it answers | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-comment/#api-footer-comments-post) |
| A page in the trash that is deleted again without "purge=true" | 404 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-delete) |
| More than 100 calls at once | 429 with Retry-After | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rate-limiting/) |
| A page whose version is not the next one | 409 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-put) |
| A second page with the same title in a space | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-post) |
| A text in the storage format that is not well formed | 400 | [confluence.atlassian.com](https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html) |
| A file without "X-Atlassian-Token: nocheck", or with the name of one that the page has | 403, 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content---attachments/#api-wiki-rest-api-content-id-child-attachment-post) |
| A page that this account may not see | 404, as if it were not there | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-get) |
| A change of a page that this account may only read | 404 for a page and its comments, 403 for labels and files | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-put) |
| Names for who may change a page without the account that asks | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-permissions/#api-pages-id-permissions-put) |
| A value of a program at a page whose version is not the next one | 409 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-properties/#api-pages-page-id-properties-property-id-put) |
| A question of the search with a field or a sign that it does not have | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/cql-fields/) |

It does not play: databases, live documents, whiteboards and tasks as such; who may see a space, as something that a call changes; the roles of a space, and templates as something that a call changes; a text in the other format beyond its paragraphs; the points that a call costs in an hour; webhooks, which only an app inside of Confluence has.

It follows these documents, read on 2026-12-28: [developer.atlassian.com/cloud/confluence/rest/v2/intro](https://developer.atlassian.com/cloud/confluence/rest/v2/intro/), [developer.atlassian.com/cloud/confluence/rest/v1/intro](https://developer.atlassian.com/cloud/confluence/rest/v1/intro/), [developer.atlassian.com/cloud/confluence/oauth-2-3lo-apps](https://developer.atlassian.com/cloud/confluence/oauth-2-3lo-apps/), [developer.atlassian.com/cloud/confluence/rate-limiting](https://developer.atlassian.com/cloud/confluence/rate-limiting/), [developer.atlassian.com/cloud/confluence/advanced-searching-using-cql](https://developer.atlassian.com/cloud/confluence/advanced-searching-using-cql/).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/confluence/page` | `{ "space": "SALES", "title": "…", "text"?, "below"?: "Sales", "person"?: "eddie", "labels"?: [] }` makes a page as a person. A page is named by its title or its number, a space by its key: SALES, OPS, STAFF, ~mia, or one that a call has made |
| `POST /_dev/confluence/space` | `{ "space": "OLD", "title": "Old things", "archived"?: true, "people"?: ["olivia"], "pages"?: 5000 }` makes a space, for these people only when they are named, with a tree of so many pages in it |
| `POST /_dev/confluence/post` | `{ "space": "SALES", "title": "…", "text"?, "person"?: "eddie", "labels"?: [] }` writes a blog post as a person |
| `POST /_dev/confluence/change` | `{ "page": "Price list 2027", "title"?, "text"?, "person"?: "eddie", "note"? }` changes a page as a person, which makes a new version |
| `POST /_dev/confluence/comment` | `{ "page": "Price list 2027", "text": "…", "person"?: "mia", "answers"?: "<number of a comment>", "words"?: "words of the page that it is about", "is_settled"?: true, "at_blog_post"?: true }` comments as a person |
| `POST /_dev/confluence/edit_comment` | { "comment": "<number>", "text": "…" }: its writer changes a comment |
| `POST /_dev/confluence/file` | `{ "page": "Price list 2027", "name": "a.txt", "text": "…", "person"?: "eddie" }` attaches a file as a person, or a new version of it |
| `POST /_dev/confluence/label` | `{ "page": "Price list 2027", "label": "old", "on"?: false }` gives a page a label, or takes it away |
| `POST /_dev/confluence/state` | { "page": "Office keys", "to": "trashed" }: somebody moves a page to the trash or the archive ("archived"), or back ("current") |
| `POST /_dev/confluence/delete` | `{ "page": "Office keys" }` deletes a page for good |
| `POST /_dev/confluence/readers` | { "page": "Discounts", "people": ["mia"], "groups"?: ["Finance"], "editors"?: ["mia"] }: only they see the page from now on, and only the editors change it. "people": null for everybody |
| `POST /_dev/confluence/members` | { "group": "Finance", "people": ["olivia", "mia"] }: who is in a group from now on |
| `POST /_dev/confluence/template` | { "name": "…", "text": "<p>…</p>", "about"?, "space"?: "SALES" }: a template of the site, or of one space, as Confluence keeps it |
| `POST /_dev/confluence/folder` | { "title": "…", "space": "OPS", "below"?: "Operations" }: a folder, below a page by its title or a folder by its number, which can have pages below it |
| `POST /_dev/confluence/copies` | { "at_once": 1 }: how many pages of a copy with what is below it are made with each call. 0: it stands still |
| `POST /_dev/confluence/role` | { "person": "eddie", "only_reads": true }: this person can only read from now on |
| `POST /_dev/confluence/approvals` | { "space": "OPS", "on"?: false }: each page of the space needs an approval before it is published |
| `POST /_dev/confluence/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/confluence/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/confluence/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Confluence Data Center

`confluence_data_center`, at `/confluence.acme.test`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that ended or is unknown | 401 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/intro/#auth) |
| A sign-in with a name and a password | 401 | [confluence.atlassian.com](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html) |
| A page whose version is not the next one | 409 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-put) |
| A second page with the same title in a space | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-post) |
| A text in the storage format that is not well formed | 400 | [confluence.atlassian.com](https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html) |
| A file without "X-Atlassian-Token: nocheck", or with the name of one that the page has | 403, 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content---attachments/#api-wiki-rest-api-content-id-child-attachment-post) |
| A page that this account may not see | 404, as if it were not there | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-get) |
| A change of a page that this account may only read | 403 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-id-put) |
| Names for who may change a page without the account that asks | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-permissions/#api-pages-id-permissions-put) |
| A value of a program at a page whose version is not the next one | 409 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-properties/#api-pages-page-id-properties-property-id-put) |
| A question of the search with a field or a sign that it does not have | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/confluence/cql-fields/) |

It does not play: databases, live documents, whiteboards and tasks as such; who may see a space, as something that a call changes; a text in the other format beyond its paragraphs; the points that a call costs in an hour; the pause after five messages that nobody took.

It follows these documents, read on 2026-12-28: [developer.atlassian.com/server/confluence/rest](https://developer.atlassian.com/server/confluence/rest/), [confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html), [confluence.atlassian.com/doc/managing-webhooks-1021225606.html](https://confluence.atlassian.com/doc/managing-webhooks-1021225606.html).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/confluence_data_center/page` | `{ "space": "SALES", "title": "…", "text"?, "below"?: "Sales", "person"?: "eddie", "labels"?: [] }` makes a page as a person. A page is named by its title or its number, a space by its key: SALES, OPS, STAFF, ~mia, or one that a call has made |
| `POST /_dev/confluence_data_center/space` | `{ "space": "OLD", "title": "Old things", "archived"?: true, "people"?: ["olivia"], "pages"?: 5000 }` makes a space, for these people only when they are named, with a tree of so many pages in it |
| `POST /_dev/confluence_data_center/post` | `{ "space": "SALES", "title": "…", "text"?, "person"?: "eddie", "labels"?: [] }` writes a blog post as a person |
| `POST /_dev/confluence_data_center/change` | `{ "page": "Price list 2027", "title"?, "text"?, "person"?: "eddie", "note"? }` changes a page as a person, which makes a new version |
| `POST /_dev/confluence_data_center/comment` | `{ "page": "Price list 2027", "text": "…", "person"?: "mia", "answers"?: "<number of a comment>", "words"?: "words of the page that it is about", "is_settled"?: true, "at_blog_post"?: true }` comments as a person |
| `POST /_dev/confluence_data_center/edit_comment` | { "comment": "<number>", "text": "…" }: its writer changes a comment |
| `POST /_dev/confluence_data_center/file` | `{ "page": "Price list 2027", "name": "a.txt", "text": "…", "person"?: "eddie" }` attaches a file as a person, or a new version of it |
| `POST /_dev/confluence_data_center/label` | `{ "page": "Price list 2027", "label": "old", "on"?: false }` gives a page a label, or takes it away |
| `POST /_dev/confluence_data_center/state` | { "page": "Office keys", "to": "trashed" }: somebody moves a page to the trash or the archive ("archived"), or back ("current") |
| `POST /_dev/confluence_data_center/delete` | `{ "page": "Office keys" }` deletes a page for good |
| `POST /_dev/confluence_data_center/readers` | { "page": "Discounts", "people": ["mia"], "groups"?: ["Finance"], "editors"?: ["mia"] }: only they see the page from now on, and only the editors change it. "people": null for everybody |
| `POST /_dev/confluence_data_center/members` | { "group": "Finance", "people": ["olivia", "mia"] }: who is in a group from now on |
| `POST /_dev/confluence_data_center/role` | { "person": "eddie", "only_reads": true }: this person can only read from now on |
| `POST /_dev/confluence_data_center/approvals` | { "space": "OPS", "on"?: false }: each page of the space needs an approval before it is published |
| `POST /_dev/confluence_data_center/webhook` | { "request_url": "http://127.0.0.1:…", "secret"?: "…", "events"?: ["page_created"] }: an administrator enters a webhook. An empty address: there is none any more |

### GitHub

`github`, at `/api.github.com`, `/uploads.github.com`, `/release-assets.githubusercontent.com`, `/productionresultssa0.blob.core.windows.net`, `/github.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that ended or is unknown | 401 Bad credentials | [docs.github.com](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api) |
| A call without the header "User-Agent" | 403 | [docs.github.com](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#user-agent-required) |
| A call outside the rights of the token | 403 Resource not accessible | [docs.github.com](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#resource-not-accessible) |
| A repository that this account may not see, or a file that it may not change | 404 Not Found | [docs.github.com](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#404-not-found-for-an-existing-resource) |
| Labels, people, a milestone, a type or a status of an account that may only read | nothing: the answer is a success, and they are left out | [docs.github.com](https://docs.github.com/en/rest/issues/issues#create-an-issue) |
| A type, a milestone, a status or the value of a field that is not there | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/rest/issues/issues#create-an-issue) |
| A file that somebody has changed since, or a change that does not say which one it replaces | 409, 422 | [docs.github.com](https://docs.github.com/en/rest/repos/contents#create-or-update-file-contents) |
| A file in a branch that takes a change by a pull request only | 409 | [docs.github.com](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets) |
| A branch that is there already, a commit that is not there, or a branch that somebody has moved on in the meantime | 422 | [docs.github.com](https://docs.github.com/en/rest/git/refs#update-a-reference) |
| A commit into a repository that nobody has written into yet | 409 Git Repository is empty | [docs.github.com](https://docs.github.com/en/rest/git/trees#create-a-tree) |
| A second pull request for the same two branches, or one in which nothing differs | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request) |
| A comment at a line that the pull request does not show | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/rest/pulls/comments#create-a-review-comment-for-a-pull-request) |
| A review by somebody who does not work there, or by whoever has made the pull request | 422 | [docs.github.com](https://docs.github.com/en/rest/pulls/review-requests#request-reviewers-for-a-pull-request) |
| The two branches of a pull request have changed the same file, or its branch has moved on | 422 | [docs.github.com](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request-branch) |
| A second published release for one tag, or a file with a name that the release has already | 422 already_exists | [docs.github.com](https://docs.github.com/en/rest/releases/releases#create-a-release) |
| A draft of a release, for whoever may not write there | 404, and it is in no list | [docs.github.com](https://docs.github.com/en/rest/releases/releases#list-releases) |
| An empty file for a release | 400 | [docs.github.com](https://docs.github.com/en/rest/releases/assets#upload-a-release-asset) |
| A workflow that nobody can start by hand or that is switched off, a branch that is not there, or inputs that it does not take | 422 | [docs.github.com](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event) |
| A run that still works or is older than 30 days, once more | 403 | [docs.github.com](https://docs.github.com/en/rest/actions/workflow-runs#re-run-a-workflow) |
| A run that has come to its end, stopped | 409 | [docs.github.com](https://docs.github.com/en/rest/actions/workflow-runs#cancel-a-workflow-run) |
| A log or an artifact that was deleted because of its age | 410 | [docs.github.com](https://docs.github.com/en/rest/actions/artifacts#download-an-artifact) |
| A link to a file after a minute, or with a sign-in beside it | 403 or 400 of the store | [docs.github.com](https://docs.github.com/en/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run) |
| A search with more than 256 characters, more than five AND, OR and NOT, or in a repository that this account may not see | 422 | [docs.github.com](https://docs.github.com/en/rest/search/search#limitations-on-query-length) |
| More than 30 searches in a minute, or 10 in code | 403 with X-RateLimit-Reset | [docs.github.com](https://docs.github.com/en/rest/search/search#rate-limit) |
| A search in code or in commits without a word | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/rest/search/search#considerations-for-code-search) |
| A repository, a label or a milestone with a name that is taken | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/rest/repos/repos#create-an-organization-repository) |
| A new repository in an organisation, by somebody who does not belong to it | 403 | [docs.github.com](https://docs.github.com/en/rest/repos/repos#create-an-organization-repository) |
| The people of a repository, for somebody who may not write there | 403 | [docs.github.com](https://docs.github.com/en/rest/collaborators/collaborators#list-repository-collaborators) |
| Who works on an issue, set by an account that may only read | nothing: the answer is a success, and nobody is added | [docs.github.com](https://docs.github.com/en/rest/issues/assignees#add-assignees-to-an-issue) |
| A comment on an issue that is locked, by somebody who may not write there | 403 | [docs.github.com](https://docs.github.com/en/rest/issues/issues#lock-an-issue) |
| A discussion of the category for announcements, by somebody who does not look after the repository | the error FORBIDDEN | [docs.github.com](https://docs.github.com/en/discussions/managing-discussions-for-your-community/managing-categories-for-discussions) |
| An answer to an answer in a discussion | the error UNPROCESSABLE | [docs.github.com](https://docs.github.com/en/graphql/guides/using-the-graphql-api-for-discussions#adddiscussioncomment) |
| An issue in a project, of a repository that the account may not see | an entry of the kind REDACTED, without its content | [docs.github.com](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects) |
| A value of a field that belongs to the issue, such as its labels, written into a project | the error UNPROCESSABLE | [docs.github.com](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects#updating-projects) |
| More than 80 changes in a minute | 403 with Retry-After | [docs.github.com](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#about-secondary-rate-limits) |
| A code or a refresh token that was used before, or a wrong secret | 200 with "error" | [docs.github.com](https://docs.github.com/en/apps/oauth-apps/maintaining-oauth-apps/troubleshooting-oauth-app-access-token-request-errors) |
| A statement of the app with a wrong key, or that holds longer than ten minutes | 401 | [docs.github.com](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app) |
| The list of the repositories of a person, for the installed app | 403 | [docs.github.com](https://docs.github.com/en/rest/repos/repos#list-repositories-for-the-authenticated-user) |

It does not play: packages, polls and votes in a discussion, and the views of a project; the main branch, the visibility, the archive and the rules for merging of a repository, by a call; what a workflow does: a run that a call has started waits, works and has passed after five seconds; a merge by a call; the points of a question in GraphQL; emoji that people give, and texts as HTML; a server of a company: it is "github_enterprise_server".

It follows these documents, read on 2026-12-30: [docs.github.com/en/rest/issues/issues](https://docs.github.com/en/rest/issues/issues), [docs.github.com/en/rest/search/search](https://docs.github.com/en/rest/search/search), [docs.github.com/en/rest/repos/contents](https://docs.github.com/en/rest/repos/contents), [docs.github.com/en/rest/git/trees](https://docs.github.com/en/rest/git/trees), [docs.github.com/en/rest/git/refs](https://docs.github.com/en/rest/git/refs), [docs.github.com/en/rest/commits/commits](https://docs.github.com/en/rest/commits/commits), [docs.github.com/en/rest/pulls/pulls](https://docs.github.com/en/rest/pulls/pulls), [docs.github.com/en/rest/pulls/reviews](https://docs.github.com/en/rest/pulls/reviews), [docs.github.com/en/rest/pulls/comments](https://docs.github.com/en/rest/pulls/comments), [docs.github.com/en/rest/releases/releases](https://docs.github.com/en/rest/releases/releases), [docs.github.com/en/rest/releases/assets](https://docs.github.com/en/rest/releases/assets), [docs.github.com/en/rest/actions/workflows](https://docs.github.com/en/rest/actions/workflows), [docs.github.com/en/rest/actions/workflow-runs](https://docs.github.com/en/rest/actions/workflow-runs), [docs.github.com/en/rest/actions/artifacts](https://docs.github.com/en/rest/actions/artifacts), [docs.github.com/en/rest/repos/repos](https://docs.github.com/en/rest/repos/repos), [docs.github.com/en/rest/collaborators/collaborators](https://docs.github.com/en/rest/collaborators/collaborators), [docs.github.com/en/rest/issues/labels](https://docs.github.com/en/rest/issues/labels), [docs.github.com/en/rest/issues/milestones](https://docs.github.com/en/rest/issues/milestones), [docs.github.com/en/rest/issues/assignees](https://docs.github.com/en/rest/issues/assignees), [docs.github.com/en/graphql/overview/about-the-graphql-api](https://docs.github.com/en/graphql/overview/about-the-graphql-api), [docs.github.com/en/graphql/guides/using-the-graphql-api-for-discussions](https://docs.github.com/en/graphql/guides/using-the-graphql-api-for-discussions), [docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects), [docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app), [docs.github.com/en/webhooks/webhook-events-and-payloads](https://docs.github.com/en/webhooks/webhook-events-and-payloads).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/github/issue` | `{ "title": "…", "repository"?: "acme/shop", "text"?, "person"?: "eddie", "kind"?: "Bug", "status"?, "assignees"?: [], "labels"?: [], "milestone"?, "fields"?: {}, "parent"?: "acme/shop#1" }` makes an issue as a person. It begins with the repositories acme/shop, acme/handbook, acme/tools, acme/payroll, mia/notes |
| `POST /_dev/github/change` | `{ "issue": "acme/shop#2", "person"?: "eddie", "title"?, "text"?, "state"?: "open" or "completed" or "not_planned" or "duplicate", "status"?: "In review", "kind"?, "assignees"?: [], "labels"?: [], "milestone"?, "fields"?: { "Points": 3, "Customer": null } }` changes an issue as a person |
| `POST /_dev/github/comment` | `{ "issue": "acme/shop#2", "text": "…", "person"?: "mia" }` comments on an issue or a pull request as a person |
| `POST /_dev/github/delete` | `{ "issue": "acme/shop#3" }` deletes an issue |
| `POST /_dev/github/file` | `{ "path": "README.md", "text": "…" or null, "repository"?: "acme/shop", "branch"?, "person"?: "eddie", "times"?: 5000 }` writes a file as a person, or deletes it. "times" repeats the text |
| `POST /_dev/github/place` | `{ "path": "docs/shown.csv", "what": "link" or "repository" or "program", "to"?: "prices.csv", "repository"?: "acme/shop" }` puts a link to a file or another repository into the main branch, or makes a file one that somebody can start |
| `POST /_dev/github/branch` | `{ "branch": "agent/prices", "repository"?: "acme/shop", "from"?: "main", "gone"?: true, "person"?: "eddie" }` makes a branch as a person, or deletes it |
| `POST /_dev/github/tag` | `{ "tag": "v1.2", "repository"?: "acme/shop", "branch"?: "main" }` gives the last commit of a branch a name |
| `POST /_dev/github/repository` | { "repository": "acme/shop", "archived"?: true, "name"?: "store", "labels"?: [], "milestones"?: [], "new"?: true, "person"?: "olivia" }: nobody can change it any more, or it gets another name, or labels and milestones. "new": this person makes it |
| `POST /_dev/github/pull` | `{ "title": "…", "from": "round", "into"?: "main", "repository"?: "acme/shop", "text"?, "person"?: "eddie", "draft"?: true, "owner"?: "mia" }` asks to take a branch over. "owner": it comes from the copy of somebody else, and has the files of the branch with this name |
| `POST /_dev/github/merge` | `{ "pull": "acme/shop#5", "person"?: "adam" }` takes a pull request over |
| `POST /_dev/github/close` | `{ "pull": "acme/shop#5", "person"?: "eddie" }` closes a pull request without taking it over |
| `POST /_dev/github/review` | `{ "pull": "acme/shop#5", "verdict": "APPROVED", "text"?, "person"?: "adam" }` says what somebody thinks of a pull request: APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED or PENDING |
| `POST /_dev/github/remark` | `{ "pull": "acme/shop#5", "path": "src/checkout.ts", "line": 1, "text": "…", "answers"?: "5000003", "person"?: "adam", "settled"?: true }` writes something to a line of a pull request. "settled": and says that this talk is over |
| `POST /_dev/github/check` | `{ "pull": "acme/shop#5", "name": "tests", "result": "success" or null }` says how a check of the last commit went. null: it runs |
| `POST /_dev/github/guard` | { "repository": "acme/shop", "branch"?: "main", "on"?: false }: the branch takes a change by a pull request only |
| `POST /_dev/github/release` | `{ "tag": "v1.1.0", "title"?, "text"?, "repository"?: "acme/tools", "draft"?: true, "preview"?: true, "files"?: { "tools.txt": "…" }, "person"?: "olivia" }` makes a release as a person. A file with null in place of its text is an upload that has broken off. Or { "publish": "…" } publishes a draft by its number |
| `POST /_dev/github/workflow_run` | `{ "repository"?: "acme/tools", "workflow"?: "ci.yml", "result"?: "failure" or null while it runs, "branch"?, "title"?, "person"?: "mia", "job"?: "tests", "step"?, "log"?: "…" or null, "times"?: 5000, "artifacts"?: { "report": "…" } }` lets a workflow run after a push. With "run": what becomes of one that is there. "times" repeats the log |
| `POST /_dev/github/workflow` | `{ "workflow": "ci.yml", "on": false, "repository"?: "acme/tools" }` switches a workflow off or on |
| `POST /_dev/github/lock` | { "issue": "acme/shop#2", "on"?: false }: only those who may write in the repository comment on this issue, or everybody again |
| `POST /_dev/github/discussion` | `{ "title": "…", "text"?, "category"?: "General", "repository"?: "acme/tools", "person"?: "eddie" }` begins a discussion as a person. With "discussion": "acme/tools#2" in place of the title: { "closed"?: "RESOLVED" or "OUTDATED" or "DUPLICATE" or null, "locked"?: true, "answer"?: "DC_…" or null }. With "on": the repository has discussions, or none |
| `POST /_dev/github/discussion_comment` | `{ "discussion": "acme/tools#2", "text": "…", "answers"?: "DC_…", "person"?: "mia" }` writes in a discussion as a person. "answers": below this comment |
| `POST /_dev/github/project` | `{ "title": "…", "owner"?: "acme", "fields"?: [{ "name": "Status", "type": "SINGLE_SELECT", "options": ["Todo"] }], "public"?: true, "person"?: "olivia" }` makes a project, which this person and the app can change. With "project": "acme/1" in place of the title: { "closed"?: true, "person"?: "mia", "role"?: "READ" or "WRITE" or null } |
| `POST /_dev/github/project_entry` | `{ "project"?: "acme/1", "issue": "acme/shop#2" or "note": "…", "values"?: { "Status": "Done", "Effort": null }, "archived"?: true, "gone"?: true }` puts an issue, a pull request or a note into a project as a person, changes its fields there, or takes it out |
| `POST /_dev/github/role` | `{ "person": "mia", "role": "READ" or "TRIAGE" or "WRITE" or "MAINTAIN" or "ADMIN" or null, "repository"?: "acme/shop" }` gives a person a role in a repository, or takes it away |
| `POST /_dev/github/rights` | { "issues"?: "read", "contents"?: "none", "pulls"?, "checks"?, "actions"?, "administration"?, "discussions"?, "projects"? }: what the tokens of the app may do from now on. What is not named may be done |
| `POST /_dev/github/app_key` | nothing: an administrator makes a private key of the app, and the answer has it |
| `POST /_dev/github/webhook` | { "request_url": "http://127.0.0.1:…", "secret": "…", "repository"?: "acme/shop" }: an administrator enters a webhook. An empty address: there is none any more |
| `POST /_dev/github/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/github/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/github/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### GitHub Enterprise Server

`github_enterprise_server`, at `/github.acme.example`, `/media.github.acme.example`, `/storage.acme.example:9000`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A question in GraphQL with a word that this version does not know | 200 with "errors", and nothing else | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/graphql/overview/public-schema) |
| A version of the API that a server does not have | 400 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/about-the-rest-api/api-versions) |
| A token that ended or is unknown | 401 Bad credentials | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/using-the-rest-api/troubleshooting-the-rest-api) |
| A call without the header "User-Agent" | 403 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/using-the-rest-api/troubleshooting-the-rest-api#user-agent-required) |
| A call outside the rights of the token | 403 Resource not accessible | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/using-the-rest-api/troubleshooting-the-rest-api#resource-not-accessible) |
| A repository that this account may not see, or a file that it may not change | 404 Not Found | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/using-the-rest-api/troubleshooting-the-rest-api#404-not-found-for-an-existing-resource) |
| Labels, people, a milestone, a type or a status of an account that may only read | nothing: the answer is a success, and they are left out | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/issues/issues#create-an-issue) |
| A type, a milestone, a status or the value of a field that is not there | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/issues/issues#create-an-issue) |
| A file that somebody has changed since, or a change that does not say which one it replaces | 409, 422 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/repos/contents#create-or-update-file-contents) |
| A file in a branch that takes a change by a pull request only | 409 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets) |
| A branch that is there already, a commit that is not there, or a branch that somebody has moved on in the meantime | 422 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/git/refs#update-a-reference) |
| A commit into a repository that nobody has written into yet | 409 Git Repository is empty | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/git/trees#create-a-tree) |
| A second pull request for the same two branches, or one in which nothing differs | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/pulls/pulls#create-a-pull-request) |
| A comment at a line that the pull request does not show | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/pulls/comments#create-a-review-comment-for-a-pull-request) |
| A review by somebody who does not work there, or by whoever has made the pull request | 422 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/pulls/review-requests#request-reviewers-for-a-pull-request) |
| The two branches of a pull request have changed the same file, or its branch has moved on | 422 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/pulls/pulls#update-a-pull-request-branch) |
| A second published release for one tag, or a file with a name that the release has already | 422 already_exists | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/releases/releases#create-a-release) |
| A draft of a release, for whoever may not write there | 404, and it is in no list | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/releases/releases#list-releases) |
| An empty file for a release | 400 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/releases/assets#upload-a-release-asset) |
| A workflow that nobody can start by hand or that is switched off, a branch that is not there, or inputs that it does not take | 422 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/actions/workflows#create-a-workflow-dispatch-event) |
| A run that still works or is older than 30 days, once more | 403 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/actions/workflow-runs#re-run-a-workflow) |
| A run that has come to its end, stopped | 409 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/actions/workflow-runs#cancel-a-workflow-run) |
| A log or an artifact that was deleted because of its age | 410 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/actions/artifacts#download-an-artifact) |
| A link to a file after a minute, or with a sign-in beside it | 403 or 400 of the store | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run) |
| A search with more than 256 characters, more than five AND, OR and NOT, or in a repository that this account may not see | 422 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/search/search#limitations-on-query-length) |
| More than 30 searches in a minute, or 10 in code | 403 with X-RateLimit-Reset | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/search/search#rate-limit) |
| A search in code or in commits without a word | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/search/search#considerations-for-code-search) |
| A repository, a label or a milestone with a name that is taken | 422 Validation Failed | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/repos/repos#create-an-organization-repository) |
| A new repository in an organisation, by somebody who does not belong to it | 403 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/repos/repos#create-an-organization-repository) |
| The people of a repository, for somebody who may not write there | 403 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/collaborators/collaborators#list-repository-collaborators) |
| Who works on an issue, set by an account that may only read | nothing: the answer is a success, and nobody is added | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/issues/assignees#add-assignees-to-an-issue) |
| A comment on an issue that is locked, by somebody who may not write there | 403 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/issues/issues#lock-an-issue) |
| A discussion of the category for announcements, by somebody who does not look after the repository | the error FORBIDDEN | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/discussions/managing-discussions-for-your-community/managing-categories-for-discussions) |
| An answer to an answer in a discussion | the error UNPROCESSABLE | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/graphql/guides/using-the-graphql-api-for-discussions#adddiscussioncomment) |
| An issue in a project, of a repository that the account may not see | an entry of the kind REDACTED, without its content | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects) |
| A value of a field that belongs to the issue, such as its labels, written into a project | the error UNPROCESSABLE | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects#updating-projects) |
| More than 80 changes in a minute | 403 with Retry-After | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/using-the-rest-api/rate-limits-for-the-rest-api#about-secondary-rate-limits) |
| A code or a refresh token that was used before, or a wrong secret | 200 with "error" | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/apps/oauth-apps/maintaining-oauth-apps/troubleshooting-oauth-app-access-token-request-errors) |
| A statement of the app with a wrong key, or that holds longer than ten minutes | 401 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app) |
| The list of the repositories of a person, for the installed app | 403 | [docs.github.com](https://docs.github.com/en/enterprise-server@3.23/rest/repos/repos#list-repositories-for-the-authenticated-user) |

It does not play: packages, polls and votes in a discussion, and the views of a project; the main branch, the visibility, the archive and the rules for merging of a repository, by a call; what a workflow does: a run that a call has started waits, works and has passed after five seconds; a merge by a call; the points of a question in GraphQL; emoji that people give, and texts as HTML; the pages of an administrator, and other sign-ins of a company in front of the server.

It follows these documents, read on 2026-12-30: [docs.github.com/en/enterprise-server@3.23/rest/issues/issues](https://docs.github.com/en/enterprise-server@3.23/rest/issues/issues), [docs.github.com/en/enterprise-server@3.23/rest/search/search](https://docs.github.com/en/enterprise-server@3.23/rest/search/search), [docs.github.com/en/enterprise-server@3.23/rest/repos/contents](https://docs.github.com/en/enterprise-server@3.23/rest/repos/contents), [docs.github.com/en/enterprise-server@3.23/rest/git/trees](https://docs.github.com/en/enterprise-server@3.23/rest/git/trees), [docs.github.com/en/enterprise-server@3.23/rest/git/refs](https://docs.github.com/en/enterprise-server@3.23/rest/git/refs), [docs.github.com/en/enterprise-server@3.23/rest/commits/commits](https://docs.github.com/en/enterprise-server@3.23/rest/commits/commits), [docs.github.com/en/enterprise-server@3.23/rest/pulls/pulls](https://docs.github.com/en/enterprise-server@3.23/rest/pulls/pulls), [docs.github.com/en/enterprise-server@3.23/rest/pulls/reviews](https://docs.github.com/en/enterprise-server@3.23/rest/pulls/reviews), [docs.github.com/en/enterprise-server@3.23/rest/pulls/comments](https://docs.github.com/en/enterprise-server@3.23/rest/pulls/comments), [docs.github.com/en/enterprise-server@3.23/rest/releases/releases](https://docs.github.com/en/enterprise-server@3.23/rest/releases/releases), [docs.github.com/en/enterprise-server@3.23/rest/releases/assets](https://docs.github.com/en/enterprise-server@3.23/rest/releases/assets), [docs.github.com/en/enterprise-server@3.23/rest/actions/workflows](https://docs.github.com/en/enterprise-server@3.23/rest/actions/workflows), [docs.github.com/en/enterprise-server@3.23/rest/actions/workflow-runs](https://docs.github.com/en/enterprise-server@3.23/rest/actions/workflow-runs), [docs.github.com/en/enterprise-server@3.23/rest/actions/artifacts](https://docs.github.com/en/enterprise-server@3.23/rest/actions/artifacts), [docs.github.com/en/enterprise-server@3.23/rest/repos/repos](https://docs.github.com/en/enterprise-server@3.23/rest/repos/repos), [docs.github.com/en/enterprise-server@3.23/rest/collaborators/collaborators](https://docs.github.com/en/enterprise-server@3.23/rest/collaborators/collaborators), [docs.github.com/en/enterprise-server@3.23/rest/issues/labels](https://docs.github.com/en/enterprise-server@3.23/rest/issues/labels), [docs.github.com/en/enterprise-server@3.23/rest/issues/milestones](https://docs.github.com/en/enterprise-server@3.23/rest/issues/milestones), [docs.github.com/en/enterprise-server@3.23/rest/issues/assignees](https://docs.github.com/en/enterprise-server@3.23/rest/issues/assignees), [docs.github.com/en/enterprise-server@3.23/graphql/overview/about-the-graphql-api](https://docs.github.com/en/enterprise-server@3.23/graphql/overview/about-the-graphql-api), [docs.github.com/en/enterprise-server@3.23/graphql/guides/using-the-graphql-api-for-discussions](https://docs.github.com/en/enterprise-server@3.23/graphql/guides/using-the-graphql-api-for-discussions), [docs.github.com/en/enterprise-server@3.23/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects](https://docs.github.com/en/enterprise-server@3.23/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects), [docs.github.com/en/enterprise-server@3.23/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app](https://docs.github.com/en/enterprise-server@3.23/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app), [docs.github.com/en/enterprise-server@3.23/webhooks/webhook-events-and-payloads](https://docs.github.com/en/enterprise-server@3.23/webhooks/webhook-events-and-payloads).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/github_enterprise_server/issue` | `{ "title": "…", "repository"?: "acme/shop", "text"?, "person"?: "eddie", "kind"?: "Bug", "status"?, "assignees"?: [], "labels"?: [], "milestone"?, "fields"?: {}, "parent"?: "acme/shop#1" }` makes an issue as a person. It begins with the repositories acme/shop, acme/handbook, acme/tools, acme/payroll, mia/notes |
| `POST /_dev/github_enterprise_server/change` | `{ "issue": "acme/shop#2", "person"?: "eddie", "title"?, "text"?, "state"?: "open" or "completed" or "not_planned" or "duplicate", "status"?: "In review", "kind"?, "assignees"?: [], "labels"?: [], "milestone"?, "fields"?: { "Points": 3, "Customer": null } }` changes an issue as a person |
| `POST /_dev/github_enterprise_server/comment` | `{ "issue": "acme/shop#2", "text": "…", "person"?: "mia" }` comments on an issue or a pull request as a person |
| `POST /_dev/github_enterprise_server/delete` | `{ "issue": "acme/shop#3" }` deletes an issue |
| `POST /_dev/github_enterprise_server/file` | `{ "path": "README.md", "text": "…" or null, "repository"?: "acme/shop", "branch"?, "person"?: "eddie", "times"?: 5000 }` writes a file as a person, or deletes it. "times" repeats the text |
| `POST /_dev/github_enterprise_server/place` | `{ "path": "docs/shown.csv", "what": "link" or "repository" or "program", "to"?: "prices.csv", "repository"?: "acme/shop" }` puts a link to a file or another repository into the main branch, or makes a file one that somebody can start |
| `POST /_dev/github_enterprise_server/branch` | `{ "branch": "agent/prices", "repository"?: "acme/shop", "from"?: "main", "gone"?: true, "person"?: "eddie" }` makes a branch as a person, or deletes it |
| `POST /_dev/github_enterprise_server/tag` | `{ "tag": "v1.2", "repository"?: "acme/shop", "branch"?: "main" }` gives the last commit of a branch a name |
| `POST /_dev/github_enterprise_server/repository` | { "repository": "acme/shop", "archived"?: true, "name"?: "store", "labels"?: [], "milestones"?: [], "new"?: true, "person"?: "olivia" }: nobody can change it any more, or it gets another name, or labels and milestones. "new": this person makes it |
| `POST /_dev/github_enterprise_server/pull` | `{ "title": "…", "from": "round", "into"?: "main", "repository"?: "acme/shop", "text"?, "person"?: "eddie", "draft"?: true, "owner"?: "mia" }` asks to take a branch over. "owner": it comes from the copy of somebody else, and has the files of the branch with this name |
| `POST /_dev/github_enterprise_server/merge` | `{ "pull": "acme/shop#5", "person"?: "adam" }` takes a pull request over |
| `POST /_dev/github_enterprise_server/close` | `{ "pull": "acme/shop#5", "person"?: "eddie" }` closes a pull request without taking it over |
| `POST /_dev/github_enterprise_server/review` | `{ "pull": "acme/shop#5", "verdict": "APPROVED", "text"?, "person"?: "adam" }` says what somebody thinks of a pull request: APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED or PENDING |
| `POST /_dev/github_enterprise_server/remark` | `{ "pull": "acme/shop#5", "path": "src/checkout.ts", "line": 1, "text": "…", "answers"?: "5000003", "person"?: "adam", "settled"?: true }` writes something to a line of a pull request. "settled": and says that this talk is over |
| `POST /_dev/github_enterprise_server/check` | `{ "pull": "acme/shop#5", "name": "tests", "result": "success" or null }` says how a check of the last commit went. null: it runs |
| `POST /_dev/github_enterprise_server/guard` | { "repository": "acme/shop", "branch"?: "main", "on"?: false }: the branch takes a change by a pull request only |
| `POST /_dev/github_enterprise_server/release` | `{ "tag": "v1.1.0", "title"?, "text"?, "repository"?: "acme/tools", "draft"?: true, "preview"?: true, "files"?: { "tools.txt": "…" }, "person"?: "olivia" }` makes a release as a person. A file with null in place of its text is an upload that has broken off. Or { "publish": "…" } publishes a draft by its number |
| `POST /_dev/github_enterprise_server/workflow_run` | `{ "repository"?: "acme/tools", "workflow"?: "ci.yml", "result"?: "failure" or null while it runs, "branch"?, "title"?, "person"?: "mia", "job"?: "tests", "step"?, "log"?: "…" or null, "times"?: 5000, "artifacts"?: { "report": "…" } }` lets a workflow run after a push. With "run": what becomes of one that is there. "times" repeats the log |
| `POST /_dev/github_enterprise_server/workflow` | `{ "workflow": "ci.yml", "on": false, "repository"?: "acme/tools" }` switches a workflow off or on |
| `POST /_dev/github_enterprise_server/lock` | { "issue": "acme/shop#2", "on"?: false }: only those who may write in the repository comment on this issue, or everybody again |
| `POST /_dev/github_enterprise_server/discussion` | `{ "title": "…", "text"?, "category"?: "General", "repository"?: "acme/tools", "person"?: "eddie" }` begins a discussion as a person. With "discussion": "acme/tools#2" in place of the title: { "closed"?: "RESOLVED" or "OUTDATED" or "DUPLICATE" or null, "locked"?: true, "answer"?: "DC_…" or null }. With "on": the repository has discussions, or none |
| `POST /_dev/github_enterprise_server/discussion_comment` | `{ "discussion": "acme/tools#2", "text": "…", "answers"?: "DC_…", "person"?: "mia" }` writes in a discussion as a person. "answers": below this comment |
| `POST /_dev/github_enterprise_server/project` | `{ "title": "…", "owner"?: "acme", "fields"?: [{ "name": "Status", "type": "SINGLE_SELECT", "options": ["Todo"] }], "public"?: true, "person"?: "olivia" }` makes a project, which this person and the app can change. With "project": "acme/1" in place of the title: { "closed"?: true, "person"?: "mia", "role"?: "READ" or "WRITE" or null } |
| `POST /_dev/github_enterprise_server/project_entry` | `{ "project"?: "acme/1", "issue": "acme/shop#2" or "note": "…", "values"?: { "Status": "Done", "Effort": null }, "archived"?: true, "gone"?: true }` puts an issue, a pull request or a note into a project as a person, changes its fields there, or takes it out |
| `POST /_dev/github_enterprise_server/role` | `{ "person": "mia", "role": "READ" or "TRIAGE" or "WRITE" or "MAINTAIN" or "ADMIN" or null, "repository"?: "acme/shop" }` gives a person a role in a repository, or takes it away |
| `POST /_dev/github_enterprise_server/rights` | { "issues"?: "read", "contents"?: "none", "pulls"?, "checks"?, "actions"?, "administration"?, "discussions"?, "projects"? }: what the tokens of the app may do from now on. What is not named may be done |
| `POST /_dev/github_enterprise_server/app_key` | nothing: an administrator makes a private key of the app, and the answer has it |
| `POST /_dev/github_enterprise_server/webhook` | { "request_url": "http://127.0.0.1:…", "secret": "…", "repository"?: "acme/shop" }: an administrator enters a webhook. An empty address: there is none any more |
| `POST /_dev/github_enterprise_server/version` | `{ "version": "3.23" or "3.22" or "3.21" or "3.19" }` makes it a server of this version, and it begins anew. Without the command it is the first one |
| `POST /_dev/github_enterprise_server/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/github_enterprise_server/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/github_enterprise_server/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Linear

`linear`, at `/api.linear.app`, `/linear.app`, `/uploads.linear.app`.

| It refuses | The answer | Document |
| --- | --- | --- |
| No token, one that ended, or a personal key with "Bearer" in front of it | 401 AUTHENTICATION_ERROR | [linear.app](https://linear.app/developers/graphql#authentication) |
| A question that does not fit the schema | 400 GRAPHQL_VALIDATION_FAILED | [linear.app](https://linear.app/developers/graphql#error-handling) |
| An issue, a comment or a team that is not there, or that this account may not see | 200 with errors: "Entity not found" | [linear.app](https://linear.app/developers/graphql#error-handling) |
| A change outside the scopes of the token | 200 with errors: FORBIDDEN | [linear.app](https://linear.app/developers/oauth-2-0-authentication#redirect-user-access-requests-to-linear) |
| A state or a label of another team, a group of labels as a label, two labels of one group, a project without the team | 200 with errors: INVALID_INPUT | [github.com](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql) |
| A second issue or comment with a number that is there already, or a number that is no UUID of version 4 | 200 with errors | [github.com](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql) |
| An answer to an answer: only the first comment of a thread takes one | 200 with errors: INVALID_INPUT | [github.com](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql) |
| The comment of somebody else, to change it | 200 with errors: FORBIDDEN | [linear.app](https://linear.app/developers/graphql#error-handling) |
| More than 250 entries on a page | 200 with errors: INVALID_INPUT | [linear.app](https://linear.app/developers/pagination) |
| A question of more than 10,000 points | 400 | [linear.app](https://linear.app/developers/rate-limiting#maximum-complexity) |
| More calls in an hour than 2,500 with a personal key, or 5,000 of a program | 429 RATELIMITED with Retry-After | [linear.app](https://linear.app/developers/rate-limiting#api-request-limits) |
| A webhook made, seen or deleted by somebody who is no administrator, by a key without the scope admin, or by a program | 200 with errors: FORBIDDEN | [linear.app](https://linear.app/developers/webhooks) |
| A webhook without a team and without allPublicTeams, for something that is not told, with an address that is not https, or a second one with the same address | 200 with errors | [linear.app](https://linear.app/developers/webhooks) |
| A program that signs in for itself, when that is turned off for it | 400 "Client does not support the client_credentials grant type" | [linear.app](https://linear.app/developers/oauth-2-0-authentication#client-credentials-tokens) |
| A token of a program after it asked for one with other scopes | 401 | [linear.app](https://linear.app/developers/oauth-2-0-authentication#client-credentials-tokens) |
| A program as the person who has an issue, or as its agent without the scope app:assignable | 200 with errors: INVALID_INPUT | [linear.app](https://linear.app/developers/agents) |
| What an agent says without a session of its own, in a form that is none, or with a signal that does not go with it | 200 with errors | [linear.app](https://linear.app/developers/agent-interaction) |
| A second label with a name that the team or the workspace has | 200 with errors: "duplicate label name" | [github.com](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql) |
| A file without the sign-in | 401 | [linear.app](https://linear.app/developers/file-storage-authentication) |

It does not play: documents, initiatives, project updates, customers and releases; templates, and what a team does by itself, such as closing an old issue; the upload of a file; the webhook of an app itself, with its AgentSessionEvent: an agent finds its sessions by asking; changes in the history that are put together; an old refresh token that is taken once more for 30 minutes.

It follows these documents, read on 2026-12-28: [linear.app/developers/graphql](https://linear.app/developers/graphql), [linear.app/developers/filtering](https://linear.app/developers/filtering), [linear.app/developers/pagination](https://linear.app/developers/pagination), [linear.app/developers/oauth-2-0-authentication](https://linear.app/developers/oauth-2-0-authentication), [linear.app/developers/oauth-actor-authorization](https://linear.app/developers/oauth-actor-authorization), [linear.app/developers/webhooks](https://linear.app/developers/webhooks), [linear.app/developers/file-storage-authentication](https://linear.app/developers/file-storage-authentication), [linear.app/developers/rate-limiting](https://linear.app/developers/rate-limiting).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/linear/issue` | `{ "title": "…", "team"?: "ENG", "person"?: "eddie", "text"?, "state"?: "Todo", "assignee"?: "mia", "agent"?: "acme-agents", "labels"?: ["Bug"], "priority"?: 1, "due"?, "estimate"?, "parent"?: "ENG-1", "project"?, "cycle"?: 12 }` makes an issue as a person |
| `POST /_dev/linear/change` | `{ "issue": "ENG-2", "person"?: "eddie", "team"?: "OPS", "title"?, "text"?, "state"?: "Todo", "assignee"?: "mia", "agent"?: "acme-agents", "labels"?: ["Bug"], "priority"?: 1, "due"?, "estimate"?, "parent"?: "ENG-1", "project"?, "cycle"?: 12 }` changes an issue as a person. A change in its first three minutes is not in its history |
| `POST /_dev/linear/delete` | `{ "issue": "ENG-3", "person"?: "eddie" }` puts an issue into the trash |
| `POST /_dev/linear/restore` | `{ "issue": "ENG-3", "person"?: "eddie" }` takes it out of the trash again |
| `POST /_dev/linear/archive` | `{ "issue": "ENG-3", "person"?: "eddie", "in"?: false }` puts an issue away, or brings it back. Linear does that by itself with what was closed long ago |
| `POST /_dev/linear/new_team` | `{ "key": "WEB", "name": "Web", "private"?: true }` makes a team |
| `POST /_dev/linear/new_label` | `{ "name": "Vouchers", "team"?: "ENG" }` makes a label, for every team or for one |
| `POST /_dev/linear/rename_team` | { "team": "ENG", "to": "PLAT", "name"?: "Platform" }: the key of a team, and of all its issues, is another one. The old one still finds them |
| `POST /_dev/linear/edit_comment` | `{ "comment": "its number", "text"?: "…" }` changes a comment as the person who wrote it. Without a text it is deleted |
| `POST /_dev/linear/stop` | { "issue": "ENG-2", "person"?: "mia" }: a person presses Stop at the agent of an issue |
| `POST /_dev/linear/dismiss` | { "issue": "ENG-2", "person"?: "mia" }: a person sends the agent of an issue away |
| `POST /_dev/linear/comment` | `{ "issue": "ENG-2", "text": "…", "person"?: "mia", "parent"?: "its number" }` comments on an issue as a person |
| `POST /_dev/linear/member` | `{ "person": "mia", "team"?: "PAY", "in"?: false }` takes a person into a team, or out of it. A private team is seen by its members only. With "has_left": true, the person has left the company |
| `POST /_dev/linear/state` | `{ "team": "ENG", "name": "Todo", "to": "Ready" }` gives a state of a team another name |
| `POST /_dev/linear/webhook` | { "request_url": "http://127.0.0.1:…", "secret"?: "…", "team"?: "ENG" }: an administrator enters a webhook, without a team for all public ones. Linear thinks of the secret, and tells it, where none is given. An empty address: there is none any more |
| `POST /_dev/linear/webhook_off` | nothing: Linear turns off every webhook, as it does with one whose address never answers |
| `POST /_dev/linear/key` | `{ "person": "eddie", "scopes": ["read"], "teams"?: ["ENG"], "key"?: "…" }` makes a personal key that may do less than the person, also with a text of your own. The usual one has every scope: `made-up-linear-token-of-<person>` |
| `POST /_dev/linear/client_credentials` | { "on": false }: whether the program can sign in for itself. That is turned on in its settings |
| `POST /_dev/linear/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/linear/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/linear/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Asana

`asana`, at `/app.asana.com`, `/asana-user-private-us-east-1.s3.amazonaws.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| No token, or one that ended | 401 Not Authorized | [developers.asana.com](https://developers.asana.com/docs/errors) |
| A call outside the scopes of the token | 403 | [developers.asana.com](https://developers.asana.com/docs/oauth#oauth-scopes) |
| A task or a project that is not there | 404 Unknown object | [developers.asana.com](https://developers.asana.com/docs/errors) |
| A private project of others, and a task in it | 403 | [developers.asana.com](https://developers.asana.com/docs/errors) |
| A list without a workspace, a project or an assignee, or with two of them | 400 | [developers.asana.com](https://developers.asana.com/reference/gettasks) |
| More than 100 entries on a page, or an offset that no list gave | 400 | [developers.asana.com](https://developers.asana.com/docs/pagination) |
| A body that is not in "data" | 400 | [developers.asana.com](https://developers.asana.com/docs/inputoutput-options) |
| HTML that is not well-formed, a tag that is not supported there, a heading or a quotation in a list, a list in a quotation | 400 XML is invalid | [developers.asana.com](https://developers.asana.com/docs/rich-text#writing-rich-text) |
| A field that the projects of the task do not have, a choice that is switched off, a value of the wrong kind | 400 | [developers.asana.com](https://developers.asana.com/docs/custom-fields-guide) |
| A start without the due date beside it | 400 | [developers.asana.com](https://developers.asana.com/reference/updatetask) |
| An answer to an answer | 400 | [developers.asana.com](https://developers.asana.com/reference/createstoryfortask) |
| A comment of somebody else, to delete it | 403 | [developers.asana.com](https://developers.asana.com/reference/deletestory) |
| The search, own fields, templates and dates of projects on a free plan, portfolios and goals below Advanced, allocations below Enterprise | 402 Payment Required | [developers.asana.com](https://developers.asana.com/docs/errors) |
| A template without a day for each of its dates | 422 | [developers.asana.com](https://developers.asana.com/reference/instantiateproject) |
| New dates of a copy without `task_dates`, or with a beginning and an end | 400 | [developers.asana.com](https://developers.asana.com/reference/duplicateproject) |
| A project of an organisation without a team, or in a team of others | 400 or 403 | [developers.asana.com](https://developers.asana.com/reference/createproject) |
| A section with tasks in it, or the last one of a project, to delete it | 400 | [developers.asana.com](https://developers.asana.com/reference/deletesection) |
| The number of a goal that Asana works out itself, or of a goal without one | 400 | [developers.asana.com](https://developers.asana.com/reference/updategoalmetric) |
| A second field with the same name, and the last choice of a field that is still offered, to hide it | 400 | [developers.asana.com](https://developers.asana.com/reference/createcustomfield) |
| A sign-in that asks for `default` and for single scopes | 400 forbidden_scopes | [developers.asana.com](https://developers.asana.com/docs/oauth#forbidden-scopes-despite-full-permissions) |
| More than 1,500 calls in a minute, 150 on a free plan, or 60 of the search | 429 with Retry-After | [developers.asana.com](https://developers.asana.com/docs/rate-limits) |
| A link to a file after two minutes, or with a sign-in beside it | 403 or 400 of the store | [developers.asana.com](https://developers.asana.com/reference/getattachment) |

It does not play: webhooks, whose address has to answer a handshake, and the stream of events; milestones, approvals, own types of tasks, and members of portfolios and goals; the limits for calls at the same time and for costly questions; the web pages, and what a rule of a project does by itself; a request with a field or an `opt_fields` that it does not know is refused here, and Asana takes no notice of some.

It follows these documents, read on 2026-12-31: [developers.asana.com/reference/rest-api-reference](https://developers.asana.com/reference/rest-api-reference), [developers.asana.com/docs/rich-text](https://developers.asana.com/docs/rich-text), [developers.asana.com/docs/errors](https://developers.asana.com/docs/errors), [developers.asana.com/docs/rate-limits](https://developers.asana.com/docs/rate-limits), [developers.asana.com/docs/oauth](https://developers.asana.com/docs/oauth), [developers.asana.com/docs/oauth-scopes](https://developers.asana.com/docs/oauth-scopes), [developers.asana.com/docs/custom-fields-guide](https://developers.asana.com/docs/custom-fields-guide), [forum.asana.com/t/no-more-parsing-story-text-new-fields-on-stories/42924](https://forum.asana.com/t/no-more-parsing-story-text-new-fields-on-stories/42924).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/asana/task` | `{ "name": "…", "person"?: "mia", "project"?: "Website", "section"?: "To do", "html"?: "<body>…</body>", "assignee"?: "eddie", "parent"?: "its number or name", "due"?: "2027-04-30" }` makes a task as a person. With "parent", it is a subtask and in no project |
| `POST /_dev/asana/change` | `{ "task": "its number or name", "person"?: "mia", "name"?, "html"?, "assignee"?: "eddie" or null, "done"?: true, "due"?: "2027-04-30" or null, "priority"?: "High", "project"?: "Website", "section"?: "Doing" }` changes a task as a person |
| `POST /_dev/asana/comment` | `{ "task": "its number or name", "text": "…", "person"?: "mia" }` comments on a task as a person |
| `POST /_dev/asana/delete` | `{ "task": "its number or name" }` puts a task into the trash |
| `POST /_dev/asana/plan` | { "plan": "free" }, or "starter", "advanced", "enterprise": what the workspace pays for. On a free plan there is no search, no field of your own and no template, and fewer calls |
| `POST /_dev/asana/jobs` | { "seconds"?: 60, "break"?: 1 }: so long a copy of a project or of a task takes, and so many of the next ones break in the middle |
| `POST /_dev/asana/organization` | { "is": false }: the workspace is one without teams |
| `POST /_dev/asana/team` | `{ "name": "…" }` makes a team in which nobody is yet |
| `POST /_dev/asana/portfolios` | `{ "count": 120 }` makes so many more portfolios of Olivia |
| `POST /_dev/asana/template` | `{ "name": "Fair", "tasks": 40, "sections": ["Before", "After"], "date"?: "Day of the fair" }` makes a template whose tasks follow each other day by day, or { "name": "…", "gone": true } takes one away |
| `POST /_dev/asana/state` | `{ "project"?: "Website", "state": "at_risk", "title": "…", "text"?: "…", "person"?: "adam" }` writes as a person how a project stands |
| `POST /_dev/asana/project` | `{ "name": "…", "person"?: "mia", "sections"?: ["To do"], "private"?: true }` makes a project as a person |
| `POST /_dev/asana/member` | `{ "people": ["mia"], "project": "Salaries" }` says who sees a private project |
| `POST /_dev/asana/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/asana/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/asana/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Trello

`trello`, at `/api.trello.com`, `/trello-attachments.s3.amazonaws.com`, `/auth.atlassian.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A wrong API key or a wrong token | 401 with "invalid key" or "invalid token" as plain words | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/) |
| A key or a token in the address | 400, only here | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/#authorization-header) |
| A private board, a card on it, and a change by somebody who only observes | 401 "unauthorized … permission requested" | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/status-codes/) |
| A call outside the scopes of a token of OAuth 2.0 | 401 | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/oauth-2-0/client-configuration/) |
| A sign-in without "prompt" or without PKCE | a page that says so | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/oauth-2-0/using-oauth-2-with-a-confidential-client/) |
| A refresh token that was used before | 400 invalid_grant | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/oauth-2-0/using-oauth-2-with-a-confidential-client/) |
| A number that is none | 400 "invalid id" | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/status-codes/) |
| A card, a list or a comment that is not there | 404 | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/status-codes/) |
| A text of more than 16,384 characters | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/object-definitions/#card-object) |
| Somebody or a label that is not on the board, a list of another board | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/rest/api-group-cards/#api-cards-post) |
| A value of an own field that is no text, or of the wrong kind, and an own field where they are switched off | 400 and 403 | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/getting-started-with-custom-fields/) |
| A kind of deed that only a webhook tells, such as addLabelToCard | 400, only here: Trello leaves it out | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/action-types/) |
| More than 1,000 entries of a list | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/nested-resources/) |
| More than 100 calls in 10 seconds of a token, 300 of a key, or 100 of /members/ and 100 of /search in 900 seconds | 429 without Retry-After | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/rate-limits/) |
| A change in a workspace that is locked because it holds more than its plan allows | 401 "Unauthorized for read-only workspace" | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/status-codes/) |
| More than 10 open boards in a workspace without a paid plan | 403 "Cannot create board as organization is at its board limit"; the status is only here, no document has it | [trello.com](https://trello.com/pricing) |
| More open lists, labels or own fields than a board holds | 401 "BOARD_TOO_MANY_OPEN_LISTS", and 403 with a code of the same kind for the other two | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/limits/) |
| An own field in a workspace without a paid plan, and somebody who only observes in one without Premium | 403, only here: no document has the words | [trello.com](https://trello.com/pricing) |
| A choice for an own field that has none, and a field of a kind that is none | 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/rest/api-group-customfields/#api-customfields-id-options-post) |
| A list, a label, an own field or a person of a board by somebody who may not | 401 "unauthorized … permission requested" | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/status-codes/) |
| Taking the last administrator off a board | 400, only here | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/rest/api-group-boards/#api-boards-id-members-idmember-put) |
| A vote where the board allows none, and a second vote of the same person | 401 and 400 | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/rest/api-group-cards/#api-cards-id-membersvoted-post) |
| A change of who is on a board without the scope "write:board:membership:trello" | 401 | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/rest/api-group-boards/#api-boards-id-members-idmember-put) |
| A link to a file after a minute, or with a sign-in beside it | 403 or 400 of the store | [developer.atlassian.com](https://developer.atlassian.com/cloud/trello/guides/rest-api/object-definitions/) |

It does not play: Webhooks, which Trello signs with SHA-1; Power-Ups beside own fields and votes, Butler and stickers; Making and changing workspaces, and invitations by mail; Covers and places; The limits of how many cards a board holds.

It follows these documents, read on 2026-12-31: [developer.atlassian.com/cloud/trello/rest](https://developer.atlassian.com/cloud/trello/rest/), [developer.atlassian.com/cloud/trello/guides/rest-api/authorization](https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/), [developer.atlassian.com/cloud/trello/guides/oauth-2-0/using-oauth-2-with-a-confidential-client](https://developer.atlassian.com/cloud/trello/guides/oauth-2-0/using-oauth-2-with-a-confidential-client/), [developer.atlassian.com/cloud/trello/guides/rest-api/nested-resources](https://developer.atlassian.com/cloud/trello/guides/rest-api/nested-resources/), [developer.atlassian.com/cloud/trello/guides/rest-api/action-types](https://developer.atlassian.com/cloud/trello/guides/rest-api/action-types/), [developer.atlassian.com/cloud/trello/guides/rest-api/getting-started-with-custom-fields](https://developer.atlassian.com/cloud/trello/guides/rest-api/getting-started-with-custom-fields/), [developer.atlassian.com/cloud/trello/guides/rest-api/rate-limits](https://developer.atlassian.com/cloud/trello/guides/rest-api/rate-limits/), [developer.atlassian.com/cloud/trello/guides/rest-api/status-codes](https://developer.atlassian.com/cloud/trello/guides/rest-api/status-codes/), [developer.atlassian.com/cloud/trello/guides/rest-api/limits](https://developer.atlassian.com/cloud/trello/guides/rest-api/limits/), [support.atlassian.com/trello/docs/searching-for-cards-all-boards](https://support.atlassian.com/trello/docs/searching-for-cards-all-boards/).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/trello/card` | `{ "name": "…", "person"?: "mia", "board"?: "Website", "list"?: "To do", "desc"?, "members"?: ["eddie"], "due"?: "2027-04-30T10:00:00Z" }` makes a card as a person |
| `POST /_dev/trello/change` | `{ "card": "its number or name", "person"?: "mia", "name"?, "desc"?, "due"?: "…" or null, "done"?: true, "closed"?: true, "members"?: ["mia"], "board"?: "Office move", "list"?: "Done", "priority"?: "Low" }` changes a card as a person |
| `POST /_dev/trello/comment` | `{ "card": "its number or name", "text": "…", "person"?: "mia" }` comments on a card as a person |
| `POST /_dev/trello/delete` | `{ "card": "its number or name", "person"?: "mia" }` deletes a card for good |
| `POST /_dev/trello/list` | `{ "list": "Done", "board"?: "Website", "closed": true }` archives a list, with the cards that stand in it |
| `POST /_dev/trello/board` | `{ "board": "Website", "closed"?: true, "fields"?: false }` closes a board, or switches its own fields off |
| `POST /_dev/trello/member` | `{ "person": "eddie", "board": "Salaries", "role"?: "normal", "admin", "observer" or "none" }` says who is on a board |
| `POST /_dev/trello/workspace` | `{ "workspace": "Shops", "plan"?: "free", "standard" or "premium", "read_only"?: true, "person"?: "victor", "role"?: "normal", "admin" or "none" }` says what a workspace has paid for, whether it is locked, and who is in it |
| `POST /_dev/trello/new_board` | `{ "name": "…", "person"?: "mia", "workspace"?: "Shops", "lists"?: 3, "cards"?: 0, "level"?: "org", "private" or "public", "voting"?: "members" }` makes a board as a person, on which everybody of the workspace is, with so many cards in its first list |
| `POST /_dev/trello/settings` | `{ "board": "Website", "level"?: "org", "private" or "public", "voting"?: "members", "invitations"?: "admins" }` says who sees a board, who votes there and who invites others |
| `POST /_dev/trello/new_list` | `{ "name": "Later", "board"?: "Website", "person"?: "mia" }` makes a list at the end of a board |
| `POST /_dev/trello/vote` | `{ "card": "its number or name", "person"?: "mia" }` votes for a card as a person |
| `POST /_dev/trello/tick` | `{ "card": "its number or name", "item": "its title", "done"?: true, "person"?: "mia" }` ticks an item of a checklist as a person, or takes the tick away |
| `POST /_dev/trello/move_list` | `{ "list": "To do", "board"?: "Website", "to": "Done" }` moves all cards of a list into another one of the same board, as Mia |
| `POST /_dev/trello/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/trello/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/trello/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### ClickUp

`clickup`, at `/api.clickup.com`, `/app.clickup.com`, `/t9010000001.p.clickup-attachments.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| No token, or a wrong one | 400 OAUTH_017 and 401 OAUTH_025 | [developer.clickup.com](https://developer.clickup.com/docs/common_errors) |
| Another workspace, a private space, and a task or a list that is not there | 401 OAUTH_027 "Team not authorized" | [developer.clickup.com](https://developer.clickup.com/docs/common_errors) |
| A task that was deleted | 404 ITEM_013 | [developer.clickup.com](https://developer.clickup.com/reference/gettask) |
| A change by somebody who only looks, and somebody else's comment | 401 | [developer.clickup.com](https://developer.clickup.com/reference/updatetask) |
| A sign-in of an unknown program, or a code that was used before | a page that says so, and 400 | [developer.clickup.com](https://developer.clickup.com/docs/authentication) |
| A task without a name, a state that the list does not have, a priority of 5 | 400 | [developer.clickup.com](https://developer.clickup.com/reference/createtask) |
| A subtask in another list than its task | 400 | [developer.clickup.com](https://developer.clickup.com/reference/createtask) |
| A body that is no JSON, and a field or a filter that is not known | 400, the second one only here | [developer.clickup.com](https://developer.clickup.com/docs/faq) |
| A value of an own field that is of the wrong kind, and a field that the list does not have | 400 | [developer.clickup.com](https://developer.clickup.com/docs/customfields) |
| Moving a subtask, and moving a task to a list without its state and without saying which one it gets | 400 | [developer.clickup.com](https://developer.clickup.com/docs/move-a-task-to-a-new-list) |
| A comment with a look that comments do not have, or with nobody behind a tag | 400 | [developer.clickup.com](https://developer.clickup.com/docs/comment-formatting) |
| "start" of a page of comments without "start_id" | 400 | [developer.clickup.com](https://developer.clickup.com/docs/task-comments-pagination) |
| How long tasks have their state, when the workspace has that switched off | 400 | [developer.clickup.com](https://developer.clickup.com/reference/getbulktaskstimeinstatus) |
| A second webhook with the same address | 400 OAUTH_171 | [developer.clickup.com](https://developer.clickup.com/docs/common_errors) |
| More than 100 calls in a minute of one token | 429 APP_002 with X-RateLimit-Reset | [developer.clickup.com](https://developer.clickup.com/docs/rate-limits) |
| A sign-in beside the link to a file | 400, only here | [developer.clickup.com](https://developer.clickup.com/docs/attachments) |

It does not play: Docs, Chat, goals, views, time and guests; Making spaces, folders, lists and fields; Tasks in more than one list, dependencies and other kinds of tasks; Fields that belong to a folder or to the whole workspace; Webhooks of a folder or of one task, and what becomes of one that fails too often; The limits of a plan, such as 60 uses of own fields.

It follows these documents, read on 2026-12-29: [developer.clickup.com/docs/authentication](https://developer.clickup.com/docs/authentication), [developer.clickup.com/docs/tasks](https://developer.clickup.com/docs/tasks), [developer.clickup.com/docs/customfields](https://developer.clickup.com/docs/customfields), [developer.clickup.com/docs/comment-formatting](https://developer.clickup.com/docs/comment-formatting), [developer.clickup.com/docs/task-comments-pagination](https://developer.clickup.com/docs/task-comments-pagination), [developer.clickup.com/docs/move-a-task-to-a-new-list](https://developer.clickup.com/docs/move-a-task-to-a-new-list), [developer.clickup.com/docs/webhooks](https://developer.clickup.com/docs/webhooks), [developer.clickup.com/docs/webhooksignature](https://developer.clickup.com/docs/webhooksignature), [developer.clickup.com/docs/webhooktaskpayloads](https://developer.clickup.com/docs/webhooktaskpayloads), [developer.clickup.com/docs/rate-limits](https://developer.clickup.com/docs/rate-limits), [developer.clickup.com/docs/common_errors](https://developer.clickup.com/docs/common_errors), [developer.clickup.com/reference/gettasks](https://developer.clickup.com/reference/gettasks), [developer.clickup.com/reference/getfilteredteamtasks](https://developer.clickup.com/reference/getfilteredteamtasks), [developer.clickup.com/reference/movetask](https://developer.clickup.com/reference/movetask).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/clickup/task` | `{ "name": "…", "person"?: "mia", "list"?: "Shop", "space"?: "Product", "text"?, "assignees"?: ["eddie"], "tags"?: ["urgent"], "status"?, "due"?: "2027-04-30T10:00:00Z", "parent"?: "a task" }` makes a task as a person |
| `POST /_dev/clickup/change` | `{ "task": "its number or name", "person"?: "mia", "name"?, "text"?, "status"?: "in review", "priority"?: 1, "due"?: "…" or null, "assignees"?: ["mia"], "tags"?: ["urgent"], "archived"?: true, "area"?: "Blog" }` changes a task as a person |
| `POST /_dev/clickup/move` | `{ "task": "its number or name", "list": "Ideas", "space"?: "Product", "person"?: "mia" }` moves a task to another list |
| `POST /_dev/clickup/comment` | `{ "task": "its number or name", "text": "…", "person"?: "mia", "answerTo"?: "the number of a comment" }` comments on a task as a person |
| `POST /_dev/clickup/delete` | `{ "task": "its number or name" }` puts a task into the trash |
| `POST /_dev/clickup/times` | `{ "on": false }` switches off that ClickUp says how long a task has its state |
| `POST /_dev/clickup/webhook` | { "request_url": "http://127.0.0.1:…", "secret": "…", "list"?: "Shop", "space"?: "Product", "events"?: ["taskCreated"] }: a webhook with this secret, without a list for the whole workspace. An empty address: there is none any more |
| `POST /_dev/clickup/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/clickup/expire_tokens` | nothing: every token of a sign-in ends now. Personal tokens stay |

### Notion

`notion`, at `/api.notion.com`, `/s3.us-west-2.amazonaws.com`, `/app.notion.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| No token, or a wrong one | 401 unauthorized | [developers.notion.com](https://developers.notion.com/reference/status-codes) |
| No "Notion-Version", or another one | 400 missing_version and 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/versioning) |
| A page, a database or a comment that is not there, or that the sign-in may not see | 404 object_not_found | [developers.notion.com](https://developers.notion.com/reference/status-codes) |
| A change by somebody who may only read | 403 restricted_resource | [developers.notion.com](https://developers.notion.com/reference/capabilities) |
| The list of people with a personal token | 403 restricted_resource | [developers.notion.com](https://developers.notion.com/reference/get-users) |
| A body that is no JSON, and a field that is not known | 400 invalid_json and 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/status-codes) |
| A field that the database does not have, a value of another kind, and a state that is not there | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/page-property-values) |
| A text of more than 2,000 characters in one piece of a field or a comment | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/request-limits) |
| A filter with two conditions, or one that the kind of the field does not have | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/filter-data-source-entries) |
| Markdown that cannot be read, such as an image inside a line of text | 400 validation_error "Markdown errors blocked parsing" | [developers.notion.com](https://developers.notion.com/guides/data-apis/migrate-to-notion-flavored-markdown) |
| A new text without the pages below, unless "allow_deleting_content" is there | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/update-page-markdown) |
| A new text for a page that is kept in another place | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/update-page-markdown) |
| A change of a page in the trash, but for taking it out | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/trash-page) |
| A page that is moved below itself | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/move-page) |
| Deleting a comment of somebody else | 404 object_not_found | [developers.notion.com](https://developers.notion.com/reference/delete-a-comment) |
| A comment with "rich_text" and "markdown", or for a page and a discussion | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/create-a-comment) |
| A new database without a title among its fields, and one below a page in the trash | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/create-database) |
| A field of a database with a name that is there already, with the settings of two kinds, or with a relation or a field that is not there | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/update-data-source-properties) |
| Another kind for the title, for a place, or a title that is deleted | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/update-data-source-properties) |
| More than 1,000 choices, and a choice with a comma | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/property-object) |
| A formula that cannot be read, or with a field that is not there | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/property-object) |
| A text beside a template, a template that is not there, and the default one of a database without one | 400 validation_error | [developers.notion.com](https://developers.notion.com/guides/data-apis/creating-pages-from-templates) |
| More than 100 blocks at once, lists that lie more than two levels deep, and a language that is not known | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/patch-block-children) |
| A block as one of another type | 400 validation_error | [developers.notion.com](https://developers.notion.com/reference/update-a-block) |
| A change of a block in the trash, but for taking it out | 404 object_not_found | [developers.notion.com](https://developers.notion.com/reference/update-a-block) |
| A file that was not sent yet, or that was made more than an hour ago | 400 validation_error | [developers.notion.com](https://developers.notion.com/guides/data-apis/uploading-small-files) |
| A sign-in of an unknown program, a code that was used before, and a token request that is no JSON | a page that says so, 400 invalid_grant and 400 invalid_json | [developers.notion.com](https://developers.notion.com/reference/create-a-token) |
| A link to a file after an hour, or with a sign-in beside it | 403 and 400 | [developers.notion.com](https://developers.notion.com/reference/file-object) |
| More than 180 calls in a minute, or more than three questions to a database in a second | 429 rate_limited with Retry-After | [developers.notion.com](https://developers.notion.com/reference/request-limits) |

It does not play: Versions of the API before 2026-12-01; Databases of a type that Notion knows, and more than one table in a new database; Views, agents, teamspaces and guests; Adding columns, synced blocks and tables of contents as blocks, and deleting a row of a table; The commands update_content and anchors of a text; Files over 20 MB and files from an address; Editing a comment, and comments that are done; Buttons, verifications and the values of places; Formulas but for numbers, texts, if and format, and some functions of a rollup; Which values Notion keeps when a field changes its kind: its documents say that some cannot be read, and here most are lost; That events about one page are put together for a minute; An answer 503 after a change was saved.

It follows these documents, read on 2026-12-31: [developers.notion.com/reference/authentication](https://developers.notion.com/reference/authentication), [developers.notion.com/guides/get-started/authorization](https://developers.notion.com/guides/get-started/authorization), [developers.notion.com/reference/versioning](https://developers.notion.com/reference/versioning), [developers.notion.com/reference/post-search](https://developers.notion.com/reference/post-search), [developers.notion.com/reference/query-a-data-source](https://developers.notion.com/reference/query-a-data-source), [developers.notion.com/reference/filter-data-source-entries](https://developers.notion.com/reference/filter-data-source-entries), [developers.notion.com/reference/page-property-values](https://developers.notion.com/reference/page-property-values), [developers.notion.com/reference/post-page](https://developers.notion.com/reference/post-page), [developers.notion.com/reference/patch-page](https://developers.notion.com/reference/patch-page), [developers.notion.com/reference/move-page](https://developers.notion.com/reference/move-page), [developers.notion.com/reference/create-database](https://developers.notion.com/reference/create-database), [developers.notion.com/reference/update-database](https://developers.notion.com/reference/update-database), [developers.notion.com/reference/property-object](https://developers.notion.com/reference/property-object), [developers.notion.com/reference/update-data-source-properties](https://developers.notion.com/reference/update-data-source-properties), [developers.notion.com/reference/list-data-source-templates](https://developers.notion.com/reference/list-data-source-templates), [developers.notion.com/guides/data-apis/creating-pages-from-templates](https://developers.notion.com/guides/data-apis/creating-pages-from-templates), [developers.notion.com/reference/block](https://developers.notion.com/reference/block), [developers.notion.com/reference/patch-block-children](https://developers.notion.com/reference/patch-block-children), [developers.notion.com/reference/update-a-block](https://developers.notion.com/reference/update-a-block), [developers.notion.com/reference/delete-a-block](https://developers.notion.com/reference/delete-a-block), [developers.notion.com/reference/get-users](https://developers.notion.com/reference/get-users), [developers.notion.com/reference/retrieve-page-markdown](https://developers.notion.com/reference/retrieve-page-markdown), [developers.notion.com/reference/update-page-markdown](https://developers.notion.com/reference/update-page-markdown), [developers.notion.com/guides/data-apis/notion-flavored-markdown](https://developers.notion.com/guides/data-apis/notion-flavored-markdown), [developers.notion.com/reference/create-a-comment](https://developers.notion.com/reference/create-a-comment), [developers.notion.com/guides/data-apis/uploading-small-files](https://developers.notion.com/guides/data-apis/uploading-small-files), [developers.notion.com/reference/webhooks](https://developers.notion.com/reference/webhooks), [developers.notion.com/reference/webhooks-events-delivery](https://developers.notion.com/reference/webhooks-events-delivery), [developers.notion.com/reference/request-limits](https://developers.notion.com/reference/request-limits), [developers.notion.com/reference/status-codes](https://developers.notion.com/reference/status-codes).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/notion/page` | `{ "title": "…", "person"?: "mia", "database"?: "Tasks", "below"?: "Handbook", "text"?: "Markdown", "values"?: { "Status": "Done", "Effort": 3 } }` makes a page as a person or as "connection", a row when it names a database |
| `POST /_dev/notion/template` | `{ "title": "…", "database": "Tasks", "text"?: "Markdown", "values"?: { "Status": "Done" }, "is_default"?: true }` makes a template for new rows of a database, as people do in Notion |
| `POST /_dev/notion/slow` | `{ "looks": 1 }` says how many looks at a page from a template find it still blank, before Notion has filled it |
| `POST /_dev/notion/change` | `{ "page": "its number or title", "person"?: "mia", "title"?, "text"?: "Markdown", "values"?: { "Status": "Done" } }` changes a page as a person |
| `POST /_dev/notion/comment` | `{ "page": "its number or title", "text": "Markdown in one line", "person"?: "mia", "answerTo"?: "the number of a comment" }` comments on a page as a person |
| `POST /_dev/notion/trash` | `{ "page": "its number or title", "out"?: true }` puts a page into the trash, or takes it out |
| `POST /_dev/notion/webhook` | { "request_url": "http://127.0.0.1:…", "types"?: ["page.created"] }: a subscription, whose verification_token goes to the address. With "secret" it is on at once, with this token. An empty address: there is none any more |
| `POST /_dev/notion/verify` | { "token": "secret_…" }: somebody types the verification_token into Notion, and the subscription with it is on |
| `POST /_dev/notion/revoke` | { "person": "mia" }: the person takes the access of the connection away |
| `POST /_dev/notion/expire_tokens` | nothing: every token of a sign-in ends now. Personal tokens and the refresh tokens stay |

### Calendly: kinds of dates, free times, links and dates

`calendly`, at `/api.calendly.com`, `/auth.calendly.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A request without the scope that it needs | 403 "Insufficient scope" with required_scopes | [developer.calendly.com](https://developer.calendly.com/docs/authentication/scopes) |
| The dates of the whole company for somebody who is no administrator | 403 "You do not have permission" | [developer.calendly.com](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/list-scheduled-events) |
| Free times from now or earlier, and for more than 31 days | 400 "Invalid Argument" with the field | [developer.calendly.com](https://developer.calendly.com/api-docs/calendly-api/event-types/list-event-type-available-times) |
| A date that is over, or canceled already | 403 "Event in the past", "Event is already canceled" | [developer.calendly.com](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/create-scheduled-event-cancellation) |
| A page of consent without a code_challenge | 400 | [developer.calendly.com](https://developer.calendly.com/docs/authentication/creating-an-oauth-app) |
| More than 500 requests a minute | 429 with X-RateLimit-Reset in seconds from now, and no Retry-After | [developer.calendly.com](https://developer.calendly.com/api-docs/overview/rate-limits) |

It does not play: events that Calendly sends (webhooks); groups, teams, contacts, forms and what a page looks like; the calendars behind it: free are the full hours from 9 to 17 in UTC on working days.

It follows these documents, read on 2026-12-29: [developer.calendly.com/openapi/calendly-api.yaml](https://developer.calendly.com/openapi/calendly-api.yaml), [developer.calendly.com/docs/authentication/scopes](https://developer.calendly.com/docs/authentication/scopes), [developer.calendly.com/docs/authentication/creating-an-oauth-app](https://developer.calendly.com/docs/authentication/creating-an-oauth-app), [developer.calendly.com/api-docs/overview/rate-limits](https://developer.calendly.com/api-docs/overview/rate-limits).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/calendly/book` | `{ link, guest, starts?, answer?, as? }` a guest books one date with a link that was made, and says what it is about: { "link": "https://calendly.com/s/…", "guest": "kim", "starts": "2027-04-05T09:00:00Z", "answer": "An offer" }. as: the name that they give there |
| `POST /_dev/calendly/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/calendly/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/calendly/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Box: folders, files, the bin and who may open what

`box`, at `/api.box.com`, `/upload.box.com`, `/account.box.com`, `/dl.boxcloud.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token for the program without the number of the company, or with another one | 400 "invalid_grant", "Grant credentials are invalid" | [developer.box.com](https://developer.box.com/guides/authentication/client-credentials) |
| A program that no administrator of the company has allowed | 400 "unauthorized_client" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| A download or a change without the right to write | 403 "insufficient_scope" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/scopes) |
| A change by somebody who may only look at it | 403 "access_denied_insufficient_permissions" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| Something that the account does not see | 404 "not_found", as if it were not there | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| Something in the bin | 404 "trashed" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| A second file or folder with the same name in one folder | 409 "item_name_in_use" with the one that is there | [developer.box.com](https://developer.box.com/reference/post-files-content) |
| A name that another request is just taking | 409 "name_temporarily_reserved" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| A folder that is just being moved | 409 "operation_blocked_temporary" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| A name with a slash or a space at its end, and one of more than 255 signs | 400 "item_name_invalid", "item_name_too_long" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| An upload whose bytes stand in front of its name | 400 "metadata_after_file_contents" | [developer.box.com](https://developer.box.com/reference/post-files-content) |
| An upload whose sum is another one | 400 "bad_digest" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| An upload when no room is left | 403 "storage_limit_exceeded" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| More than 50 MB in one request | 403 "file_size_limit_exceeded" | [developer.box.com](https://developer.box.com/guides/uploads) |
| An upload in parts of a file under 20 MB, without its size, its name or its folder | 400 "file_size_too_small", "missing_file_size", "missing_file_name", "missing_destination" | [developer.box.com](https://developer.box.com/reference/post-files-upload-sessions) |
| A part that is not as large as the session has said, or stands at another place | 416 "range_not_satisfiable" | [developer.box.com](https://developer.box.com/reference/put-files-upload-sessions-id) |
| Another part at a place that has one, and one whose sum is another one | 409 "conflict", 412 "precondition_failed" | [developer.box.com](https://developer.box.com/reference/put-files-upload-sessions-id) |
| A commit that does not name every part, or whose sum is not the one of the whole file | 400 "bad_request", 412 "precondition_failed" | [developer.box.com](https://developer.box.com/reference/post-files-upload-sessions-id-commit) |
| A change of a file that has another version by now | 412 "precondition_failed" | [developer.box.com](https://developer.box.com/reference/post-files-id-content) |
| A change of a file that somebody has locked | 403 "access_denied_item_locked" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| The deletion of a folder with something in it | 400 "folder_not_empty" | [developer.box.com](https://developer.box.com/reference/delete-folders-id) |
| A right for somebody who has one | 400 "user_already_collaborator" | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors) |
| A right for somebody outside when the company does not allow it | 403 "forbidden_by_policy" | [developer.box.com](https://developer.box.com/reference/post-collaborations) |
| More than 1,000 requests, 240 uploads or 60 searches a minute | 429 "rate_limit_exceeded" with Retry-After | [developer.box.com](https://developer.box.com/guides/api-calls/permissions-and-errors/rate-limits) |

It does not play: the list of the parts of an upload; events that Box sends (webhooks); groups, tasks, comments, metadata, signatures and Box AI; the minutes until the search knows a new file: here it knows it at once.

It follows these documents, read on 2026-12-29: [developer.box.com/reference](https://developer.box.com/reference), [developer.box.com/guides/api-calls/permissions-and-errors/common-errors](https://developer.box.com/guides/api-calls/permissions-and-errors/common-errors), [developer.box.com/guides/authentication/client-credentials](https://developer.box.com/guides/authentication/client-credentials), [developer.box.com/guides/api-calls/permissions-and-errors/scopes](https://developer.box.com/guides/api-calls/permissions-and-errors/scopes), [developer.box.com/guides/uploads/direct/file](https://developer.box.com/guides/uploads/direct/file), [developer.box.com/guides/uploads/chunked](https://developer.box.com/guides/uploads/chunked), [developer.box.com/guides/downloads/file](https://developer.box.com/guides/downloads/file), [developer.box.com/guides/api-calls/permissions-and-errors/rate-limits](https://developer.box.com/guides/api-calls/permissions-and-errors/rate-limits).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/box/put` | `{ person, name, text, folder? }` a person puts a file there, or a new version of the one that is there: { "person": "olivia", "folder": "Invoices", "name": "4713.pdf", "text": "Invoice" } |
| `POST /_dev/box/folder` | `{ person, name, folder? }` a person makes a folder |
| `POST /_dev/box/share` | `{ item, person, role }` the owner gives somebody a right: { "item": "Contracts", "person": "eddie", "role": "viewer" }. "program" is the app in its own name |
| `POST /_dev/box/link` | `{ item, access }` a person makes a link: "open", "company" or "collaborators" |
| `POST /_dev/box/lock` | `{ item, person? }` a person locks a file. Without a person, nobody has it locked any more |
| `POST /_dev/box/bin` | `{ item }` a person puts something into the bin. { "keeps": false } makes it one that keeps nothing: what is deleted is gone at once |
| `POST /_dev/box/assembling` | `{ times }` so many commits of an upload in parts say that Box still puts the parts together (202) |
| `POST /_dev/box/not_ready` | `{ item, times }` so many questions for the bytes of a file come too early (202) |
| `POST /_dev/box/busy` | `{ name? , folder? }` another request is just taking this name, or moving this folder. Without either, nothing is busy |
| `POST /_dev/box/company` | `{ full?, app?, outside?, company_links? }` what the administrators have set: no room left, whether the app is allowed, whether somebody outside gets a right, and whether a link can be for the whole company |
| `POST /_dev/box/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/box/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/box/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Dropbox: the files of a team, who may open them, and links

`dropbox`, at `/api.dropboxapi.com`, `/content.dropboxapi.com`, `/www.dropbox.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A field that the reference does not name, or a value of another kind | 400 with a line of text: Error in call to API function "files/get_metadata": request body: … | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/docs/error-handling) |
| An argument in a header with a sign that is not ASCII | 400 with a line of text | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/json-encoding) |
| A token whose time is over | 401 "expired_access_token" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/docs/error-handling) |
| A call that needs a right which nobody agreed to | 401 "missing_scope" with "required_scope" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/upload) |
| A renewal after a sign-in without "token_access_type=offline" | no "refresh_token" comes with the token | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/docs/get-started/authorization) |
| A path that begins at a root which is no longer the one of the account | 422 "invalid_root" with the right one | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/path-root-header-modes) |
| A path or an id that leads nowhere for this account | 409 "path/not_found" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/get-metadata) |
| A path that ends with a slash or a space | 409 "path/malformed_path" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/request-response-formats) |
| A folder with a name that something there has | 409 "path/conflict/folder" or "path/conflict/file" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/create-folder-v-2) |
| An upload over a file that has another version by now | 409 "path/conflict/file" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/upload) |
| An upload of the same content with "strict_conflict" | 409 "path/conflict/file" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/upload) |
| An upload whose sum is another one | 409 "content_hash_mismatch" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/upload) |
| An upload when no room is left | 409 "path/insufficient_space" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/upload) |
| A change by somebody who may only look at it | 409 "path/no_write_permission" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/upload) |
| A deletion of a file that has another version by now | 409 "path_write/conflict/file" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/delete-v-2) |
| The download of what is no file, such as a Paper document | 409 "unsupported_file" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/download) |
| A version that is not one of this path, or is older than 180 days | 409 "invalid_revision" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/restore) |
| A second link of the same person to the same file | 409 "shared_link_already_exists" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/sharing/create-shared-link-with-settings) |
| A link for the team by somebody who is in none | 409 "settings_error/not_authorized" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/sharing/create-shared-link-with-settings) |
| A folder that is shared already | 409 "bad_path/already_shared" with its number | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/sharing/share-folder) |
| Somebody outside when the team does not allow it | 409 "cant_share_outside_team" for a folder, and "no_permission" beside the address for a file | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/sharing/add-folder-member) |
| Another person in a folder of the team | 409 "team_folder" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/sharing/add-folder-member) |
| Taking back from a file what somebody has through a folder | 409 "no_explicit_access" | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/sharing/remove-file-member-2) |
| More than 10 requests a second for a while (the documents give no number) | 429 "too_many_requests" with Retry-After | [docs.dropboxapi.com](https://docs.dropboxapi.com/dropbox-api/docs/error-handling) |

It does not play: files of more than 150 MB, which go in parts; what Dropbox tells by itself (webhooks), and asking for changes with a cursor; apps that see only a folder of their own; a program of the whole team that works in the name of its members; file requests, tags, templates of properties, and thumbnails.

It follows these documents, read on 2026-12-29: [docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints), [docs.dropboxapi.com/dropbox-api/docs/technical-reference/request-response-formats](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/request-response-formats), [docs.dropboxapi.com/dropbox-api/docs/technical-reference/json-encoding](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/json-encoding), [docs.dropboxapi.com/dropbox-api/docs/technical-reference/path-root-header-modes](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/path-root-header-modes), [docs.dropboxapi.com/dropbox-api/docs/technical-reference/content-hash](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/content-hash), [docs.dropboxapi.com/dropbox-api/docs/error-handling](https://docs.dropboxapi.com/dropbox-api/docs/error-handling), [docs.dropboxapi.com/dropbox-api/docs/sharing](https://docs.dropboxapi.com/dropbox-api/docs/sharing), [docs.dropboxapi.com/dropbox-api/docs/get-started/authorization](https://docs.dropboxapi.com/dropbox-api/docs/get-started/authorization).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/dropbox/put` | `{ person, path, text }` a person puts a file there, or a new version of the one that is there: { "person": "olivia", "path": "/Finance/Invoices/4713.pdf", "text": "Invoice" } |
| `POST /_dev/dropbox/folder` | `{ path }` somebody makes a folder: { "path": "/Finance/Invoices/2027" } |
| `POST /_dev/dropbox/move` | `{ item, to }` a person moves something, or gives it another name: { "item": "/Finance/Invoices", "to": "/Finance/Bills" } |
| `POST /_dev/dropbox/delete` | `{ item }` a person deletes something, with all that is in it |
| `POST /_dev/dropbox/share` | `{ item, person, may }` somebody gets a right: { "item": "/Mia Member/Contracts", "person": "olivia", "may": "viewer" } |
| `POST /_dev/dropbox/link` | `{ item, person, audience, password? }` a person makes a link: "public", "team", "no_one" or "members" |
| `POST /_dev/dropbox/lock` | `{ item, person? }` a person locks a file. Without a person, nobody has it locked any more |
| `POST /_dev/dropbox/busy` | `{ times }` so many changes are refused, because others write there at the same time (429) |
| `POST /_dev/dropbox/behind` | `{ on }` the search does not know what is new from now on. With false it knows everything |
| `POST /_dev/dropbox/team` | `{ full?, slow?, outside?, team_links? }` no room left, folders that take their time to be shared, whether somebody outside gets a right, and whether a link can be for the whole team |
| `POST /_dev/dropbox/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/dropbox/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/dropbox/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Docusign

`docusign`, at `/demo.docusign.net`, `/account-d.docusign.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A token that is over, or none | 401 AUTHORIZATION_INVALID_TOKEN | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| The number of an account in which the user does not work | 401 USER_DOES_NOT_BELONG_TO_SPECIFIED_ACCOUNT | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| An envelope by a user who may not send | 403 USER_LACKS_PERMISSIONS | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/rules-and-limits/responses) |
| A statement for a user who has not agreed, or without the scope "impersonation" | 400 consent_required | [developers.docusign.com](https://developers.docusign.com/platform/auth/jwt-get-token) |
| A statement with "https://" in its "aud", with another key, or that is over | 400 invalid_grant | [developers.docusign.com](https://developers.docusign.com/platform/auth/jwt-get-token) |
| A list without a time, an envelope or a transaction | 400 INVALID_REQUEST_PARAMETER | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/liststatuschanges) |
| An envelope that is not there, or in which the user has no part | 404 ENVELOPE_DOES_NOT_EXIST, and 400 for a change | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| A document that is no PDF and has no ending | 400 UNABLE_TO_LOAD_DOCUMENT | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/create) |
| A PDF that cannot be read | 400 PDF_VALIDATION_FAILED | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| A place for the signature that stands nowhere in the documents | 400 ANCHOR_TAB_STRING_NOT_FOUND | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/concepts/tabs/auto-place) |
| A person without a name, or with a wrong address | 400 INVALID_USERNAME_FOR_RECIPIENT, 400 INVALID_EMAIL_ADDRESS_FOR_RECIPIENT | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| The same number for two people | 400 ENVELOPE_HAS_DUPLICATE_RECIPIENTS | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| A subject with more than 100 characters | 400 INVALID_REQUEST_PARAMETER | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/create) |
| Signers without a place, when the account does not allow them to choose one | 400 ONESIGNALLSIGN_NOT_SATISFIED | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| An envelope when the account has none left | 400 ENVELOPE_ALLOWANCE_EXCEEDED | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| A draft when there are too many | 400 ENVELOPE_DRAFT_LIMIT_EXCEEDED | [community.docusign.com](https://community.docusign.com/developer-tools-175/updated-api-error-messages-and-http-status-codes-26920) |
| Voiding an envelope that is over, or a draft | 400 ENVELOPE_CANNOT_VOID_INVALID_STATE | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| A change of an envelope that somebody else has locked | 400 EDIT_LOCK_NOT_LOCK_OWNER | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| A document that the envelope does not have | 404 DOCUMENT_DOES_NOT_EXIST | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors) |
| A mail to `nobody@…` or `full@…` | it is sent, and the person in the envelope is "autoresponded" | [developers.docusign.com](https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/liststatuschanges) |
| More than 200 calls in 30 seconds | 429 BURST_APIINVOCATION_LIMIT_EXCEEDED | [community.docusign.com](https://community.docusign.com/developer-tools-175/updated-api-error-messages-and-http-status-codes-26920) |

It does not play: the page on which somebody signs: a command signs, declines or looks; signing inside of another app, signing groups, SMS, identity checks and payments; texts in a Word file, which is packed: a place for a signature is found in a PDF that is not packed, and in a text; files in parts (binary transfer, chunked uploads); correcting an envelope, sending its mail again, purging, folders beside the bin; more than one account, and an account of a whole organisation.

It follows these documents, read on 2026-12-29: [developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/create](https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/create), [developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/update](https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/update), [developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/liststatuschanges](https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/liststatuschanges), [developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopedocuments/get](https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopedocuments/get), [developers.docusign.com/docs/esign-rest-api/reference/templates/templates/list](https://developers.docusign.com/docs/esign-rest-api/reference/templates/templates/list), [developers.docusign.com/docs/esign-rest-api/reference/folders/folders/moveenvelopes](https://developers.docusign.com/docs/esign-rest-api/reference/folders/folders/moveenvelopes), [developers.docusign.com/docs/esign-rest-api/esign101/rules-and-limits](https://developers.docusign.com/docs/esign-rest-api/esign101/rules-and-limits), [developers.docusign.com/docs/esign-rest-api/esign101/error-codes](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes), [developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors](https://developers.docusign.com/docs/esign-rest-api/esign101/error-codes/troubleshooting-common-errors), [community.docusign.com/developer-tools-175/updated-api-error-messages-and-http-status-codes-26920](https://community.docusign.com/developer-tools-175/updated-api-error-messages-and-http-status-codes-26920), [developers.docusign.com/platform/auth/jwt-get-token](https://developers.docusign.com/platform/auth/jwt-get-token), [developers.docusign.com/platform/auth/confidential-authcode-get-token](https://developers.docusign.com/platform/auth/confidential-authcode-get-token), [developers.docusign.com/platform/webhooks/connect/json-sim-event-model](https://developers.docusign.com/platform/webhooks/connect/json-sim-event-model), [developers.docusign.com/platform/webhooks/connect/hmac](https://developers.docusign.com/platform/webhooks/connect/hmac).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/docusign/look` | `{ envelope, who }` a person opens the envelope: { "envelope": "Service contract 4711", "who": "kim@kunde.test" }. An envelope goes by its number or its subject |
| `POST /_dev/docusign/sign` | `{ envelope, who }` a person signs. When it was the last one, the envelope is over |
| `POST /_dev/docusign/decline` | `{ envelope, who, reason }` a person does not want to sign, and the envelope is over |
| `POST /_dev/docusign/bounce` | `{ envelope, who, reason }` the mail to a person comes back |
| `POST /_dev/docusign/void` | `{ envelope, reason }` its sender voids it by hand, or its time is over |
| `POST /_dev/docusign/correct` | `{ envelope, on }` its sender opens it to correct something, and with false closes it again |
| `POST /_dev/docusign/lock` | `{ envelope, person? }` a person has it open, so nobody else changes it. Without a person, nobody has |
| `POST /_dev/docusign/send` | `{ envelope }` its sender sends a draft by hand |
| `POST /_dev/docusign/many` | `{ count }` so many envelopes of Mia that are on their way, for a list with many pages |
| `POST /_dev/docusign/account` | `{ free_place?, credits?, drafts?, transactions? }` whether signers choose the place themselves, how many envelopes and drafts are left, and in which list the envelopes of a transaction stand: "envelopes" or "statuses" |
| `POST /_dev/docusign/consent` | `{ person, on }` a person agrees that the program works in their name, or takes it back |
| `POST /_dev/docusign/rsa_key` | nothing: an administrator makes an RSA key pair for the program, and the answer has its private key |
| `POST /_dev/docusign/connect` | `{ request_url, key? }` where the events of the account go (Connect), and the key that signs them. An empty text: nowhere |
| `POST /_dev/docusign/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/docusign/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/docusign/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Google Maps: places, addresses, ways and maps

`google_maps`, at `/places.googleapis.com`, `/geocode.googleapis.com`, `/routes.googleapis.com`, `/maps.googleapis.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A key that is not there or has ended | 400 INVALID_ARGUMENT with API_KEY_INVALID; the older services 200 with REQUEST_DENIED | [github.com](https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto) |
| A service that nobody has switched on, or that the key may not use | 403 PERMISSION_DENIED with SERVICE_DISABLED or API_KEY_SERVICE_BLOCKED | [github.com](https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto) |
| A key that is held to other addresses | 403 with API_KEY_IP_ADDRESS_BLOCKED | [developers.google.com](https://developers.google.com/maps/api-security-best-practices) |
| A question about places or ways without a field mask, with a space in it, or with a field that there is not | 400 INVALID_ARGUMENT | [developers.google.com](https://developers.google.com/maps/documentation/routes/choose_fields) |
| A radius above 50,000 metres, and the next page of another question | 400 | [developers.google.com](https://developers.google.com/maps/documentation/places/web-service/text-search) |
| The number of a place that is no longer there | 404 NOT_FOUND | [developers.google.com](https://developers.google.com/maps/documentation/places/web-service/place-id) |
| A time to leave that is over, a time to be there without a train, more than 25 stops, stops by train | 400 | [developers.google.com](https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes) |
| A table with more than 625 ways, or 100 by train, or more than 50 addresses and numbers of places | 400 | [developers.google.com](https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRouteMatrix) |
| The time zone of a spot in the sea | 200 with ZERO_RESULTS | [developers.google.com](https://developers.google.com/maps/documentation/timezone/requests-timezone) |
| A map with a place that Google does not find | 200 with a picture and X-Staticmap-API-Warning | [developers.google.com](https://developers.google.com/maps/documentation/maps-static/error-messages) |
| Too many questions in a minute, or in a day | 429 RESOURCE_EXHAUSTED without Retry-After; the older services 200 with OVER_QUERY_LIMIT | [developers.google.com](https://developers.google.com/maps/documentation/places/web-service/usage-and-billing) |

It does not play: photos and reviews of places, searching near by, and suggestions while somebody writes; styles and other forms of a map, and a signature for its address; real roads: a way is the straight line and a third more, and the traffic follows the clock of the place; what Google charges.

It follows these documents, read on 2026-12-30: [developers.google.com/maps/documentation/places/web-service/text-search](https://developers.google.com/maps/documentation/places/web-service/text-search), [developers.google.com/maps/documentation/places/web-service/place-details](https://developers.google.com/maps/documentation/places/web-service/place-details), [developers.google.com/maps/documentation/geocoding/geocoding](https://developers.google.com/maps/documentation/geocoding/geocoding), [developers.google.com/maps/documentation/geocoding/reverse-geocoding](https://developers.google.com/maps/documentation/geocoding/reverse-geocoding), [developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes](https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes), [developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRouteMatrix](https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRouteMatrix), [developers.google.com/maps/documentation/elevation/requests-elevation](https://developers.google.com/maps/documentation/elevation/requests-elevation), [developers.google.com/maps/documentation/timezone/requests-timezone](https://developers.google.com/maps/documentation/timezone/requests-timezone), [developers.google.com/maps/documentation/maps-static/start](https://developers.google.com/maps/documentation/maps-static/start), [github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto](https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/google_maps/switch_off` | `{ api, on? }` nobody has switched on this service for the project: places, geocode, routes, staticmap, elevation or timezone. With on: true it is there again |
| `POST /_dev/google_maps/hold_key` | `{ key?, apis?, addresses? }` the key takes only these services, or only calls from these addresses of the internet: { "key": "mia", "apis": ["places"] }. Without both it takes everything |
| `POST /_dev/google_maps/end_key` | `{ key? }` somebody deletes the key |
| `POST /_dev/google_maps/pay` | `{ paid }` false: nobody pays for the project any more |
| `POST /_dev/google_maps/traffic` | `{ known }` false: Google does not know how full the roads are, and gives the times without it |
| `POST /_dev/google_maps/day` | `{ api, left }` so many questions to this service are left for today: { "api": "routes", "left": 0 }. Without left, there is no such limit |

### LinkedIn: pages, posts, comments, reactions and their numbers

`linkedin`, at `/api.linkedin.com`, `/www.linkedin.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A right that LinkedIn has not let the program have | back from the page of consent with unauthorized_scope_error, and 403 ACCESS_DENIED | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access) |
| A page on which the account has no role that is enough | 403 ACCESS_DENIED | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-access-control-by-role) |
| Reading the posts of a person, which needs r_member_social | 403 ACCESS_DENIED | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api#find-posts-by-authors) |
| A sign of "little text" without the stroke before it | 400 INVALID_VALUE_FOR_FIELD | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format) |
| A post of more than 3,000 signs | 400 FIELD_LENGTH_TOO_LONG | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api#api-error-details) |
| The same post again | 422 "Content is a duplicate of urn:li:share:…" | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api#api-error-details) |
| A URN in an address that is not encoded, and brackets that are | 400 "Syntax exception in path variables", "Invalid query parameters passed to request" | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api#common-retrieval-errors) |
| A picture in the answer to a comment | 403 "Unpermitted fields present in REQUEST_BODY" | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api#common-creation-errors) |
| No version, or one that is over | 400 VERSION_MISSING, 426 NONEXISTENT_VERSION | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/error-handling#426-version-header-is-deprecated) |
| Asking how far a file is, for a program that may only write in the name of a person | 403 "Accessing this image resource is forbidden" | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api#permissions) |
| PKCE at the address for programs with a secret | 400 | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow-native) |
| More calls than a day has | 429 "Resource level throttle limit for calls to this resource is reached.", until midnight UTC, and no Retry-After | [learn.microsoft.com](https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits) |

It does not play: videos, polls, events, several pictures in one post, advertisements, and passing a post on; events that LinkedIn sends (webhooks); changing a comment, pictures in comments, and reactions of a program; the numbers of single days are made up, and a post does not change them; searching for pages by the domain of their mails.

It follows these documents, read on 2026-12-30: [learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api), [learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format), [learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api), [learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/reactions-api](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/reactions-api), [learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/social-metadata-api](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/social-metadata-api), [learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api), [learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/documents-api](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/documents-api), [learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-access-control-by-role](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-access-control-by-role), [learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-lookup-api](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-lookup-api), [learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/share-statistics](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/share-statistics), [learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/page-statistics](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/page-statistics), [learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/follower-statistics](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/follower-statistics), [learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-social-action-notifications](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-social-action-notifications), [learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow), [learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens), [learn.microsoft.com/en-us/linkedin/marketing/versioning](https://learn.microsoft.com/en-us/linkedin/marketing/versioning), [learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits](https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits), [learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/error-handling](https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/error-handling).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/linkedin/say` | `{ post, text, as?, below? }` somebody comments: { "post": "urn:li:share:…", "text": "How much is it?", "as": "kim" }. below: the number of a comment that is answered |
| `POST /_dev/linkedin/react` | `{ post, kind, as? }` somebody reacts: { "post": "urn:li:share:…", "kind": "PRAISE", "as": "una" } |
| `POST /_dev/linkedin/let_in` | `{ "scopes": ["r_basicprofile", "w_member_social"] }` what LinkedIn has let the program have. Without it, everything |
| `POST /_dev/linkedin/day_is_used_up` | nothing: every call is refused until midnight UTC |
| `POST /_dev/linkedin/reads_files_for` | `{ "seconds": 30 }` so long LinkedIn works on a file before a post can have it |
| `POST /_dev/linkedin/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/linkedin/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/linkedin/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Apollo: people, companies, deals, sequences, and the credits that they cost

`apollo`, at `/api.apollo.io`.

| It refuses | The answer | Document |
| --- | --- | --- |
| No key, or one that is not right | 401 AUTH.AUTHENTICATION.CREDENTIALS_MISSING, API_KEY_INVALID | [docs.apollo.io](https://docs.apollo.io/reference/authentication) |
| A key that is held to other addresses of the interface, and calls without a master key | 403 AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED | [docs.apollo.io](https://docs.apollo.io/docs/create-api-key) |
| What only paid plans have | 403 { message: "This endpoint is only available to Apollo users on paid plans." } | [docs.apollo.io](https://docs.apollo.io/reference/search-for-contacts) |
| A number that is not one | 422 "Parameters misconfigured. … is not a valid ID" | [docs.apollo.io](https://docs.apollo.io/reference/update-a-contact) |
| More than ten people in one request | 400 RECORD_LIMIT_EXCEEDED | [docs.apollo.io](https://docs.apollo.io/reference/bulk-people-enrichment) |
| More credits than there are | 422 "Insufficient credits. Please upgrade your plan." | [docs.apollo.io](https://docs.apollo.io/reference/get-conversations-info) |
| Phones without a place for the answer | 400 SEARCH.VALIDATION.WEBHOOK_URL_REQUIRED | [docs.apollo.io](https://docs.apollo.io/reference/error-codes) |
| A result that is not ready | 404 WEBHOOK_RESULT.NOT_FOUND.RESULT_PENDING, with "retry_after_seconds" | [docs.apollo.io](https://docs.apollo.io/reference/poll-webhook-result) |
| Someone who cannot be in a sequence | 200, and "skipped_contact_ids" says why | [docs.apollo.io](https://docs.apollo.io/reference/add-contacts-to-sequence) |
| A mailbox that is not connected any more | 422 "These mailboxes are no longer active. …" | [docs.apollo.io](https://docs.apollo.io/reference/add-contacts-to-sequence) |
| More than 100 on a page, or a page behind the 50,000th | 422 "Per page not supported", "Invalid parameter passed in. …" | [docs.apollo.io](https://docs.apollo.io/reference/list-all-deals) |
| More calls than the plan has in a minute | 429 USAGE.RATE_LIMIT.API_RATE_LIMIT_EXCEEDED with Retry-After | [docs.apollo.io](https://docs.apollo.io/reference/rate-limits) |
| Apollo itself is too busy | 429 USAGE.RATE_LIMIT.PLATFORM_RATE_LIMIT without Retry-After | [docs.apollo.io](https://docs.apollo.io/reference/rate-limits) |

It does not play: the sign-in for partners (OAuth); waterfall enrichment, and phones of many people at once; results that Apollo sends to a webhook; fields that a company has added; mails that a sequence sends; news, jobs, notes, conversations and the assistant; the limits of an hour and of a day.

It follows these documents, read on 2026-12-30: [docs.apollo.io/reference/authentication](https://docs.apollo.io/reference/authentication), [docs.apollo.io/reference/status-codes](https://docs.apollo.io/reference/status-codes), [docs.apollo.io/reference/error-codes](https://docs.apollo.io/reference/error-codes), [docs.apollo.io/reference/rate-limits](https://docs.apollo.io/reference/rate-limits), [docs.apollo.io/reference/people-api-search](https://docs.apollo.io/reference/people-api-search), [docs.apollo.io/reference/people-enrichment](https://docs.apollo.io/reference/people-enrichment), [docs.apollo.io/reference/bulk-people-enrichment](https://docs.apollo.io/reference/bulk-people-enrichment), [docs.apollo.io/reference/poll-webhook-result](https://docs.apollo.io/reference/poll-webhook-result), [docs.apollo.io/reference/organization-search](https://docs.apollo.io/reference/organization-search), [docs.apollo.io/reference/organization-enrichment](https://docs.apollo.io/reference/organization-enrichment), [docs.apollo.io/reference/create-a-contact](https://docs.apollo.io/reference/create-a-contact), [docs.apollo.io/reference/update-a-contact](https://docs.apollo.io/reference/update-a-contact), [docs.apollo.io/reference/view-a-contact](https://docs.apollo.io/reference/view-a-contact), [docs.apollo.io/reference/search-for-contacts](https://docs.apollo.io/reference/search-for-contacts), [docs.apollo.io/reference/list-contact-stages](https://docs.apollo.io/reference/list-contact-stages), [docs.apollo.io/reference/create-an-account](https://docs.apollo.io/reference/create-an-account), [docs.apollo.io/reference/update-an-account](https://docs.apollo.io/reference/update-an-account), [docs.apollo.io/reference/view-an-account](https://docs.apollo.io/reference/view-an-account), [docs.apollo.io/reference/search-for-accounts](https://docs.apollo.io/reference/search-for-accounts), [docs.apollo.io/reference/list-account-stages](https://docs.apollo.io/reference/list-account-stages), [docs.apollo.io/reference/create-deal](https://docs.apollo.io/reference/create-deal), [docs.apollo.io/reference/update-deal](https://docs.apollo.io/reference/update-deal), [docs.apollo.io/reference/view-deal](https://docs.apollo.io/reference/view-deal), [docs.apollo.io/reference/list-all-deals](https://docs.apollo.io/reference/list-all-deals), [docs.apollo.io/reference/list-deal-stages](https://docs.apollo.io/reference/list-deal-stages), [docs.apollo.io/reference/search-for-sequences](https://docs.apollo.io/reference/search-for-sequences), [docs.apollo.io/reference/add-contacts-to-sequence](https://docs.apollo.io/reference/add-contacts-to-sequence), [docs.apollo.io/reference/update-contact-status-sequence](https://docs.apollo.io/reference/update-contact-status-sequence), [docs.apollo.io/reference/get-a-list-of-email-accounts](https://docs.apollo.io/reference/get-a-list-of-email-accounts), [docs.apollo.io/reference/get-a-list-of-all-lists](https://docs.apollo.io/reference/get-a-list-of-all-lists), [docs.apollo.io/reference/create-a-task](https://docs.apollo.io/reference/create-a-task), [docs.apollo.io/reference/search-tasks](https://docs.apollo.io/reference/search-tasks), [docs.apollo.io/reference/create-call-records](https://docs.apollo.io/reference/create-call-records), [docs.apollo.io/reference/search-for-calls](https://docs.apollo.io/reference/search-for-calls), [docs.apollo.io/reference/get-a-list-of-users](https://docs.apollo.io/reference/get-a-list-of-users), [docs.apollo.io/reference/get-current-user-profile](https://docs.apollo.io/reference/get-current-user-profile), [docs.apollo.io/reference/view-credit-usage-stats](https://docs.apollo.io/reference/view-credit-usage-stats).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/apollo/make_key` | `{ "paths": ["api/v1/contacts/search"], "team"? }` a key that is held to these addresses of the interface. Without paths, a master key |
| `POST /_dev/apollo/credits` | `{ "left": 4, "team"? }` so many credits are left |
| `POST /_dev/apollo/plan` | { "plan": "free" \| "paid", "team"? } |
| `POST /_dev/apollo/crowded` | `{ "calls": 2 }` the next calls are refused because Apollo itself has too much to do |
| `POST /_dev/apollo/phones_after` | `{ "seconds": 5 }` so long Apollo looks for a phone |
| `POST /_dev/apollo/half_an_answer` | `{ "people"?: 3, "credits"?: false }` the next answers about many people have only so many of them, or do not say what they have cost. Without both, all of it |
| `POST /_dev/apollo/contact_deleted` | `{ "contact": "66e3…" }` somebody has deleted it in Apollo |
| `POST /_dev/apollo/deal_moved` | `{ "deal": "66e0…", "stage": "Closed Won" }` somebody has moved it in Apollo |
| `POST /_dev/apollo/contact_made` | `{ "name": "Ada Sample", "email"? }` somebody has saved a person in Apollo |

### X: posts, mentions, messages, accounts and lists

`x`, at `/api.x.com`, `/x.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A post that is gone, or one of an account that shows its posts only to some | 200 with `errors` and no `data`: resource-not-found, not-authorized-for-resource | [docs.x.com](https://docs.x.com/fundamentals/response-codes-and-errors) |
| A right that the sign-in does not have | 403 missing-scopes | [docs.x.com](https://docs.x.com/fundamentals/response-codes-and-errors) |
| More than 280 signs, as X counts them, from an account that does not pay | 400 invalid-request | [docs.x.com](https://docs.x.com/fundamentals/counting-characters) |
| An answer to somebody who has not named or quoted the account | 403 | [docs.x.com](https://docs.x.com/x-api/posts/manage-tweets/introduction#reply-to-a-post) |
| The same text again within a day | 403 "You are not allowed to create a Tweet with duplicate content." | [docs.x.com](https://docs.x.com/fundamentals/response-codes-and-errors) |
| A key against repeats with another post | 422 idempotency-key-mismatch | [docs.x.com](https://docs.x.com/x-api/posts/create-post) |
| A video that X still works on, or a file of somebody else | 400 "Your media IDs are invalid." | [docs.x.com](https://docs.x.com/x-api/media/get-media-upload-status) |
| A message to somebody who takes none | 403 dm-recipient-not-accepting | [docs.x.com](https://docs.x.com/x-api/direct-messages/create-dm-message-by-participant-id) |
| A program whose company has no credits left | 402 credits-depleted | [docs.x.com](https://docs.x.com/x-api/getting-started/pricing) |
| A program that may write and not read | 403 client-forbidden | [docs.x.com](https://docs.x.com/fundamentals/response-codes-and-errors) |
| A search of more than seven days, or one that ends less than ten seconds ago | 400 invalid-request | [docs.x.com](https://docs.x.com/x-api/posts/search-recent-posts) |
| More than 100 posts or 300 searches in a quarter of an hour | 429 with Retry-After and x-rate-limit-reset | [docs.x.com](https://docs.x.com/x-api/fundamentals/rate-limits) |

It does not play: likes, reposts and following by a program, communities, spaces, notes, polls and advertisements; encrypted talks, and talks of more than two; searching the whole archive, and streams; changing a post, which only accounts that pay can do; the prices: a call takes credits only after `credits`; which posts X finds most relevant: here those that were seen most.

It follows these documents, read on 2026-12-30: [docs.x.com/x-api/posts/create-post](https://docs.x.com/x-api/posts/create-post), [docs.x.com/x-api/posts/search-recent-posts](https://docs.x.com/x-api/posts/search-recent-posts), [docs.x.com/x-api/users/get-posts](https://docs.x.com/x-api/users/get-posts), [docs.x.com/x-api/users/get-mentions](https://docs.x.com/x-api/users/get-mentions), [docs.x.com/x-api/media/upload-media](https://docs.x.com/x-api/media/upload-media), [docs.x.com/x-api/media/initialize-media-upload](https://docs.x.com/x-api/media/initialize-media-upload), [docs.x.com/x-api/direct-messages/get-dm-events](https://docs.x.com/x-api/direct-messages/get-dm-events), [docs.x.com/x-api/direct-messages/create-dm-message-by-participant-id](https://docs.x.com/x-api/direct-messages/create-dm-message-by-participant-id), [docs.x.com/x-api/lists/add-list-member](https://docs.x.com/x-api/lists/add-list-member), [docs.x.com/fundamentals/response-codes-and-errors](https://docs.x.com/fundamentals/response-codes-and-errors), [docs.x.com/fundamentals/counting-characters](https://docs.x.com/fundamentals/counting-characters), [docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/x/post` | `{ text, as?, answers?, times? }` somebody writes: { "text": "@fabrikam How much is it?", "as": "kim" }. answers: the number of a post. times: so many of them |
| `POST /_dev/x/message` | `{ text, as?, to? }` somebody writes a message: { "text": "Hello", "as": "kim", "to": "mia" } |
| `POST /_dev/x/renamed` | `{ as, name }` an account calls itself something else from now on: { "as": "mia", "name": "Fabrikam Lamps" } |
| `POST /_dev/x/delete_post` | `{ "post": number }` whoever wrote it deletes a post in the app |
| `POST /_dev/x/credits` | `{ "left": 10 }` so much money is left: a post that is read takes 1, one that is written 3, with a link 40. Without it, there is no end |
| `POST /_dev/x/only_writes` | `{ "on": true }` the program may write and delete, and read nothing but its own account |
| `POST /_dev/x/forgets_keys` | `{ "on": true }` X takes keys against repeats and does not look at them ("best effort") |
| `POST /_dev/x/lists_take_nobody` | `{ "on": true }` X answers a new name for a list without an error, and says that it is not on it |
| `POST /_dev/x/lists_are_behind` | `{ "seconds": 20 }` so long a new post is not in any list |
| `POST /_dev/x/works_on_videos_for` | `{ "seconds": 30 }` so long X works on a video before a post can have it |
| `POST /_dev/x/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/x/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/x/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Instagram: posts, comments, messages and numbers of a business account

`instagram`, at `/www.instagram.com`, `/api.instagram.com`, `/graph.instagram.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A right that the sign-in does not have | 403 with code 10 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login) |
| An access that is over, or was taken away | 400 with code 190 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login) |
| Renewing an access before it is a day old | 400 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/reference/refresh_access_token) |
| A picture that is no JPEG, larger than 8 MiB, or narrower than 4:5 or wider than 1.91:1 | 400 with 36001, 36000 and 36003 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/error-codes) |
| A picture at an address that nobody outside can open | 400 with 9004 and 2207052 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/content-publishing) |
| The same for the picture of a message | 400 with 100 and 2018008 | [developers.facebook.com](https://developers.facebook.com/docs/messenger-platform/error-codes/) |
| A text of more than 2,200 signs, 30 words with # or 20 names | 400 with 36004, 100 and 2207040 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| Making a post of a video that Instagram still works on | 400 with 9007 and 2207027 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/content-publishing) |
| More than 100 posts in 24 hours | 400 with 9 and 2207042 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/content-publishing) |
| An answer to a comment that is hidden | 400 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-comment/replies) |
| A message more than 24 hours after the last one of the person | 403 with 10 and 2534022 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api) |
| Numbers over more than 30 days | 400 | [developers.facebook.com](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/insights) |
| Asking for conversations more than twice in a second | 400 with code 4 | [developers.facebook.com](https://developers.facebook.com/docs/graph-api/overview/rate-limiting) |

It does not play: the sign-in with an account of Facebook, and what only that one opens: deleting a post, mentions, words behind #, other accounts; stories, live videos, shops, advertisements and posts of several accounts; webhooks: a new comment and a new message are found by asking; the longer time to answer for a person ("Human Agent"), which Instagram gives a program only after a look at it.

It follows these documents, read on 2026-12-30: [developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login), [developers.facebook.com/documentation/instagram-platform/content-publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media), [developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media), [developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/insights](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/insights), [developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/insights](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/insights), [developers.facebook.com/documentation/instagram-platform/comment-moderation](https://developers.facebook.com/documentation/instagram-platform/comment-moderation), [developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api), [developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/conversations-api](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/conversations-api), [developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/error-codes](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/error-codes).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/instagram/comment` | `{ post, text, as?, answers?, times? }` somebody comments: { "post": "Our lamp Luna", "text": "How much is it?", "as": "kim" }. post: its number, its address or how its text begins. answers: the number of a comment. times: so many of them |
| `POST /_dev/instagram/message` | `{ text, as?, to?, times? }` somebody writes a message: { "text": "Hello", "as": "kim", "to": "mia" } |
| `POST /_dev/instagram/post` | `{ text, as?, times? }` an account writes a post in the app: { "text": "News", "as": "mia" }. times: so many of them |
| `POST /_dev/instagram/delete_post` | `{ "post": number }` a person deletes a post in the app |
| `POST /_dev/instagram/works_on_videos_for` | `{ "seconds": 30 }` so long Instagram works on a video before it can be posted |
| `POST /_dev/instagram/works_on_pictures_for` | `{ "seconds": 20 }` the same for a picture |
| `POST /_dev/instagram/holds_for` | `{ "seconds": 0 }` so long a post that was made ready can be published. Usually a day |
| `POST /_dev/instagram/publish_fails` | `{ "with": "2207001" }` what everybody hears who publishes from now on: a code of a failure. Without it, it works |
| `POST /_dev/instagram/videos_break` | `{ "with": "2207026" }` what comes of every video from now on: a code of a failure. Without it, they are good |
| `POST /_dev/instagram/lists_are_behind` | `{ "seconds": 20 }` so long a new post, comment or message is in no list |
| `POST /_dev/instagram/flat_answers` | `{ "on": true }` the access and the account stand in the answer as they are, and not in a list |
| `POST /_dev/instagram/posts_left` | `{ "left": 0 }` so many posts are left today. Without it, 100 in a day |
| `POST /_dev/instagram/restrict` | `{ "account": "mia" }` Instagram lets this account write nothing until its owner has looked at something in the app |
| `POST /_dev/instagram/revoke` | { "person": "mia" }: the person takes the access of the app away |
| `POST /_dev/instagram/lifetime` | `{ "seconds": 5 }` gives the tokens from now on that lifetime |
| `POST /_dev/instagram/expire_tokens` | nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay |

### Instantly: mail campaigns, the people in them, answers, and the mailboxes that send

`instantly`, at `/api.instantly.ai`.

| It refuses | The answer | Document |
| --- | --- | --- |
| No key, or one that is not right | 401 { statusCode, error: "Unauthorized", message } | [developer.instantly.ai](https://developer.instantly.ai/quickstart) |
| A workspace without a paid plan | 402 { statusCode, error: "Payment Required", message } | [developer.instantly.ai](https://developer.instantly.ai/api-reference/campaign/list-campaign) |
| A key without the scope of the endpoint | 403 | [developer.instantly.ai](https://developer.instantly.ai/api-reference/campaign/list-campaign) |
| A field that does not exist, a wrong value, a number that is no UUID | 400 FST_ERR_VALIDATION | [developer.instantly.ai](https://developer.instantly.ai/api-reference/campaign/create-campaign) |
| A time zone that is not one of its 102, such as Europe/Berlin | 400 FST_ERR_VALIDATION | [developer.instantly.ai](https://developer.instantly.ai/api-reference/campaign/create-campaign) |
| More than 100 on a page | 400 FST_ERR_VALIDATION | [developer.instantly.ai](https://developer.instantly.ai/api-reference/lead/list-leads) |
| More than 1,000 people at once, a campaign and a list together | 400 | [developer.instantly.ai](https://developer.instantly.ai/api-reference/lead/add-leads-in-bulk-to-a-campaign-or-list) |
| Somebody who is there already, is blocked, or has no right address | 200, and the answer counts them | [developer.instantly.ai](https://developer.instantly.ai/api-reference/lead/add-leads-in-bulk-to-a-campaign-or-list) |
| A mail of which nobody knows whether it went out | 400 send_outcome_unknown with "email_id" | [developer.instantly.ai](https://developer.instantly.ai/api-reference/email/reply-to-an-email) |
| More than 20 questions for mails in a minute | 429 with Retry-After | [developer.instantly.ai](https://developer.instantly.ai/api-reference/email/list-email) |
| More than 100 requests in a second | 429 without Retry-After | [developer.instantly.ai](https://developer.instantly.ai/getting-started/rate-limit) |
| An address that nobody has had checked | 404 | [developer.instantly.ai](https://developer.instantly.ai/api-reference/email-verification/check-an-email-verification-status) |

It does not play: webhooks: Instantly sends them without a signature, so the start asks instead; subsequences, inbox placement tests and the AI agents; the sending itself: `let_it_send` sends the next mails; adding mailboxes, warming them up, orders of domains; tags, opportunities and their value; the waiting for a search after a change; 6,000 requests in a minute.

It follows these documents, read on 2026-12-30: [developer.instantly.ai/quickstart](https://developer.instantly.ai/quickstart), [developer.instantly.ai/getting-started/rate-limit](https://developer.instantly.ai/getting-started/rate-limit), [developer.instantly.ai/api-reference/workspace/get-workspace](https://developer.instantly.ai/api-reference/workspace/get-workspace), [developer.instantly.ai/api-reference/campaign/create-campaign](https://developer.instantly.ai/api-reference/campaign/create-campaign), [developer.instantly.ai/api-reference/campaign/list-campaign](https://developer.instantly.ai/api-reference/campaign/list-campaign), [developer.instantly.ai/api-reference/campaign/patch-campaign](https://developer.instantly.ai/api-reference/campaign/patch-campaign), [developer.instantly.ai/api-reference/campaign/activatestart-or-resume-a-campaign](https://developer.instantly.ai/api-reference/campaign/activatestart-or-resume-a-campaign), [developer.instantly.ai/api-reference/campaign/stopor-pause-a-campaign](https://developer.instantly.ai/api-reference/campaign/stopor-pause-a-campaign), [developer.instantly.ai/api-reference/campaign/delete-campaign](https://developer.instantly.ai/api-reference/campaign/delete-campaign), [developer.instantly.ai/api-reference/analytics/get-campaigns-analytics](https://developer.instantly.ai/api-reference/analytics/get-campaigns-analytics), [developer.instantly.ai/api-reference/analytics/get-campaign-steps-analytics](https://developer.instantly.ai/api-reference/analytics/get-campaign-steps-analytics), [developer.instantly.ai/api-reference/lead/list-leads](https://developer.instantly.ai/api-reference/lead/list-leads), [developer.instantly.ai/api-reference/lead/add-leads-in-bulk-to-a-campaign-or-list](https://developer.instantly.ai/api-reference/lead/add-leads-in-bulk-to-a-campaign-or-list), [developer.instantly.ai/api-reference/lead/patch-lead](https://developer.instantly.ai/api-reference/lead/patch-lead), [developer.instantly.ai/api-reference/lead/update-the-interest-status-of-a-lead](https://developer.instantly.ai/api-reference/lead/update-the-interest-status-of-a-lead), [developer.instantly.ai/api-reference/lead-list/list-lead-list](https://developer.instantly.ai/api-reference/lead-list/list-lead-list), [developer.instantly.ai/api-reference/email/list-email](https://developer.instantly.ai/api-reference/email/list-email), [developer.instantly.ai/api-reference/email/reply-to-an-email](https://developer.instantly.ai/api-reference/email/reply-to-an-email), [developer.instantly.ai/api-reference/email-verification/create-email-verification](https://developer.instantly.ai/api-reference/email-verification/create-email-verification), [developer.instantly.ai/api-reference/account/list-account](https://developer.instantly.ai/api-reference/account/list-account).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/instantly/make_key` | `{ "scopes": ["campaigns:read"], "team"? }` a key with these scopes only |
| `POST /_dev/instantly/answer_comes` | `{ "from": "otto@northwind.test", "text": "…", "automatic"?: true, "toNoMail"?: true, "campaign"?, "team"? }` somebody in a campaign writes back, or Instantly cannot say to which mail |
| `POST /_dev/instantly/let_it_send` | `{ "campaign"?, "team"? }` the campaign sends its next mail to everybody who still waits for one |
| `POST /_dev/instantly/wants_no_more` | `{ "email": "otto@northwind.test", "team"? }` somebody has pressed "unsubscribe" |
| `POST /_dev/instantly/changed_there` | `{ "campaign"?, "name"?, "email"?, "first"?, "team"? }` somebody has renamed a campaign, or a person of it, in Instantly |
| `POST /_dev/instantly/by_hand` | `{ "campaign"?, "steps"?, "senders"?, "schedules"?, "team"? }` somebody has set up a campaign in Instantly itself, with what only Instantly can do |
| `POST /_dev/instantly/own_label` | `{ "email": "otto@northwind.test", "campaign"?, "team"? }` somebody has given a person a label that this workspace has made itself |
| `POST /_dev/instantly/no_outcome` | `{ "was_sent": true }` the next answer to a mail is refused, because nobody knows whether it went out |
| `POST /_dev/instantly/bulk_limit` | `{ "is_reached": true }` the key has read so many mails that it gets none for half an hour |
| `POST /_dev/instantly/credits` | `{ "left": 0, "team"? }` so many checks of addresses are left |
| `POST /_dev/instantly/plan` | { "is_paid": false, "team"? } |
| `POST /_dev/instantly/blocks` | `{ "who": "northwind.test", "team"? }` this address or this domain gets no mail of the workspace |
| `POST /_dev/instantly/status` | `{ "status": -1, "campaign"?, "team"? }` how the campaign stands |
| `POST /_dev/instantly/people` | `{ "many": 1000, "campaign"?, "team"? }` so many more people are in the campaign |

### arXiv: papers and their text

`arxiv`, at `/export.arxiv.org`, `/oaipmh.arxiv.org`, `/arxiv.org`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A number of a paper that is none | 400 with a paper "Error" that says so | [info.arxiv.org](https://info.arxiv.org/help/api/user-manual.html#33-outline-of-an-atom-feed) |
| "start" or "max_results" that is no number, or below zero | 400 | [info.arxiv.org](https://info.arxiv.org/help/api/user-manual.html) |
| More than the first 30,000 papers | 500, and not 400 as the document says | [info.arxiv.org](https://info.arxiv.org/help/api/user-manual.html#3112-start-and-max_results-paging) |
| Another order than the three | 400 | [info.arxiv.org](https://info.arxiv.org/help/api/user-manual.html#3113-sort-order-for-return-results) |
| A question without words and without a number | 400 | [info.arxiv.org](https://info.arxiv.org/help/api/user-manual.html) |
| A second call within three seconds | 429 "Rate exceeded." in plain text | [info.arxiv.org](https://info.arxiv.org/help/api/tou.html) |
| The PDF of a version that was withdrawn | 404 with a page | [info.arxiv.org](https://info.arxiv.org/help/withdraw.html) |

It does not play: the pages for people, and the sources of a paper; the news of a day as RSS, and the lists of everything over OAI-PMH, other than those of the subjects; how well a paper fits: without another order, the papers come as they lie there; wildcards in words.

It follows these documents, read on 2026-12-31: [info.arxiv.org/help/api/user-manual.html](https://info.arxiv.org/help/api/user-manual.html), [info.arxiv.org/help/api/tou.html](https://info.arxiv.org/help/api/tou.html), [info.arxiv.org/help/oa/index.html](https://info.arxiv.org/help/oa/index.html), [info.arxiv.org/help/arxiv_identifier.html](https://info.arxiv.org/help/arxiv_identifier.html), [arxiv.org/category_taxonomy](https://arxiv.org/category_taxonomy).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/arxiv/add` | `{ title, subject?, author?, summary?, comment?, times? }` somebody has brought a paper this minute. With times: so many of them, each with its number in the title |
| `POST /_dev/arxiv/put_pdf` | `{ paper, pdf }` this PDF, in base64, takes the place of the one of the newest version |
| `POST /_dev/arxiv/empty_pages` | `{ times }` the next so many answers say how many papers there are, and have none of them, as arXiv does at times |
| `POST /_dev/arxiv/begin_to_count` | `{}` the pauses are measured from now on |

### Hacker News: stories, comments and people

`hacker_news`, at `/hacker-news.firebaseio.com`, `/hn.algolia.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| A number or a name that is not there | 200 with null | [github.com](https://github.com/HackerNews/API#items) |
| An address that is not there, and every change | 401 Permission denied | [firebase.google.com](https://firebase.google.com/docs/reference/rest/database#section-error-conditions) |
| A condition for a number that is wrong | 400 Invalid syntax for numeric condition | [hn.algolia.com](https://hn.algolia.com/api) |
| A comment that was taken away | 200 with "deleted" and without its words, or not at all in the search | [github.com](https://github.com/HackerNews/API#items) |
| More than 10,000 questions to the search in an hour from one address | 429 with a page | [hn.algolia.com](https://hn.algolia.com/api) |
| What lies behind the first 1,000 of a search | 200 with an empty list | [hn.algolia.com](https://hn.algolia.com/api) |

It does not play: the events of Firebase, with which a program hears of changes at once; options of a poll; the search for people, and one thing with everything below it from the search; how well a story fits: what has the most points comes first.

It follows these documents, read on 2026-12-31: [github.com/HackerNews/API](https://github.com/HackerNews/API), [github.com/HackerNews/API#items](https://github.com/HackerNews/API#items), [github.com/HackerNews/API#users](https://github.com/HackerNews/API#users), [github.com/HackerNews/API#live-data](https://github.com/HackerNews/API#live-data), [hn.algolia.com/api](https://hn.algolia.com/api).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/hacker_news/story` | `{ title, by?, url?, text?, points?, times? }` somebody posts a story this minute. With times: so many, each with its number in the title and a minute older than the one before |
| `POST /_dev/hacker_news/comment` | `{ under, by?, text?, times?, deep? }` somebody answers a story or a comment. With times: so many. With deep: each of them answers the one before |
| `POST /_dev/hacker_news/count_from` | `{ searches }` so many questions went to the search in this hour already |
| `POST /_dev/hacker_news/take_away` | `{ item, dead? }` its writer deletes it. With dead: the service hides it |

### n8n: workflows, their runs, and the addresses that start them

`n8n`, at `/fabrikam.app.n8n.cloud`, `/flows.globex.test`.

| It refuses | The answer | Document |
| --- | --- | --- |
| No key, or a wrong one | 401 'X-N8N-API-KEY' header required, or unauthorized | [docs.n8n.io](https://docs.n8n.io/connect/n8n-api/authentication) |
| A key without the scope of this call | 403 Forbidden | [docs.n8n.io](https://docs.n8n.io/connect/n8n-api/build-and-run/workflows) |
| A workflow or a run that is not there | 404 Not Found | [docs.n8n.io](https://docs.n8n.io/connect/n8n-api/build-and-run/executions) |
| More than 250 entries at once, or a name behind "?" that is not there | 400 with the name | [docs.n8n.io](https://docs.n8n.io/connect/n8n-api/pagination) |
| A workflow that has to be reviewed first | 409 review_required | [docs.n8n.io](https://docs.n8n.io/connect/n8n-api/build-and-run/workflows#publish-a-workflow) |
| Another workflow has the address already | 409 with the address | [docs.n8n.io](https://docs.n8n.io/connect/n8n-api/build-and-run/workflows#publish-a-workflow) |
| A trigger that cannot be turned on | 200, and "failed" at the publication status | [docs.n8n.io](https://docs.n8n.io/connect/n8n-api/build-and-run/workflows#retrieve-the-publication-status-of-a-workflow) |
| An address of a workflow that is off, or another method | 404 is not registered | [docs.n8n.io](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook#webhook-urls) |
| No token for a workflow that checks a JWT, a wrong signature, or one that is over | 401 No token provided, 403 invalid signature, 403 jwt expired | [docs.n8n.io](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook) |
| A workflow that answers at its end and goes wrong | 500 Error in workflow | [docs.n8n.io](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook) |
| Too many calls | 429 with Retry-After | [docs.n8n.io](https://docs.n8n.io/connect/n8n-api/rate-limits) |

It does not play: what the nodes do: a run gives what is written down for its workflow; making, changing, moving and deleting workflows; tags, variables, credentials, projects, users and the audit; Idempotency-Key; stopping and repeating a run; addresses with a place for a value, and those for a try.

It follows these documents, read on 2026-12-31: [docs.n8n.io/connect/n8n-api](https://docs.n8n.io/connect/n8n-api), [docs.n8n.io/connect/n8n-api/authentication](https://docs.n8n.io/connect/n8n-api/authentication), [docs.n8n.io/connect/n8n-api/pagination](https://docs.n8n.io/connect/n8n-api/pagination), [docs.n8n.io/connect/n8n-api/rate-limits](https://docs.n8n.io/connect/n8n-api/rate-limits), [docs.n8n.io/connect/n8n-api/build-and-run/workflows](https://docs.n8n.io/connect/n8n-api/build-and-run/workflows), [docs.n8n.io/connect/n8n-api/build-and-run/executions](https://docs.n8n.io/connect/n8n-api/build-and-run/executions), [docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook), [docs.n8n.io/integrations/builtin/credentials/jwt](https://docs.n8n.io/integrations/builtin/credentials/jwt), [github.com/n8n-io/n8n/tree/master/packages/cli/src/webhooks](https://github.com/n8n-io/n8n/tree/master/packages/cli/src/webhooks).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/n8n/run` | `{ workflow, body?, mode?, site? }` it starts by itself (mode: trigger), or somebody starts it by hand (manual) |
| `POST /_dev/n8n/finish` | `{ run, problem?, site? }` the run comes to its end this moment. With problem: it goes wrong with these words |
| `POST /_dev/n8n/go_on` | `{ run, site? }` somebody answers what the run waits for |
| `POST /_dev/n8n/stop` | `{ run, site? }` somebody stops the run |
| `POST /_dev/n8n/takes` | `{ workflow, ms, site? }` from now on a run of it takes so long |
| `POST /_dev/n8n/busy` | `{ ms, site? }` every new run waits so long for its turn |
| `POST /_dev/n8n/passphrase` | `{ to?, site? }` somebody writes another passphrase into the credential of n8n |
| `POST /_dev/n8n/auth` | `{ workflow, auth, site? }` its Webhook node checks this from now on: none, jwtAuth, headerAuth or basicAuth |
| `POST /_dev/n8n/hide` | `{ workflow, how?, site? }` n8n shows no more what its runs have seen: redacted, too_long, or without "how" all of it again |
| `POST /_dev/n8n/change` | `{ workflow, name?, address?, site? }` somebody changes it, or the address of its Webhook node, and does not publish that |
| `POST /_dev/n8n/switch` | `{ workflow, on, site? }` somebody turns it on or off in n8n |
| `POST /_dev/n8n/turning_on` | `{ ms?, problem?, site? }` turning a workflow on takes so long in the background from now on. With problem: it goes wrong with these words |
| `POST /_dev/n8n/review` | `{ needed, site? }` whether every version needs a review before it is published |
| `POST /_dev/n8n/forget` | `{ workflow, site? }` n8n deletes the old runs of it |
| `POST /_dev/n8n/many` | `{ workflows?, runs?, site? }` so many more workflows, and so many more runs of "Good morning" |
| `POST /_dev/n8n/start_ours` | `{ address, secret, body?, id? }` a workflow of n8n starts one of the app: its Crypto node signs the time and the body, with the number of the run as "id" in it, and its HTTP Request node sends them |

### Contentful: entries, pictures and what is public of them

`contentful`, at `/api.contentful.com`, `/upload.contentful.com`, `/api.eu.contentful.com`, `/upload.eu.contentful.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| No token, or a wrong one | 401 AccessTokenInvalid | [www.contentful.com](https://www.contentful.com/developers/docs/references/errors/) |
| A change with a token that only reads | 403 AccessDenied | [www.contentful.com](https://www.contentful.com/developers/docs/references/errors/) |
| A space, an environment, an entry or an asset that is not there or that the account may not see | 404 NotFound | [www.contentful.com](https://www.contentful.com/developers/docs/references/errors/) |
| A change without the version of now | 409 VersionMismatch | [www.contentful.com](https://www.contentful.com/developers/docs/references/content-management-api/#updating-and-version-locking) |
| A value of another kind than the field takes, or a field that is not there | 422 ValidationFailed with the path | [www.contentful.com](https://www.contentful.com/developers/docs/references/errors/) |
| Publishing an entry in which a needed field is empty, or that breaks a rule of a field | 422 ValidationFailed with the path | [www.contentful.com](https://www.contentful.com/developers/docs/references/errors/) |
| Publishing an entry that links to one that is not there | 422 UnresolvedLinks | [www.contentful.com](https://www.contentful.com/developers/docs/references/errors/) |
| Publishing single languages where that is not turned on | 403 AccessDenied | [www.contentful.com](https://www.contentful.com/developers/docs/references/content-management-api/entries/) |
| A question for a field without its kind of content, or a word behind "?" that nobody knows | 400 InvalidQuery | [www.contentful.com](https://www.contentful.com/developers/docs/references/content-delivery-api/search-parameters) |
| More than 1,000 entries on a page | 400 BadRequest | [www.contentful.com](https://www.contentful.com/developers/docs/references/content-delivery-api/search-parameters) |
| Taking back what is not public, and archiving what is | 400 BadRequest | [www.contentful.com](https://www.contentful.com/developers/docs/references/content-management-api/entries/) |
| More than 7 calls in a second | 429 RateLimitExceeded with X-Contentful-RateLimit-Reset | [www.contentful.com](https://www.contentful.com/developers/docs/references/content-management-api/#api-rate-limits) |

It does not play: making and changing kinds of content, languages, environments and people; releases, scheduled publishing, workflows, tasks, comments and bulk actions; JSON Patch, snapshots and references; pages with a cursor, and orders other than by the time of the change; the delivery of published contents, and the bytes behind the address of an asset; a space that sleeps (502 Hibernated).

It follows these documents, read on 2026-12-31: [www.contentful.com/developers/docs/references/content-management-api](https://www.contentful.com/developers/docs/references/content-management-api/), [www.contentful.com/developers/docs/references/content-management-api/entries](https://www.contentful.com/developers/docs/references/content-management-api/entries/), [www.contentful.com/developers/docs/references/content-management-api/entries/publish-an-entry](https://www.contentful.com/developers/docs/references/content-management-api/entries/publish-an-entry/), [www.contentful.com/developers/docs/references/content-management-api/assets](https://www.contentful.com/developers/docs/references/content-management-api/assets/), [www.contentful.com/developers/docs/references/content-management-api/uploads](https://www.contentful.com/developers/docs/references/content-management-api/uploads/), [www.contentful.com/developers/docs/references/content-management-api/search-parameters](https://www.contentful.com/developers/docs/references/content-management-api/search-parameters), [www.contentful.com/developers/docs/references/content-management-api/access-tokens](https://www.contentful.com/developers/docs/references/content-management-api/access-tokens/), [www.contentful.com/developers/docs/references/content-delivery-api/search-parameters](https://www.contentful.com/developers/docs/references/content-delivery-api/search-parameters), [www.contentful.com/developers/docs/references/errors](https://www.contentful.com/developers/docs/references/errors/), [www.contentful.com/developers/docs/tutorials/general/determine-entry-asset-state](https://www.contentful.com/developers/docs/tutorials/general/determine-entry-asset-state/), [www.contentful.com/help/localization/locale-based-publishing](https://www.contentful.com/help/localization/locale-based-publishing/), [github.com/contentful/contentful-management.js](https://github.com/contentful/contentful-management.js), [github.com/contentful/rich-text](https://github.com/contentful/rich-text).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/contentful/change` | `{ entry, field, language?, value, space?, environment? }` somebody else writes this into the draft |
| `POST /_dev/contentful/language` | `{ language, mayBeEmpty?, isWritable?, space?, environment? }` an administrator changes the settings of a language |
| `POST /_dev/contentful/one_by_one` | `{ on, space?, environment? }` whether languages are published one by one |
| `POST /_dev/contentful/reads_for` | `{ ms }` so long Contentful needs from now on until it has read a file |
| `POST /_dev/contentful/delete` | `{ entry, space?, environment? }` somebody deletes an entry or an asset |
| `POST /_dev/contentful/many` | `{ entries, space?, environment? }` so many more pages |

### Algolia: indexes, their records and what people look for

`algolia`, at `/fbrk1shop9.algolia.net`, `/glbx2shop7.algolia.net`, `/analytics.us.algolia.com`, `/analytics.de.algolia.com`.

| It refuses | The answer | Document |
| --- | --- | --- |
| No key, a wrong one, or the key of another application | 403 "Invalid Application-ID or API key" | [www.algolia.com](https://www.algolia.com/doc/guides/security/api-keys) |
| A call for which the key lacks the right | 403 "Method not allowed with this API key" | [www.algolia.com](https://www.algolia.com/doc/guides/security/api-keys) |
| An index for which the key does not hold | 403 "Index not allowed with this API key" | [www.algolia.com](https://www.algolia.com/doc/guides/security/api-keys) |
| An index that is not there | 404 "Index … does not exist" | [www.algolia.com](https://www.algolia.com/doc/rest-api/search) |
| A record that is not there | 404 "ObjectID does not exist" | [www.algolia.com](https://www.algolia.com/doc/rest-api/search) |
| A record that is too big: then nothing of the whole call is written | 400 "Record at the position … is too big" | [www.algolia.com](https://www.algolia.com/doc/guides/sending-and-managing-data/send-and-update-your-data/how-to/recover-from-ingestion-failures) |
| A filter that cannot be read | 400 "filters: Syntax error" | [www.algolia.com](https://www.algolia.com/doc/api-reference/api-parameters/filters) |
| Writing into a copy that only sorts otherwise | 403 with the reason | [www.algolia.com](https://www.algolia.com/doc/rest-api/search) |
| More than 100 questions for numbers in a minute | 429 with x-ratelimit-reset | [www.algolia.com](https://www.algolia.com/doc/rest-api/analytics) |

It does not play: words that are typed wrong, synonyms, rules, and the order of the results beyond one number; changing settings, keys and whole indexes, and reading an index from end to end (browse); places on a map, tags and A/B tests; secured keys, and keys that end; clicks, conversions and countries in the numbers.

It follows these documents, read on 2026-12-31: [www.algolia.com/doc/rest-api/search](https://www.algolia.com/doc/rest-api/search), [www.algolia.com/doc/rest-api/analytics](https://www.algolia.com/doc/rest-api/analytics), [www.algolia.com/doc/guides/security/api-keys](https://www.algolia.com/doc/guides/security/api-keys), [www.algolia.com/doc/api-reference/api-parameters/filters](https://www.algolia.com/doc/api-reference/api-parameters/filters), [www.algolia.com/doc/guides/managing-results/refine-results/filtering](https://www.algolia.com/doc/guides/managing-results/refine-results/filtering), [www.algolia.com/doc/guides/scaling/algolia-service-limits](https://www.algolia.com/doc/guides/scaling/algolia-service-limits), [www.algolia.com/doc/guides/sending-and-managing-data/send-and-update-your-data/how-to/recover-from-ingestion-failures](https://www.algolia.com/doc/guides/sending-and-managing-data/send-and-update-your-data/how-to/recover-from-ingestion-failures), [www.algolia.com/doc/guides/sending-and-managing-data/send-and-update-your-data/in-depth/index-operations-are-asynchronous](https://www.algolia.com/doc/guides/sending-and-managing-data/send-and-update-your-data/in-depth/index-operations-are-asynchronous).

| Command | What it takes and does |
| --- | --- |
| `POST /_dev/algolia/put` | `{ record, values, index?, company? }` somebody else writes these values into a record, or makes it |
| `POST /_dev/algolia/delete` | `{ record, index?, company? }` somebody deletes a record |
| `POST /_dev/algolia/works_for` | `{ ms }` so long Algolia needs from now on until a change is searched |
| `POST /_dev/algolia/alike` | `{ records, index?, company? }` so many more records, which are only counted and made when somebody reads them |
| `POST /_dev/algolia/search` | `{ words, index?, company? }` a visitor of the shop looks for something |

<!-- end of services -->

## What this does not prove

A made-up service is as right as the reading of the document behind it. What nobody can know without an account, such as how a card looks in the real chat, or whether an administrator's settings refuse the app, is on the list of checks with real accounts in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).
