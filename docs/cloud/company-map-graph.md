# The company map as a graph

**Map, Graph** shows what the company has and how it belongs together: things and objects as boxes, links as lines with their word, numbers and words beside what they speak
about. It is the part GRF of the company map (#2424) and stands behind the switch `cloud.company_map`
([kill switches](../runbooks/kill-switches.md#cloudcompany_map)). The words on the page are those of [the words of the company map](company-map-words.md); why it is drawn the
way it is says [decision 0055](../adr/0055-own-drawing-of-the-company-map.md).

## What a person sees

| | |
| --- | --- |
| A box | One entry: a sign for its kind, its name, and where it stands. Nearer, a box shows its fields, and a thing shows its objects. |
| A line | A link between two entries, with its word. An arrow says in which direction the word is read: an order *was placed by* a customer. A thin line leads from a number or a word to what it speaks about. |
| A solid border | Somebody approved it. |
| A broken border | Nobody has approved it yet. Of a proposed link the word says how sure the proposal is, from 0 to 1. |
| A dotted border | It was approved, and its source has changed since. |

Only what somebody may see is there. A link to an entry that they may not see is not there either, and is not counted in a folded group.

## What a person can do

- **Move and come closer**: hold the ground and move it, use the wheel, two fingers, **+** and **−**. **Fit** shows everything again.
- **Find an entry**: type a part of its name, of another name for it, of a field, or of its table. Enter goes to the first one.
- **Open an entry**: press it. What it is, who is responsible and what it goes with stands beside the graph. Each line leads to the entry at its other end, so the map can be
  walked without the picture.
- **Show less or more**: by kind, state, source, area and who is responsible. What is left closes up, and stands again where it was when everything is shown.
- **Group** by source, by area or by who is responsible. A folded group says how many entries are in it, and its lines say how many they stand for.
- **As a list** shows the same entries with the same filters.
- **Take along**: as a picture (PNG), as a drawing (SVG), or on paper. Below it stand the organisation, the day, and whether something was left out.

The address of the page keeps the open entry, the filters and the groups. Whoever gets the link sees the same, as far as they may. Back goes back to the entry before.

### With the keyboard

| Key | What it does |
| --- | --- |
| Tab | The picture is one stop. |
| Arrow keys | The next box in that direction. |
| Enter | Opens the entry, or folds and unfolds a group. |
| Esc | Closes the entry. The focus goes back to its box. |
| + and −, 0 | Closer, farther away, everything. |
| Alt and an arrow key | Moves the box, for whoever may write. With Shift it goes farther. |

## Where the boxes stand

Each box gets a place from what it goes with, and keeps it. What somebody moves stays there for everybody, and a new entry goes to a free place beside what it goes with. Each way to
group has places of its own. Whoever may write entries may move boxes. Somebody who only reads, moves the whole picture. While something is left out no box can be moved, because
what is left stands closer together than it does in the whole map. From a phone the places that were worked out are not kept: its picture is high and narrow.

## For developers

| Where | What |
| --- | --- |
| `packages/agent-ontology/src/graph` | From entries to boxes, lines and groups, and what the filters leave. No browser. |
| `packages/agent-picture/src/map` | Where each box stands, what is drawn at which distance, and the canvas and SVG made of it. |
| `packages/agent-picture/src/stage` | Moving and zooming, shared with the whole graph of a knowledge base in the Console. |
| `apps/web/src/company-map/graph` | The page: `address.ts` what the address keeps, `picture.ts` what is shown, `MapPicture.tsx` the canvas with a transparent button over each box, `MapList.tsx` the list, `source.ts` how it is read and how places are kept. |
| `/dev/map` of a development build | The page with made-up entries. `?sample=500` is a company with 500 entries; `none`, `one`, `star`, `circle`, `twins` and `names` are the corner cases. `wait`, `fail` and `may=no` make an answer slow, broken, or for somebody who only reads. |

Tests: the unit tests beside each part, and `apps/web/e2e/company-map-graph.e2e.ts`. The numbers of the test about speed count with one worker:
`bun run test:e2e:web company-map-graph --workers=1 --project=chromium`.
