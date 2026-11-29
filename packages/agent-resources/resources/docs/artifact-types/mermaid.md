# Mermaid artifacts (`mermaid`)

A `mermaid` artifact is a diagram written as Mermaid source: a flow, a sequence, a state machine, a class or entity-relationship model, a bar or line chart. The viewer draws it in the app's theme and has a **Source** toggle; it exports to PNG and SVG.

## Content format

Mermaid source only, no Markdown fence. The first line names the diagram type, one of those the app draws: `flowchart` (or `graph`), `sequenceDiagram`, `stateDiagram-v2`, `classDiagram`, `erDiagram`, `xychart-beta`. Other Mermaid types (`gantt`, `timeline`, `journey`, `pie`, `mindmap`, `quadrantChart`, `gitGraph`) are not drawn and are refused: show a schedule as a `flowchart LR` of phases with their dates in the labels, or as a table in a doc; shares as an `xychart-beta` bar chart.

Do not set colours or a theme in the source (`%%{init}%%`, `style`, `classDef` with fills): the viewer applies the app's tokens so the diagram reads in light and dark.

## Rules

- **Validate first.** Run `mermaid_validate` on the source before you save it. An invalid diagram is refused and nothing is stored; fix the reported line and save again.
- **One concept per diagram**, at most about 15 nodes. Split a larger system into a diagram per path.
- **Label every node** with the reader's words and **every edge** with what flows or happens (`-->|writes|`, `-->|polls every 30 s|`).
- **Left-to-right for small flows**, top-down for longer ones; sequence diagrams for anything with a time order between parties.
- **Draw the mechanism**, not a list of boxes: the path a request takes, the state that changes, the boundary it crosses.
- **Ids are short and stable** (`api`, `db`), labels carry the words: `api[Orders API]`.

## Examples

### 1. A login flow

```mermaid
flowchart LR
  user([Person]) -->|email and password| form[Sign-in form]
  form -->|POST /session| api[Auth API]
  api -->|check hash| db[(Users)]
  api -->|2FA on| otp[One-time code]
  otp -->|code ok| home[Home]
  api -->|2FA off| home
```

### 2. A sequence across services

```mermaid
sequenceDiagram
  participant App
  participant Payments
  participant Bank
  App->>Payments: create intent (amount, currency)
  Payments->>Bank: authorise card
  Bank-->>Payments: approved
  Payments-->>App: intent succeeded
```

### 3. An order's states

```mermaid
stateDiagram-v2
  [*] --> Placed
  Placed --> Paid: payment captured
  Paid --> Shipped: label printed
  Shipped --> Delivered: carrier scan
  Placed --> Cancelled: customer cancels
  Delivered --> [*]
```
