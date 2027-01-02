# The company map as a graph

**Map, Graph** shows what the company has and how it belongs together: things and objects as boxes, links as lines with their word, numbers and words beside what they speak
about. It is there when the switch `cloud.company_map` is on ([the switches](company-map-run.md#the-switches)). The words on the page are those of
[the words of the company map](company-map-words.md).

![The thing Customer in the middle with what belongs to it, and beside the picture what it means and how its key is read in each system](assets/company-map-graph.webp)

## What a person sees

| | |
| --- | --- |
| A box | One entry: a sign for its kind, its name, and where it stands. Nearer, a box shows its fields, and a thing shows its objects. |
| A line | A link between two entries, with its word. An arrow says in which direction the word is read: an order *was placed by* a customer. A thin line leads from a number or a word to what it speaks about. Where another box is in the way and there is room beside it, the line goes past it, so that its word is seen. |
| A solid border | Somebody approved it. |
| A broken border | Nobody has approved it yet. Of a proposed link the word says how sure the proposal is, from 0 to 1. |
| A dotted border | It was approved, and its source has changed since. |
| A dot at the corner | You have changed it and not saved it yet. Nobody else sees that. |

Only what somebody may see is there. A link to an entry that they may not see is not there either, and is not counted in a folded group. It is worked out anew with each look: whoever
loses the right to a source sees nothing more of it with the next one. Whoever may neither write nor approve sees what is approved, as it was approved.

From far away only names are left, and the most important ones first: things before objects, and what has many links before what has few. A name that would cover another one or the head
of a group is shortened or left out.

## What a person can do

- **Move and come closer**: hold the ground and move it, use the wheel, two fingers, **+** and **−**. **Fit** shows everything again.
- **Find an entry**: type a part of its name, of another name for it, of a field, or of its table. Enter goes to the first one.
- **Open an entry**: press it. What it is in plain words, who is responsible and what it goes with stands beside the graph. Each line leads to the entry at its other end, so the map
  can be walked without the picture. Under it is the way to all of the entry, in the tab Entries. An entry that was read in a document says so (*Said in*).
- **Decide on proposals**, with what each of them rests on: [below](#deciding-on-proposals).
- **Show less or more**: by kind, state, source, area and who is responsible. What is left closes up, and stands again where it was when everything is shown.
- **Find the way between two entries**: open one, press **Find the way from here**, and press the other one, or find it by its name. The shortest way is drawn strongly, all of it is on the
  screen, and its steps stand beside it as sentences: *Invoice goes to Customer, Complaint comes from Customer*. Each step leads to what it names. Of two ways that are as long the one over approved links
  is taken, before one over proposals, and one over a word or a number only when there is no other. When what you chose under **Show** leaves out a part of the way, it says so and shows it with one
  press. It goes only through what you may see.
- **See what stands alone**: **Only what stands alone** leaves the things and objects that no link joins with another one, and the numbers and words that speak about nothing. Often a link is
  missing there, or the entry is not needed.
- **Group** by source, by area or by who is responsible. A folded group says how many entries are in it, and its lines say how many they stand for. What stands in several sources is
  in the group of the one that leads. A number or a word that no source has is in the group of what it speaks about. Documents, code and tools are where something was said, and make
  no group.
- What you choose under **Show** or as a group is shown with all of it, also when you were close to something else before. An entry that is open and still there stays where you can see it.
- **As a list** shows the same entries with the same filters.
- **Take along**: as a picture (PNG), as a drawing (SVG), or on paper. Below it stand the organisation, the day, and whether something was left out.

The address of the page keeps the open entry, the filters, the groups and the way. Whoever gets the link sees the same, as far as they may. Back goes back to the entry before.

### A large map

A map of thousands of entries is used like a small one. It begins in groups by area (by source, when no entry has an area), and what is drawn depends on how near somebody is:

| From | What stands there |
| --- | --- |
| Far | Each group with how many entries are in it. The thicker a line between two, the more links it stands for. |
| Nearer | Neighbourhoods: what belongs together stands together, and each has the name of the entry with the most links in it, with how many more there are. |
| Near | The entries, and nearer still their fields. |

A press on a group or a neighbourhood comes closer, until something of what is in it is seen. Never more than 2,000 marks are drawn at once. The six largest areas have a colour: in the chip of the
filter and at the left side of their boxes, always together with their name. What is in the boxes is read when somebody comes near; **Find an entry** looks through the fields of all of them, also of those
that nobody has looked at. A picture that is taken along has the part that was on the screen, and says so.

### Who else looks at it

Below the filters stands who else has the graph open, and at the corner of a box who has it open: *Mia and Eddie look at this too*. At a box that is small from where
you are, the face stands above the name. A press on a face goes to what that person has open. Whoever sees
others is seen by them, and nobody else is: the other tabs of the map show nobody. Of an entry that somebody may not see they only learn that the other person looks at the map, which is the same as
when that person has nothing open. It is over when somebody leaves the page, is signed out, or may not read the map any more, and a minute after their computer fell asleep. None of it is kept.

### Without a mouse

Everything in the graph can be done with the keyboard. The picture is one stop of Tab, and from there:

| Key | What it does |
| --- | --- |
| Arrow keys | Go along a link to the next box in that direction, and say the link: *Order was placed by Customer*. Where no link goes that way, to the nearest box. |
| Shift and an arrow key | The nearest box in that direction, with or without a link. |
| Enter | Opens the entry, or folds and unfolds a group. |
| Letter L | Draws a link from here. The next box that is pressed with Enter is the other end. |
| Letter J | Joins it with another thing or object, in the same way. |
| Letter M | Everything else that can be done with the box: another name, all its fields, splitting it, putting it somewhere else, taking it out. |
| A and R | Approve and reject a proposal. Where it is not open yet, the first press opens it with what it rests on, and the next one decides. R asks for the reason. Each does what the button on the page does. Where you may not approve it, A goes to the reason why. |
| Ctrl or Cmd and Z | Takes the last change back. With Shift it is made again. |
| Letter T | The same as a list, at the same entry, and back. In the list the arrow keys, Home and End go from row to row. |
| Alt and an arrow key | Moves the box, for whoever may write. With Shift it goes farther. |
| + and −, 0 | Closer, farther away, everything. |
| Esc | Closes what was opened last, and only that. The focus goes back to where it was. |
| Question mark | Shows these keys, or puts them away. |

The card **Without a mouse** says the same. It comes by itself when somebody uses the keyboard in the picture for the first time; who closes it does not see it again, and `?` or the button below the
picture brings it back. The letters count only while the keyboard is in the picture, in a row of the list, at a line of the proposals or in the open entry: in a field they are letters. On a keyboard with other letters
(Cyrillic, Greek, Arabic) it is the key at the same place. When a box is taken out the focus goes to the box that stood nearest to it.

**With a screen reader** a box is said in one sentence: *Customer, Thing in CRM, ERP and Support, 4 links, Approved*. With an arrow key the link is said too, and each step of a change as soon as it is
made: what to press next, what is done and not saved yet, what was taken back. What other people change meanwhile is said in one sentence, at most every ten seconds, and the keyboard stays where it is.
The list has the same as the picture: what it is, where it stands, how much hangs on it, who has it open, and what is on the way.

Whoever uses a mouse or a finger and cannot pull presses twice: **Change**, **Put it somewhere else**, and then the place. A link goes the same way, with **Draw a link from here**.

### On a phone

On a narrow screen the whole map is too small to be pressed. So one thing stands in the middle with what goes with it: above it what leads to it, below it what it leads to, and then the numbers and
words that speak about it. Press one of them, and it goes to the middle. Each link has its word between the two, and the word can be pressed too. Everything is at least as large as a fingertip.

What is open lies in a sheet at the bottom of the screen, below the picture and never over it. The button at its top, **Show more of it**, pulls it up, and **Show less of it** lets it down again. **Whole map** shows the picture of
everything, and **Close-up** brings the one thing back.

Everything that can be changed on a large screen can be changed here, and nothing has to be pulled: for a link or for joining two boxes, the page shows as a list what can be the other end, and one
press takes it. A way through the map is looked for in the same way.

### Come close, and with other colours

The page can be made larger in the browser up to 400 %. It is then laid out as on a phone, and where the screen is not high its head goes away with the rest when somebody scrolls.

Nothing is said by colour alone: a border is solid, broken or dotted, each box has a sign for its kind, and the colour of an area stands only where its name can be read too. Text has a contrast of at
least 4.5 to 1 and each line that means something one of at least 3 to 1, in light and dark. With a contrast theme of the system the picture takes the system's colours. Whoever asked the system for less
movement is at once where the picture would otherwise travel to.

## Where the boxes stand

Each box gets a place from what it goes with, and keeps it. What somebody moves stays there for everybody, and a new entry goes to a free place beside what it goes with. Each way to
group has places of its own, and in each group a box has its own: an entry that goes to another area finds a new place there, and its old one when it comes back. Whoever may write entries may move boxes. Somebody who only reads, moves the whole picture. While something is left out no box can be moved, because
what is left stands closer together than it does in the whole map. From a phone the places that were worked out are not kept: its picture is high and narrow.

What others change comes by itself, within two seconds and without moving the picture: the page hears which entry changed and reads that one. When much changes at once, or nobody knows what, it reads
all of the map, at most every three seconds; in any case every minute, and every five minutes of a large map.

## Changing the map

Whoever may write changes the map in the picture. Nothing is saved while they do: each step stands under **Your changes**, can be taken back and made again, and is there again after a reload, in
this browser and for this person in this organisation only. Nobody else sees any of it before **Save**.

The steps are in three places, and it does not matter which one somebody takes: the menu of a box (right mouse button), **Change** beside the open entry (for a finger and the keyboard), and **New entry**
beside the name of the map. The right mouse button on the empty ground makes something new there. For a second box the page asks for it: press it in the picture, or find it with the field.

| Step | What it does |
| --- | --- |
| **Draw a link** | From the border of one box to another one. The form proposes which field holds the key of the other side and how the two keys become the same, and says what it found: *39,870 of 41,200 different keys find one order.* Somebody can choose another field or write another rule, and it is tried again. |
| **Join** two boxes | One thing comes out of two. Before the step is taken, the page says what becomes of each link, number and word that hangs on them, and which numbers would count something else. Where there is a choice, the person makes it. |
| **Split** a thing | Its objects go into two things, and each link, number and word goes with one of them. |
| **Change** a name, a word or a sentence | In its place, or in the form of the entry. |
| **New** thing, number or word | At the place of the press. |
| **Take out** | The entry and what cannot be without it. When it says in which currency the amounts of another table are, these amounts stay, nobody adds them up any more, and the numbers that are made of them go too. |

**Save** sends all of it at once, and all of it is saved or nothing. What somebody writes is a draft and waits for another person's yes, as everywhere in the map; nothing that counts is another
one until then. Somebody who is alone in the organisation can let it count at once, as one version; an amount of money, an action, a guess and everything with a high risk are approved by
themselves. What goes out goes at once when nobody had approved it, or when the person may approve and nothing that counts names it any more. Otherwise somebody
[wants it out](company-map.md#the-life-of-an-entry) until the other entries are approved.

When somebody else changed one of the entries meanwhile, nothing is saved. Both texts stand beside each other, and the person takes one of them or writes a third. When somebody only approved it, the page says so, also before the press, and it is saved with the next one. When the map says all of it already,
for example because the same person saved it in another tab, the page says so and nothing is left to save.

When the line is gone or the sign-in ends while it is saved, the changes stay where they are, and the same save goes on by itself as soon as the map can be reached again. It has the same key
each time, so nothing is saved twice. What the person has taken back in the meantime is not sent by itself.

### A link is tried with the rights of whoever draws it

Every question goes to the two sources as one that this person types: their right to the source, closed tables, hidden columns, the limits and the record of questions (title *The map tries a new
link*). A source that is not for them gets the same answer as one that nobody has. The keys are compared in memory and are gone with the answer, which has counts and the rule and no key. It works
with sources that Cowork reaches; of a source that only a Runtime reaches the page says that the link cannot be tried, and it can be saved all the same.

Two objects of one source are compared as they are. Between two sources one of the two has to be a thing, because only a thing has a key that all sources share; the page makes one in the same step.
How the key is written is looked for on both sides then: when the shop says `42` and the help desk `C-00042`, the rule belongs to the help desk's part of the new thing, and the link of the shop needs none.
When made-up keys of the same form would find a partner nearly as often, the page says that the share proves little.

## Deciding on proposals

Beside the graph stands how many proposals it shows, and about how many minutes they take. It counts what the picture shows: with a filter on *Sales* only the proposals of Sales. What
waits outside of it is said below, with a button that shows it. Approved entries that are to change or to go, and outdated ones, are no proposals: a line below says how many there are, and leads to them
in the tab *Entries*. Who may not approve sees what a proposal rests on, and no buttons.

Press a proposal, in the graph or in the list. Beside it stands:

| | |
| --- | --- |
| What it says | What it means, and in one sentence how it is counted or which columns hold the same. Its formula stands on its page, behind **Read all of it**. |
| How sure it is | From 0 to 1, as the one who found it says. From 0.9 on it counts as sure. |
| What speaks against it | First of all, when there is something. |
| Where the keys lie, and three keys | Of a thing in several sources, or of a link: the table and the column in each source, and a key as it looks there. **The keys are made up.** They have the form of the real ones, and no row of a source is kept. |
| How many keys agree | Such as *11,870 of 12,004 keys agree*, with the rule after which they do. |
| The sentence of a document | When somebody read it there. |
| What only you know | A question that nothing could answer. |
| What it does to a number | For a number that counts already: its value today and then. Only for whoever may ask its sources. |

Then decide, in the same words as in [the tab Entries](company-map-entries.md):

- **Approve**. The next proposal opens by itself.
- **Change it first** opens the form, and the change stands in the graph. Save it first. Then somebody can decide about it.
- **Reject**, with a reason. It does not come back, whatever the next draft says about it. Somebody can bring it back under *Entries*, with the filter *Taken out*.
- **Later** puts it behind all others.

**What belongs together goes together.** A thing with the tables in which it lies, and with its links to what counts already, can be approved with one press. You see the list first. What needs a
look of its own stays behind, and is named.

**Approve the sure ones** does the same for up to 50. You see each of them in short: what it means, how it is counted or which columns hold the same, the sentence of a document, and how sure it is.
Its formula and its place in the database stand behind **All that it says**. **Not this one** leaves one out. It keeps its line, and the next list does not bring it again while the page is open. Nobody can put these into the list, also not with a request that they write by hand: actions, amounts and rules about money, everything with a high risk, what something speaks against, what has a question, and a guess that is less sure than 0.9. What you wrote yourself is not among them either: its line says that somebody else has to approve it. What only the whole map says against an entry counts here as on its own page, such as another entry of the same name that means something else.

Of two people who decide on the same proposal one is faster. The other one is told who it was, and nothing of their press counts. When a proposal changed since it was on the screen, it is not
approved, and the page shows what it says now.

The order is the one in which it is easiest: first a thing, then the tables in which it lies and its links, then the next thing. Numbers, words and rules come last, because they name all of these.

## The routes

| Route | What it does |
| --- | --- |
| `GET /orgs/{orgId}/company-map/graph` | Everything that the caller may see, short: the kind, name, state, sources, fields by name and ends of each entry, the names of its sources and of who is responsible, and the places. `mayWrite` says whether they may move boxes. Needs `company_map.read`. `beside` counts what has no box in the picture, such as a match of two lists, so the page says the same number of entries as the list. |
| `GET /orgs/{orgId}/company-map/graph/parts?of=` | The same of up to 40 entries, with everything that is in them. With `near=true` also what names them, up to 1,000 entries; `more` says that it was not all. One that is not among them is not there for the caller. Needs `company_map.read`. |
| `GET /orgs/{orgId}/company-map/graph/find?words=` | The keys of the entries that have these letters anywhere in them, up to 2,000. Needs `company_map.read`. |
| `PUT /orgs/{orgId}/company-map/graph/here` | Says that the caller looks at the graph, and which entry they have open. `window` is the name that the page gave its stream (`GET …/company-map/events?window=`), on which it hears of the others. An entry that is not there for the caller is taken as none, without a word. Needs `company_map.read`. |
| `GET /orgs/{orgId}/company-map/graph/texts?of=` | What up to 40 entries say, what hangs on them, and what one of all these names: everything that a step has to know. Needs `company_map.write`. |
| `POST /orgs/{orgId}/company-map/graph/try-link` | Tries a link between two lists, which the page describes by their tables and keys. Answers within a minute. Needs `company_map.write`, and the right to ask both sources. |
| `POST /orgs/{orgId}/company-map/graph/changes` | Saves up to 1,000 changed entries, all or nothing. Needs `company_map.write`. With an `Idempotency-Key` a second attempt is harmless. 409 `conflict` names each entry that is in the way, and why. |
| `PUT /orgs/{orgId}/company-map/graph/places` | Keeps places of boxes, up to 2,000 at once, for everybody. A box that the caller does not see is left out without a word. Needs `company_map.write`. |

With more than 2,000 entries `…/graph` comes `short`: each entry without its fields and with how many it has (`fieldCount`), and `…/graph/parts` has the rest. 20,000 entries are 0.3 MB that way.

`…/graph`, `…/graph/parts` and `…/graph/find` take a browser session or a token with the scope `company_map:read`; all others take a signed-in person. The map and its texts may be read 240 times a
minute, parts of it 600 times, looked through 120 times, boxes moved 120 times, links tried and changes saved 30 times each, and all of them answer 403 `feature_disabled` while the switch is off. A place says nothing about an entry, so the audit log has no record of it.

## For developers

It is the part GRF of the company map (#2424). Why it is drawn the way it is says [decision 0055](../adr/0055-own-drawing-of-the-company-map.md).

| Where | What |
| --- | --- |
| `packages/agent-ontology/src/graph` | From entries to boxes, lines and groups, and what the filters leave. `short.ts`: an entry without what is in it, and a map with some entries read anew. No browser. |
| `packages/agent-ontology/src/edit` | The steps: join, split, take out, a new link, undo and redo, and what each does to everything else. No browser and no server. `across/link-between.ts` finds the fields and the rule of a link. |
| `packages/agent-picture/src/map` | Where each box stands, what is drawn at which distance, and the canvas and SVG made of it. `far.ts`: what a large map shows from which distance. |
| `packages/agent-picture/src/stage` | Moving and zooming, shared with the whole graph of a knowledge base in the Console. |
| `apps/web/src/company-map/graph/edit` | Changing the map: `desk.ts` keeps the steps of one person in their browser, saves them with one key and compares them with what others did; `use-editing.tsx` brings them into the picture; `link.ts` what the dialog of a link asks and makes; one file for each dialog. |
| `apps/web/src/company-map/graph/decide` | Deciding on proposals: `proposals.ts` the order, what belongs together and how long it takes; `Evidence.tsx` what a proposal rests on; `Proposal.tsx` the open one; `ProposalsCard.tsx` the list; `TogetherDialog.tsx` several with one press; `use-deciding.tsx` brings them into the page. Which ones go together is said by the server with each entry (`keeps`, from `packages/agent-ontology/src/entry/sure.ts`), and it looks again when somebody decides. |
| `apps/web/src/company-map/graph` | The page: `address.ts` what the address keeps, `picture.ts` what is shown, `MapPicture.tsx` the canvas with a transparent button over each box (what the keyboard and a screen reader reach), `AroundView.tsx` and `around.ts` one thing with what goes with it for a phone, `MapList.tsx` the list, `KeysCard.tsx` the keys, `use-said-changes.ts` what a screen reader says when others change something, `source.ts` and `reader.ts` how it is read, kept up to date and how places are kept, `lookers.ts` and `WhoLooks.tsx` who else looks, `areas.ts` the colours of the areas. |
| `apps/platform-api/src/company-map/graph` | The routes: `answer.ts` what of an entry is told, `parts.ts` some entries alone, `looking.ts` who looks right now (in memory, told between the instances by `company_map_looking`), `texts.ts` what somebody has in front of them before they change something, `try-link.ts` a link against the data, `places.ts` who gets which place, `store.ts` the table `company_map_places`. What somebody may see comes from `seenEntries` of the store and from nowhere else. |
| `/dev/map` of a development build | The page with made-up entries. `?sample=500` is a company with 500 entries, `?sample=20000` a large one; `none`, `one`, `star`, `circle`, `twins` and `names` are the corner cases. `wait`, `fail` and `may=no` make an answer slow, broken, or for somebody who only reads. |

Tests: the unit tests beside each part, `apps/platform-api/src/company-map/graph/__tests__/graph.integration.ts` for who sees what, and `apps/web/e2e/company-map-graph.e2e.ts`; the way between two entries has `way.test.ts` and `apps/web/e2e/company-map-way.e2e.ts`. A large map has
`packages/agent-picture/src/map/__tests__/far.test.ts`, `packages/agent-ontology/src/graph/__tests__/short.test.ts` (an entry read alone gives the same map as reading all of it, in 300 maps made by
chance), `parts.integration.ts`, `apps/web/e2e/company-map-large.e2e.ts` and, with the real service, `company-map-large-real.e2e.ts` (`LARGE=10000` for 20,000 entries); several people have `looking.integration.ts`,
`together-killed.integration.ts` (one of two copies of the service is killed while both save; `KILLS=30`) and `apps/web/e2e/company-map-together.e2e.ts`. Changing the map has
`packages/agent-ontology/src/edit/__tests__/chains.test.ts` (1,000 chains of steps made by chance; `CHAINS=10000` for more), `save-killed.integration.ts` (the service is killed while it saves; `KILLS=30`),
`save.integration.ts`, `try-link.integration.ts` and `apps/web/e2e/company-map-graph-change.e2e.ts`, which works against the real service. Deciding has `proposals.integration.ts` and
`apps/web/e2e/company-map-proposals.e2e.ts`, and `company-map-seventy.e2e.ts` has 70 proposals of which 10 are wrong. Without a mouse has
`company-map-keys.e2e.ts` (all steps of a change with the keyboard, and the same with a thumb), `company-map-for-all.e2e.ts` (contrast, 200 and 400 %, both languages) and `by-ear/map.e2e.ts`, which
listens to a real screen reader in Chromium and Firefox (`bun run test:by-ear --project=firefox map` in `apps/web`, needs Docker). The numbers of the tests about speed count with one worker:
`bun run test:e2e:web company-map-graph --workers=1 --project=chromium`.
