# On your phone: the app, and messages while it is closed

Agents work for minutes or hours, and stop to ask. With this you hear of it without a page open: a message comes on your
phone or your computer, a tap opens the right thread, and a question with two short answers is answered in the message
itself. The web app can also be put on the phone as an app. There is nothing to get from an app store.

The messages are the switch `cloud.push` (EVR-1). It is off until somebody who runs the product opens it for your organisation
([kill-switches.md](../runbooks/kill-switches.md#cloudpush)). [Working in Cowork on a phone](#work-in-cowork-on-a-phone) needs no switch. The first part of this page is for everybody, the second one for
[whoever runs or develops the product](#how-it-works).

## Put the app on your phone

| On | Do this |
| --- | --- |
| Android (Chrome, Edge, Samsung Internet) | Open the web app, open the browser's menu, choose **Install app** or **Add to Home screen**. |
| iPhone and iPad (iOS 16.4 or later) | Open the web app in Safari, tap **Share**, then **Add to Home Screen**. Messages work on an iPhone only after that, in the app you open from the Home Screen. |
| Windows, macOS, Linux, ChromeOS (Chrome, Edge) | **Account → Notifications → Install on this computer**, or the install sign in the address bar. |
| macOS (Safari) | **File → Add to Dock**. |
| Firefox | It installs no apps on a computer. Messages work without. |

The app is the web app in a window of its own: the same sign-in, the same pages, always the newest version. It keeps no pages
and no data on the phone. Without a connection it says so, with **Try again**.

## Allow messages

Open **Account → Notifications** on the device that shall get them, and press **Allow on this device**. The browser asks once
whether Nexgile may show notifications. Each device is allowed by itself, and stands under **Your devices** with the time of its
last message.

- **Try** sends one message at once, and the page says when it arrived.
- **End** takes a device off, from any other device too. Signing out on a device ends it at once.
- A device whose sign-in has run out gets one line more, that something waits and that you have to sign in again, and nothing else.
- A device that never answers any more is taken off by itself, and the list says so.

If the browser blocked notifications, the page says how to allow them again: a browser asks a person only once.

## What comes, and when

| Kind | For example | At first |
| --- | --- | --- |
| A question or a step waits | An agent asks something or wants to run a command; a review, a gate or a request waits for you | on |
| A thread is finished or failed | A thread, an agent's work or a reading of the code has ended | on |
| A budget is nearly used | A limit of the organisation, of Studio or of a reading of the code is near | off |
| Somebody shared something or named you | A document is shared with you, a comment names you | on |

**Account → Notifications** has a switch for each kind in the app, on phone and computer and by email, and below them one for
every single notification.

- **Quiet hours**: nothing rings from, for example, 19:00 to 7:30, and on Saturday and Sunday if you like, in your time zone. What
  still waits when they end comes as one message. What was answered or read meanwhile does not come.
- **Nothing for what you look at**: a message waits a moment, and is dropped when you read the notification on an open page.
- **One message for each thread**: the newest stands in the place of the one before. Finished threads are counted together: "3 threads are
  finished".
- **What is over goes away**: when a question was answered, by you or by a colleague, its message is taken off your devices. (On an iPhone
  it goes with the next message: Apple allows no message that shows nothing.)
- Pausing the notifications for some hours in the bell's menu pauses the messages of that browser too.

## What a message shows

A message can lie on a table where others read it, so it says little:

| Setting | A question reads |
| --- | --- |
| **Only that something waits** (at first) | "Something waits for you", and the name of the organisation |
| **With the first line** | The first line of the question, and the name of the thread |

Each person chooses for themselves. An organisation can allow only the first one, for everybody: **Settings → General → Messages on
phones** (owners and admins). Neither setting ever shows code, a command, a file or a secret.

## Answer in the message

With **With the first line**, a question that an agent asks with exactly two short answers ("Yes" and "No, only new") shows both as buttons.
Pressing one sends it to the agent, as if you had pressed it in the thread. It has your rights and no more, it needs you to be signed in on
that device, and it counts once: when a colleague or another device of yours was first, the message says so.

A command, a file, a folder, a budget or a secret is never allowed in a message. A tap opens the page, where you see all of it. Browsers show
the buttons on Android, Windows, ChromeOS, Linux and in Chrome and Edge on macOS; Safari, an iPhone and Firefox show none, and a tap opens the
question.

## Work in Cowork on a phone

Every screen of Cowork fits a window of 360 pixels, in the browser and in the app from the Home Screen. This is there without a
switch, in every organisation.

| You want to | Do this |
| --- | --- |
| Go to another place: workstreams, creations, search, skills, automations, the board | The sign at the top left of the workspace opens the menu. It holds what stands in the sidebar of a wide window. |
| Answer a question, or allow or refuse a step | Its card stands in the workstream and in the thread. When a card is too low for all of it (the phone lies on its side, the keyboard is open, the letters are large), the card scrolls: first what is asked, then the buttons. |
| Stop a thread | The square on its card, or in the thread. |
| Look at the changes | Open the thread, tap **Review changes**. Tap a line to write a comment to it. How the pull request stands, **Merge it** and **Ask for a change** are at the bottom, under the thumb; while there is no pull request yet, **Create PR** is there. |
| Choose something from a menu | Menus come from below. A tap beside a menu closes it. |
| See the Browser panel or the terminal of a chat | **⋯** at the top of the chat, then **Browser** or **Terminal**. Each fills the page; its cross leads back to the chat. |
| Change the settings of a workstream | **⋯** in the workstream, then **Settings**. The sections stand in a row at the top that moves sideways. |

Two things can only be read on a phone, and say so:

- **The terminal** shows what was printed. A phone's keyboard has no Ctrl, no Tab and no arrows, so nothing is typed there.
- **Files** open in a preview and not in the editor. Markdown can be changed there; for every other file open Nexgile on a wider screen.

What a finger presses is at least 44 pixels high and wide. With a mouse nothing is larger than before, however narrow the window is.

## How it works

The browsers' own push services carry the messages (Web Push: [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030),
[RFC 8291](https://www.rfc-editor.org/rfc/rfc8291), [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292)). No other service is between. A
message is encrypted for the one browser that gets it: the push service sees its size and when it was sent, and nothing else.

```
notify() → notifications ─┬─ in the app (stream)
                          ├─ email_outbox → email.send
                          └─ push_messages → push.send ─→ push service of the browser ─→ service worker → a message
runner: thread.wait_over ──→ push.refresh ─────────────→ takes it away
service worker: a press → POST …/push-messages/:id/answer → push.answer → threads:answerWait → the thread
```

| Part | Where |
| --- | --- |
| Keys: one of the platform, made at the first use and wrapped with the master key | `apps/platform-api/src/notifications/push/keys.ts` |
| Encryption, the key's signature, the list of push services | `web-push.ts` there |
| The devices, the settings of a person and of an organisation | `store.ts` |
| Which notification becomes a message, and the jobs it queues | `queue.ts` |
| What is sent: joining, quiet hours, last checks, taking back | `sender.ts`, `quiet.ts`, `words.ts` |
| A thread's question, and an answer | `threads.ts`; in the workspace `threads:getWait`, `threads:answerWait` |
| The routes | `handlers.ts`, `packages/platform-client/src/schemas/push.ts` |
| The browser's side | `apps/web/src/push/`, the page `apps/web/src/account/push/` |

### What is kept

| Table | What it holds | How long |
| --- | --- | --- |
| `push_keys` | The platform's key pair, wrapped with the master key. | — |
| `push_devices` | A browser that a person allowed: what it is, when a message was sent and arrived. Its address and keys are sealed. | until it ends; one that ended 30 days more, without the address |
| `push_settings` | Quiet hours, time zone, what a message shows. | with the person |
| `push_messages` | One message to one person: which notification, ids and short names, what became of it. Never a word of an agent. | 30 days, what it was about 7 days |
| `push_deliveries` | That message on one device. | with the message |

The words of a question are asked of its workspace at the moment the message is sent, and are kept nowhere on the way.

### What is checked before a message goes out

`push.send` runs 1.5 seconds after the notification and asks everything again: the switch, that the person may still see it (the same checks as
an email), their own switch for that kind, that they have not read it, that the thread still waits, the organisation's limit, at most 60
messages an hour for one person. A device whose session was signed out gets nothing; one whose session ran out gets only that something
waits. Each device shows an organisation's messages only if its own sign-in may open that organisation
([single-sign-on.md](single-sign-on.md)).

### What the server calls

Only these hosts, over HTTPS on port 443. An address of any other host is refused when a browser is added, and again at each message.

| Browser | Host |
| --- | --- |
| Chrome, Edge on Android, Samsung Internet, Opera | `fcm.googleapis.com`, `jmt17.google.com` |
| Firefox | `updates.push.services.mozilla.com` |
| Edge on Windows and macOS | `*.notify.windows.com` |
| Safari, and every browser on an iPhone or iPad | `*.push.apple.com` |

A company whose network lets a server call out only to a list of hosts adds them there. Devices reach their push service by themselves.

### The service worker

`/service-worker.js` does two things: it shows messages and takes them away, and it shows a page of its own when there is no connection. It keeps no page, no file and
no answer of the API. A new version takes over at once, so nobody is stuck on an old one: the file is asked for anew at each visit
(`Cache-Control: no-cache`), it does not wait for old tabs, and it never answers in the place of the server while the server can be reached. It is registered only in a
browser whose person allowed messages or installed the app, and is taken away when the switch is off.

### Keys and leaks

Nothing has to be set up: the key is made at the first use. `bun scripts/keys.ts rotate-push` makes a new one, and `--leaked` also ends every
device ([secrets-and-keys.md](secrets-and-keys.md)). The app subscribes again with the new key when a person opens it, without a
question.

### Watching it

| Metric | What it counts |
| --- | --- |
| `push_messages_total{kind,result}` | Messages by what became of them: `sent`, or why nobody was told (`read`, `over`, `turned_off`, `paused`, `no_device`, …). |
| `push_sends_total{service,result}` | What the push services answered: `sent`, `gone`, `later`, `refused`. |
| `push_seconds{kind}` | From the notification until a push service took its message. The target is 5 seconds for `waits`, in 95 of 100 cases. |
| `push_answers_total{result}` | Answers given in a message: `taken`, `too_late`, `failed`. |

Suggested alerts: `push_sends_total{result="refused"}` above 5% over 30 minutes (ticket: a push service does not know our key, or changed its rules); the
95th percentile of `push_seconds{kind="waits"}` above 5 for 30 minutes (ticket).

### On a developer's machine

Browsers allow service workers on `http://localhost`, so everything but the push service itself works in the local stack. The tests use a made-up push
service that checks the encryption and the signature strictly (`apps/platform-api/test/fakes/fake-push.ts`); `PLATFORM_PUSH_TEST_ORIGIN` lets the
API call it.

**What was tried so far:** all of it with the made-up push service, in Chromium with the real service worker. Nobody tried it with the push services of
Google, Apple, Mozilla and Microsoft yet, or on a real phone: the steps for that stand in
[issue #2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294). Do them before the switch goes on for a customer.
