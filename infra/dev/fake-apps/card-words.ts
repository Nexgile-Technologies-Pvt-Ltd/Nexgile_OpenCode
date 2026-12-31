/** What a person reads and can press on an Adaptive Card of the made-up Teams: for tests, which look at a card as somebody does. */
type Json = Record<string, any>
export interface TeamsMessage {
  id: string
  /** `bot`, or the key of a person. */
  from: string
  text: string
  attachments?: Array<{ contentType: string; content: Json }>
  /** The message with which its thread begins. */
  root: string
  /** Only this person sees it. */
  only?: string
  edited: boolean
  deleted: boolean
}
export interface CardButton { label: string; choice?: string; link?: string }

const ADAPTIVE = 'application/vnd.microsoft.card.adaptive'
/** A line for each block. */
export function linesOf(element: Json): string[] {
  switch (element.type) {
    case 'TextBlock': return [String(element.text)]
    case 'RichTextBlock': return [element.inlines.map((run: Json) => run.text).join('')]
    case 'Table': return element.rows.map((row: Json) => row.cells.flatMap((cell: Json) => cell.items.flatMap(linesOf)).join(' | '))
    case 'ColumnSet': return [element.columns.map((column: Json) => column.items.flatMap(linesOf).join('\n')).join(' ')]
    default: return (element.items ?? element.body ?? []).flatMap(linesOf)
  }
}
function actionsOf(card: Json): Json[] {
  const within = (elements: Json[]): Json[] => elements.flatMap((one) => (one.type === 'ActionSet' ? one.actions : within(one.items ?? [])))
  return [...within(card.body), ...(card.actions ?? [])]
}
export const cardsOf = (message: TeamsMessage): Json[] => (message.attachments ?? []).filter(({ contentType }) => contentType === ADAPTIVE).map(({ content }) => content)

/** All that stands in a message. The spaces that hold a code in its place are spaces to whoever reads it. */
export function shownIn(message: TeamsMessage): { text: string; buttons: CardButton[] } {
  const cards = cardsOf(message)
  return {
    text: (cards.length > 0 ? cards.flatMap((card) => card.body.flatMap(linesOf)).join('\n') : message.text).replaceAll('\u00a0', ' '),
    buttons: cards.flatMap(actionsOf).map(({ title, url, data }) => ({ label: title, ...(url === undefined ? { choice: data.choice } : { link: url }) })),
  }
}
