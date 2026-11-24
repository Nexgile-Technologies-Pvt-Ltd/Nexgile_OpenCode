# App artifacts (`app`, Beta)

An `app` artifact is a React app: one TSX module with `export default function App()`, for a page with state, several views or real interaction. When it is saved, the app compiles it into one self-contained page that runs in the same sandbox as an `html` page, offline.

**How it is saved.** `create_artifact` and `update_artifact` compile the module before the version is written. When it does not build (a syntax error, an import outside the list below, no default export), nothing is written and the result lists each error with its line, its column and the lines around it: fix them and save again. `update_artifact` edits (`old` and `new` text) apply to the TSX.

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

The page links a design style and the kit's components (`ui.css`), and its body has the class `ui`, so the style's classes and tokens work as they do on an `html` page. The style is Studio unless a comment at the top of the module names another:

```tsx
// @style midnight
import { useState } from 'react'
```

When the app throws while it draws, the page shows the error in place of the app and reports it, so the error reaches you in the render check.

## Rules

- Import only from `react`, `lucide-react`, `recharts`, `@nexgile/ui` and `@nexgile/artifact` (React's own `react/jsx-runtime`, `react-dom` and `react-dom/client` work too). Anything else, a file path or an address is refused when it is saved, and nothing loads from the network.
- At most 300 KB of TSX, and the built page at most 5 MB.
- One file: no other modules, no CSS files. Style with the design style's classes.
- Choose `app` over `html` only when the page keeps state, has several views or real interaction; a page to read stays `html`.

## Examples

### 1. A counter

The module above: one piece of state and a button.

### 2. Tabs

`useState` holds the open tab; each tab is a section of the same module.

### 3. A chart

A `LineChart` from `recharts` drawn from an array written in the module.
