# App artifacts (`app`, Beta)

An `app` artifact is a React app: one TSX module with `export default function App()`, for a page with state, several views or real interaction. When it is saved, the app compiles it into one self-contained page that runs in the same sandbox as an `html` page, offline.

**Not available yet.** The compiler is still being built, so `create_artifact` with type `app` and content is refused. Make an `html` page instead (`~/.nexgile/docs/artifact-types/html.md`). This guide grows into the full app guide when the type is ready.

## Content format

One TSX module. Its default export is the app:

```tsx
import { useState } from 'react'

export default function App() {
  const [count, setCount] = useState(0)
  return <button onClick={() => setCount(count + 1)}>Clicked {count} times</button>
}
```

The module is the version's content. The page built from it is kept beside the version, and the viewer, the render check, thumbnails and exports use that page.

## Rules

- Import only from `react`, `lucide-react`, `recharts`, `@nexgile/ui` and `@nexgile/artifact`. Anything else is refused when it is saved, and nothing loads from the network.
- One file: no other modules, no CSS files. Style with the design style's classes.
- Choose `app` over `html` only when the page keeps state, has several views or real interaction; a page to read stays `html`.

## Examples

### 1. A counter

The module above: one piece of state and a button.

### 2. Tabs

`useState` holds the open tab; each tab is a section of the same module.

### 3. A chart

A `LineChart` from `recharts` drawn from an array written in the module.
