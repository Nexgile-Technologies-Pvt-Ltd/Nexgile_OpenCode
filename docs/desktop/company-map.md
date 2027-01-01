# Ask the company map from a chat on your computer

A chat of the desktop app that runs on your own computer can ask your organisation's [company map](../cloud/company-map.md): "What was the turnover in December?" The answer is the same card as on
the page Ask of the web app, with the number that your organisation counts with. Issue USE-2 (#2466) built it, together with [`nexgile data`](../terminal/data.md) in the terminal.

- [What you need](#what-you-need) · [Ask](#ask) · [What stays on your computer](#what-stays-on-your-computer) · [Open the map](#open-the-map) · [When something is wrong](#when-something-is-wrong)
- [How it works](#how-it-works)

## What you need

This computer is signed in to [Nexgile Cloud](nexgile-cloud.md#sign-in) (**Settings → Account → Nexgile Cloud**), your organisation has a company map, and your role may ask its sources, which the role Editor
may. The same place in the settings then has the line **Company map**. If you signed in before this was there, the line asks for one more sign-in.

Without a sign-in, or without a map, nothing of it is there and the app is as it was: no line, no entry in the sidebar, and the agent does not know of it.

## Ask

Write the question into any chat on this computer. The agent passes it on in words, and the card stands in its answer. On the card you find what counted, where the number comes from, and whether it is an
approved number of the map. The agent does not see the answer, so it says nothing about the number.

Where there is no number you go on from the card itself: pick what you meant when a word means several things, ask one of the questions that have an answer, say a word to a rule for messages that asks first,
try again when a source did not answer, or stop a question that takes long.

You have several organisations? Name the one you mean, or the agent asks you.

## What stays on your computer

The chat keeps which question it was, and nothing of the answer: no number, no row, no name. The app has the answer in its memory for an hour, and forgets it when you close the app or sign out. A card that you
open later says so, and **Count it again** asks with your rights of that moment and shows the number of now.

To work on with the numbers on this computer, press **As a file** on the card, save the file, and tell the agent where it is. From then on the file is yours to look after, and the agent can read it.

## Open the map

**Overviews → Company map** in the sidebar, and **Open the map** in the settings, open the map itself in your browser. **Open in the browser** on a card opens the same question there, where you can also keep it
or say that it is wrong.

## When something is wrong

| What you see | What to do |
|---|---|
| "The sign-in of this computer was not asked for the company map yet" | press **Sign in** below it: your question is asked after it |
| "This computer is signed out of Nexgile Cloud" | the same |
| "This feature is turned off for now" | whoever looks after the cloud switches it on |
| "You may not ask here any more" | an administrator gives you the right, or opens the source for you |
| The agent says that it cannot ask the map | look for the line **Company map** under **Settings → Account → Nexgile Cloud** |

## How it works

| File | What is in it |
|---|---|
| `packages/session-tools-core/src/tool-defs.ts` | the tool `company_map_ask`, which only the desktop app offers, and only while this computer can ask |
| `packages/server-core/src/sessions/session-manager/map-questions.ts` | what the agent hears: the id of the question and a block for its message, never a word of the answer |
| `packages/server-core/src/cloud/own-map.ts` | where this computer can ask, the questions that are on their way, and the answers, in memory: 200 of them, for an hour, and only while the same person is signed in |
| `packages/app-ui/src/renderer/host/desktop/company-map/` | the card, the line in the settings and the entry in the sidebar |
| `packages/app-ui/src/renderer/components/company-map/asked-words.ts` | the sentences, which the web app uses too |

The question goes to `companyMap.ask`, the route of the web app's page Ask, with the sign-in of this computer. So the rights, the approvals, the limits, the switches `cloud.company_map` and `cloud.data_agent`, and the
entry in the [audit log](../cloud/audit-log.md) are the platform's, and nothing is decided on the computer. Where it can ask the platform says too (`companyMap.places`).

An agent that reads something on your computer could be led to ask a question that you did not mean. It gets nothing for it: the answer goes to you alone, the card shows what was asked, and the question is in your own
list in Ask. What an agent writes into a card itself is not taken for an answer, because the block holds an id and no number.

A chat that [goes on in the cloud](../cloud/move-a-chat.md) takes its questions along. There the card asks again by the id, as the person who opens it, and somebody else's question answers nobody else.

`packages/server-core/src/cloud/__tests__/own-map.test.ts` and `packages/server-core/src/sessions/map-questions.test.ts` test the way of a question, `desktop-company-map.test.tsx` in `packages/app-ui` the card,
and `apps/electron/e2e/company-map-ask.e2e.ts` the real app with a made-up cloud. `apps/web/e2e/company-map-desktop.e2e.ts` asks the real platform the same ten questions as the web app and the terminal.
