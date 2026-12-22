/** Who wrote a comment or a suggestion, in words (SPC-05, SGN-3): the same on a page and in a file made from the document. */

type Translate = (key: string, values?: Record<string, unknown>) => string

export interface Written {
  /** `person`, or the program that wrote it for them. */
  source: string
  sourceRef: { automationName?: unknown; testRun?: unknown; clientName?: unknown; tokenName?: unknown }
  /** null once the person's account is gone. */
  authorUserId: string | null
  authorName: string | null
}

const named = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

/** The person, "Deleted user", or the program acting for them (an automation: by name, and the person it runs as). */
export function commentAuthor(comment: Written, t: Translate): string {
  const person = comment.authorUserId === null ? t('specs.comments.deletedUser') : (comment.authorName ?? t('specs.comments.someone'))
  switch (comment.source) {
    case 'agent':
      return t('specs.comments.source.agent', { name: person })
    case 'automation': {
      // SYNC-1.2: the automation by name and the person it runs as, whose access the comment was written with; AUTO-3:
      // a Test run's comment says so
      const name = named(comment.sourceRef.automationName)
      if (comment.sourceRef.testRun === true) return name ? t('specs.comments.source.automationNamedTest', { name, person }) : t('specs.comments.source.automationTest', { person })
      return name ? t('specs.comments.source.automationNamed', { name, person }) : t('specs.comments.source.automation', { person })
    }
    case 'mcp': {
      const client = named(comment.sourceRef.clientName)
      return client ? t('specs.comments.source.mcpNamed', { name: person, client }) : t('specs.comments.source.mcp', { name: person })
    }
    case 'api': {
      const token = named(comment.sourceRef.tokenName)
      return token ? t('specs.comments.source.apiNamed', { name: person, token }) : t('specs.comments.source.api', { name: person })
    }
    default:
      return person
  }
}
