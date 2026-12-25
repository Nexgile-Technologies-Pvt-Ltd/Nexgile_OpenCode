/** #1116: `A-->B` was one box named "A--", and what the renderer did not know was left out without a word. */
import { describe, expect, test } from 'bun:test'
import { renderMermaidSVG } from 'beautiful-mermaid'
import { normalizeMermaidSource } from '../mermaid-source'

const plain = (...lines: string[]) => normalizeMermaidSource(['graph TD', ...lines].join('\n')).split('\n').slice(1)
/** The words the drawing shows. */
const drawn = (code: string) =>
  renderMermaidSVG(normalizeMermaidSource(code)).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n').split('\n').map(text => text.trim()).filter(Boolean)

describe('a flowchart written as Mermaid allows it', () => {
  test('links without spaces, of every kind and length', () => {
    expect(plain('A-->B')).toEqual(['A --> B'])
    expect(plain('A---B', 'A-.->B', 'A-.-B', 'A==>B', 'A===B')).toEqual(['A --- B', 'A -.-> B', 'A -.- B', 'A ==> B', 'A === B'])
    expect(plain('A---->B', 'A-..->B', 'A====>B', 'A<-->B')).toEqual(['A --> B', 'A -.-> B', 'A ==> B', 'A <--> B'])
    expect(plain('A --x B', 'A --o B', 'A x--x B')).toEqual(['A --> B', 'A --> B', 'A <--> B'])
    expect(plain('sub-a-->sub-b-->c')).toEqual(['sub-a --> sub-b --> c'])
    expect(plain('A:::big-->B & C-->D')).toEqual(['A:::big --> B & C --> D'])
  })

  test('the text of a link stays with it', () => {
    expect(plain('A-->|yes|B', 'A --> |yes| B', 'A--yes-->B', 'A -- yes, two -->B')).toEqual(['A -->|yes| B', 'A -->|yes| B', 'A -->|yes| B', 'A -->|yes, two| B'])
    expect(plain('A-. v1.2 .->B', 'A== sure ==>B', 'A -- "a --> b" --> B')).toEqual(['A -.->|v1.2| B', 'A ==>|sure| B', 'A -->|"a --> b"| B'])
  })

  test('a label is drawn wherever it is given', () => {
    expect(plain('A --> B', 'B[Billing]', 'A{Paid?}')).toEqual(['A{Paid?} --> B[Billing]', 'B[Billing]', 'A{Paid?}'])
    expect(drawn('graph TD\nA --> B\nB[Billing]')).toEqual(['A', 'Billing'])
  })

  test('names in any script and paths of files', () => {
    expect(plain('起点 --> 終点[End]', '終点-->起点', 'style 起点 fill:#f9f')).toEqual(['node1[起点] --> node2[End]', 'node2 --> node1', 'style node1 fill:#f9f'])
    expect(drawn('graph LR; src/main.py-->db; é1-->قاعدة')).toEqual(['src/main.py', 'db', 'é1', 'قاعدة'])
    expect(plain('node1 --> 夜')).toEqual(['node1 --> node2[夜]'])
    expect(plain('subgraph 一层', 'A-->B', 'end', '一层-->C')).toEqual(['subgraph node1 [一层]', 'A --> B', 'end', 'node1[一层] --> C'])
    expect(drawn('graph TD\nsubgraph 一层\nA-->B\nend\n一层-->C')).toEqual(['一层', 'C', 'A', 'B'])
  })

  test('links inside a label, and what is no link, stay as written', () => {
    const lines = ['A["a --> b"] --> B(c -- d)', '%% A-->B', 'classDef big fill:#f9f,stroke-width:2px', 'class A,B big', 'linkStyle 0 stroke:#333', 'click A "https://example.com/a--b"', 'subgraph one [My-->group]', 'direction LR', 'end']
    expect(plain(...lines)).toEqual(lines)
    expect(plain('A --> B @ C')).toEqual(['A --> B @ C'])
  })

  test('an invisible link draws both nodes and no line; without a direction it goes from the top down', () => {
    expect(plain('A ~~~ B --> C')).toEqual(['A', 'B --> C'])
    expect(drawn('flowchart\nA-->B')).toEqual(['A', 'B'])
  })

  test('a long line without an end is read at once', () => {
    const at = performance.now()
    for (const text of ['A -- ' + ' '.repeat(100_000), 'A -. ' + '.'.repeat(100_000), 'A -. ' + '.'.repeat(100_000) + 'x .->B', 'A == ' + '= '.repeat(50_000), 'style ' + 'a,'.repeat(50_000)]) plain(text)
    expect(performance.now() - at).toBeLessThan(2_000)
  })
})

describe('class and table diagrams without spaces', () => {
  test('both sides of a relation are drawn', () => {
    expect(drawn('classDiagram\nAnimal<|--Duck\nAnimal "1"-->"*" Egg : lays\nAnimal..>Nest')).toEqual(expect.arrayContaining(['Animal', 'Duck', 'Egg', 'Nest', 'lays']))
    expect(drawn('erDiagram\nCUSTOMER||--o{ORDER : places')).toEqual(expect.arrayContaining(['CUSTOMER', 'ORDER', 'places']))
  })

  test('what has its spaces, and a member with dashes, stays as written', () => {
    for (const code of ['classDiagram\n  Animal <|-- Duck : is\n  Animal : +String a--b\n  class Duck {\n    +quack() void\n  }', 'erDiagram\n  LINE-ITEM ||--o{ ORDER : has\n  LINE-ITEM {\n    string id PK\n  }']) {
      expect(normalizeMermaidSource(code)).toBe(code)
    }
  })
})
