/**
 * A made-up model for the facts of a knowledge base (KBS-9). It takes the kinds and links out of its instructions, as a real one does. It reads the sentences that say a link in
 * exactly its words, "Part P-20 is built into unit U-7.", and writes the shortest path from the first thing of a question to the first other kind that the question names.
 */
interface Link {
  id: string
  from: string
  to: string
  title: string
}

const linksIn = (text: string): Link[] => [...text.matchAll(/^- (\S+): from "(.+?)" to "(.+?)"\. \2 "(.+?)" \3\./gmu)].map(([, id, from, to, title]) => ({ id: id!, from: from!, to: to!, title: title! }))
/** For a path each link is written in both directions: X is where the path is, and Y where the link leads. */
interface Way {
  link: string
  near: string
  far: string
  says: string
}
const waysIn = (text: string): Way[] => [...text.matchAll(/^- link "(.+?)": "(.+?)".*? X is of the kind "(.+?)", Y of the kind "(.+?)"\./gmu)].map(([, link, says, near, far]) => ({ link: link!, near: near!, far: far!, says: says! }))
const kindsIn = (text: string): Map<string, string> => new Map([...(/Kinds of things:\n([\s\S]*?)\n\n/u.exec(text)?.[1] ?? '').matchAll(/^- (\S+): ([^\n.]+)/gmu)].map(([, id, title]) => [id!, title!]))

/** Null: it was asked for something else. */
export function factsModel(system: string, asked: string): string | null {
  if (system.includes('Write down what it says')) return factsIn(system, asked)
  if (system.includes('You write the path')) return pathFor(asked)
  return null
}

function factsIn(system: string, text: string): string {
  const [links, kinds] = [linksIn(system), kindsIn(system)]
  /** `unit U-7` is called `U-7`. */
  const nameOf = (said: string, kind: string): string => {
    const title = kinds.get(kind) ?? kind
    return said.toLowerCase().startsWith(`${title.toLowerCase()} `) ? said.slice(title.length + 1) : said
  }
  const facts = text.split(/\n|(?<=\.)\s+/u).flatMap((sentence) => {
    const words = sentence.trim()
    const link = links.find(({ title }) => words.includes(` ${title} `) && words.endsWith('.'))
    if (!link) return []
    const at = words.indexOf(` ${link.title} `)
    return [JSON.stringify({ from: nameOf(words.slice(0, at), link.from), link: link.id, to: nameOf(words.slice(at + link.title.length + 2, -1), link.to), words, sure: words.includes('(') ? 65 : 96 })]
  })
  return facts.length === 0 ? 'NONE' : facts.join('\n')
}

function pathFor(asked: string): string {
  const kinds = kindsIn(asked)
  const start = /^1\. (\S+) "/mu.exec(asked)?.[1]
  const question = asked.slice(asked.lastIndexOf('The question:')).toLowerCase()
  const goal = [...kinds].filter(([id, title]) => id !== start && question.includes(title.toLowerCase())).toSorted(([, a], [, b]) => question.indexOf(a.toLowerCase()) - question.indexOf(b.toLowerCase()))[0]?.[0]
  if (start === undefined || goal === undefined) return JSON.stringify({ cannot: true })
  const paths = new Map<string, Array<{ link: string; says: string }>>([[start, []]])
  for (const [kind, path] of paths) {
    for (const { link, near, far, says } of waysIn(asked)) if (near === kind && !paths.has(far)) paths.set(far, [...path, { link, says }])
  }
  const path = paths.get(goal)
  return JSON.stringify(path ? { start: 1, path, answer: goal } : { cannot: true })
}
