/**
 * What looks like a credential in the Markdown of a document, for its checks (`SPEC_SECRET`) and before a file of it leaves
 * the app (`secret_in_export`): what `findSecretsInContent` finds, and in the sheet of an outside system also a password
 * next to its name (`credentialsInSheet`), as the sheet's card says it. Elsewhere such a line may be an example.
 */
import { findSecretsInContent, type ArtifactSecretFinding } from '@nexgile/shared/artifacts/secret-check'
import { credentialsInSheet } from '@nexgile/shared/artifacts/secret-patterns'
import { designBlocksOfMarkdown } from '@nexgile/spec-model/design-blocks'

export function secretsOfDocument(markdown: string): ArtifactSecretFinding[] {
  const found = findSecretsInContent(markdown)
  const seen = new Set(found.map((f) => f.rule))
  for (const fence of designBlocksOfMarkdown(markdown)) {
    if (fence.kind !== 'integration') continue
    for (const { rule, label, line } of credentialsInSheet(fence.source)) {
      if (seen.has(rule)) continue
      seen.add(rule)
      found.push({ rule, label, place: { in: 'content' }, line: fence.line + line })
    }
  }
  return found
}
