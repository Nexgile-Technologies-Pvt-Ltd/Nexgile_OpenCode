# Whiteboard artifacts (`whiteboard`, Beta)

A `whiteboard` artifact is a board to think on: stickies, shapes, connectors and frames, laid out automatically or by position. Use it for a brainstorm, an affinity map, a retro, a user journey or a rough system sketch the person will keep moving things on. A diagram that explains a mechanism to a reader is a `mermaid` or `svg` artifact instead.

## Content format

Whiteboard JSON: a `title` and `items`. Each item has an `id`, a `type` (`sticky`, `shape`, `text`, `frame`, `connector`) and its content:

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

With `layout` (`columns`, `grid`, `tree`, `flow`) the app places items; give `x`, `y`, `w`, `h` only when the position carries meaning.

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
