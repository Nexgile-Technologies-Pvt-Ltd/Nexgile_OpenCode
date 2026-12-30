# Diagram source

The source of a Mermaid diagram, before it is drawn: whether a text is one (`looksLikeMermaidSource`), the line that the renderer does not
read (`unreadMermaidStatement`), and the same diagram without what the renderer would show wrongly (`normalizeMermaidSource`). It imports nothing.

The desktop and the web app (`packages/ui`), the design documents of Specs, the Word files of platform-api and the sheets of the agent Runtime
use the same code, so a diagram that is drawn in one of them is drawn in each. `@nexgile/shared/utils/mermaid-source` names it too.
