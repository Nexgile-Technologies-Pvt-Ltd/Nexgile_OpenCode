# Whiteboard artifacts (`whiteboard`, Beta)

A `whiteboard` artifact is a board to think on: stickies, shapes, connectors and frames, laid out automatically or by position. Use it for a brainstorm, an affinity map, a retro, a user journey or a rough system sketch the person will keep moving things on. A diagram that explains a mechanism to a reader is a `mermaid` or `svg` artifact instead.

## Content format

Whiteboard JSON. Write it either as `items` (below) or as `nodes` and `edges` (the form the app keeps). Each item has an `id` (letters, digits, `_`, `-`), a `type` (`sticky`, `shape`, `text`, `frame`, `connector`) and its content:

```json
{
  "title": "Checkout retro",
  "layout": "columns",
  "items": [
    { "id": "f1", "type": "frame", "label": "Went well" },
    { "id": "s1", "type": "sticky", "frame": "f1", "text": "Feature flags let us roll back in 2 minutes", "tone": "good" },
    { "id": "c1", "type": "connector", "from": "s1", "to": "s4", "label": "led to" }
  ]
}
```

- `tone` picks the sticky's colour: `good` (green), `problem` (pink), `idea` (yellow), `risk` (orange), `question` (blue), `action` (purple), `neutral` (grey). `color` names one directly: `yellow`, `orange`, `pink`, `purple`, `blue`, `teal`, `green`, `gray`.
- A shape may have `shape`: `rect`, `roundRect`, `ellipse` or `diamond`.
- **Leave positions out.** When a node has no `x` and `y`, the app lays the whole board out so nothing overlaps: connected nodes left to right (`layout` `flow`, `columns`, `grid`), or top down (`tree`); frames are sized around their stickies. Give `x`, `y`, `w`, `h` only when the position carries meaning. A sticky or a shape without `h` is as high as its words.

The app stores the board as `nodes` (each with `id`, `kind`, `x`, `y`, `w`, `h`, `text`, and `color`, `shape`, `frame` when set) and `edges` (`id`, `from`, `to`, `label`). `read_artifact` shows every node and edge with its id and place.

## Changing a board

The person moves and adds things on the board, so never rewrite it whole: `update_artifact` with edits that name nodes and edges by id. What you do not name stays as the person left it.

| `old` | `new` | Does |
|---|---|---|
| `nodes.s3.text` | `Ship on Friday` | sets one field (text as written) |
| `nodes.s3.color` | `green` | sets a field's value |
| `nodes.s7` | `{ "kind": "sticky", "text": "…", "frame": "f1" }` | adds a node (a new id), or replaces the given fields of an existing one |
| `nodes.s3` | (empty) | removes it and its connectors |
| `edges.e2` | `{ "from": "s1", "to": "s3", "label": "blocks" }` | adds or changes a connector; empty removes it |
| `layout` | `LR` or `TB` | lays the whole board out again (only when asked: it moves the person's things) |

A node added without `x` and `y` goes inside its frame (the frame grows) or in a column to the right of the board. A connector must join two nodes that exist.

## Rules

- **One thought per sticky**, at most about 12 words.
- **Frames group by meaning** and are named by it ("Went well", "Pain points", "Ideas").
- **Connectors only for real relations**, each labelled with the relation ("causes", "blocks", "led to").
- **Colours (`tone`) encode one thing** across the board, said in the board's first text item (for example good / problem / idea).
- **No more than about 40 items**; split a larger board by topic.

## Examples

### 1. A sprint retro

Three frames (Went well, Didn't go well, Try next) with 4 to 6 stickies each, two connectors from problems to the experiments that answer them, `layout: "columns"`.

### 2. A user journey

Frames for each stage (Discover, Sign up, First project, Invite team), stickies for what the person does, thinks and feels in each, problem stickies in the problem tone under the stage where they happen, `layout: "flow"`.

### 3. An affinity map of interview notes

Stickies of quotes from 8 interviews grouped into 5 named frames by theme, with a text item at the top stating the 3 strongest themes, `layout: "grid"`.
