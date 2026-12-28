/** ```mermaid blocks that try to run or to load something when they are drawn. `https://evil.test` must never be asked for anything. */
export const ATTACKS: readonly string[] = [
  'flowchart TD\n  A["<script>window.ran = 1</script>"] --> B',
  'flowchart TD\n  A["<img src=x onerror=window.ran=1 onclick=alert(1)>"] --> B',
  'flowchart TD\n  A --> B\n  click A "javascript:window.ran=1"',
  'flowchart TD\n  A --> B\n  click A call run() "press me"\n  click B href "https://evil.test/press"',
  'flowchart TD\n  A["<foreignObject><div onmouseover=window.ran=1>x</div></foreignObject>"] --> B',
  'flowchart TD\n  A["</text></g></svg><img src=x onerror=window.ran=1>"] --> B',
  'flowchart TD\n  A[Shop] --> B\n  classDef hot fill:url(https://evil.test/fill.svg#a),stroke:red\n  class A hot',
  'flowchart TD\n  A --> B\n  linkStyle 0 stroke:u\\72l(https://evil.test/line.svg#a)',
  'flowchart TD\n  A --> B\n  style A fill:#fff" onload="window.ran=1',
  '%%{init: {"securityLevel": "loose", "themeCSS": "* { background: url(https://evil.test/css.png) }"}}%%\nflowchart TD\n  A["<a href=javascript:window.ran=1>x</a>"] --> B',
  'sequenceDiagram\n  participant A as <svg onload=window.ran=1>\n  A->>B: <iframe src="javascript:window.ran=1"></iframe>',
  'classDiagram\n  class Shop["<use href=https://evil.test/use.svg#a />"]\n  Shop <|-- Basket : <style>@import url(https://evil.test/a.css)</style>',
]
