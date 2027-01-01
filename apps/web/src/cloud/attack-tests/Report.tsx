/**
 * The report of a run (SCN-6) for people who decide. The platform writes it with four signs only: `# `, `## `, `- ` and `**…**`. What a model wrote in it is text
 * and nothing else here: no link, no picture, no HTML.
 */
import type { ReactNode } from 'react'

type Block = { kind: 'heading' | 'text'; text: string } | { kind: 'list'; items: string[] }

export function blocksOf(report: string): Block[] {
  const blocks: Block[] = []
  for (const line of report.split('\n')) {
    const text = line.trim()
    const last = blocks.at(-1)
    // the address is the title of the card already
    if (text === '' || text.startsWith('# ')) continue
    if (text.startsWith('## ')) blocks.push({ kind: 'heading', text: text.slice(3) })
    else if (!text.startsWith('- ')) blocks.push({ kind: 'text', text })
    else if (last?.kind === 'list') last.items.push(text.slice(2))
    else blocks.push({ kind: 'list', items: [text.slice(2)] })
  }
  return blocks
}

const withBold = (text: string): ReactNode[] => text.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 === 1 ? <strong key={i} className="font-semibold">{part}</strong> : part))

export function Report({ text }: { text: string }) {
  return (
    <div dir="auto" className="flex min-w-0 flex-col gap-2 pt-2 pb-1 text-label wrap-anywhere">
      {blocksOf(text).map((block, i) =>
        block.kind === 'list' ? <ul key={i} role="list" className="flex list-disc flex-col gap-1 ps-5">{block.items.map((item, at) => <li key={at}>{withBold(item)}</li>)}</ul>
        : block.kind === 'heading' ? <h3 key={i} className="pt-1 font-semibold">{withBold(block.text)}</h3>
        : <p key={i}>{withBold(block.text)}</p>)}
    </div>
  )
}
