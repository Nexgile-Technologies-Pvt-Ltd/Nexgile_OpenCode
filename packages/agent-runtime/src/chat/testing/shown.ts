/** What a person sees of a message in the made-up Slack and the made-up Teams of `infra/dev`, and a certificate for a bot. */

/** What a person reads in blocks, one text for each. Buttons are no words. */
export const wordsIn = (blocks: ReadonlyArray<Record<string, any>>): string[] =>
  blocks.flatMap(({ type, text, elements }) => {
    if (type === 'markdown') return [text as string]
    if (type === 'header') return [text.text as string]
    if (type === 'context') return [elements.map((one: { text: string }) => one.text).join('')]
    if (type === 'rich_text') return [elements.flatMap((section: { elements: Array<{ text: string; url?: string }> }) => section.elements.map((one) => (one.url === undefined ? one.text : `${one.text}<${one.url}>`))).join('')]
    return []
  })
export const buttonsIn = (blocks: ReadonlyArray<Record<string, any>> | null): Array<{ action_id: string; text: { text: string }; url?: string; value?: string }> => (blocks ?? []).flatMap(({ type, elements }) => (type === 'actions' ? elements : []))

/** What a person reads in a card of Teams. */
export const wordsOfCard = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(wordsOfCard)
  if (typeof value !== 'object' || value === null) return []
  const { text, inlines, ...rest } = value as { text?: unknown; inlines?: Array<{ text: string }> }
  return [...(typeof text === 'string' ? [text] : []), ...(inlines ? [inlines.map((run) => run.text).join('')] : []), ...['body', 'items', 'columns', 'rows', 'cells'].flatMap((name) => wordsOfCard((rest as Record<string, unknown>)[name]))]
}

/** A certificate for the bot with its key, as PEM. */
export const certificate = async (): Promise<string> => Bun.$`openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=bot -keyout - -out - 2>/dev/null`.text()
