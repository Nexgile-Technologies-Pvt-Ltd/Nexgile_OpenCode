/** What the check of a package found, as an answer has it: a place in a file, and sentences that are never longer than the schema allows. */
import type { Finding } from '@nexgile/agent-spec/check'
import type { StudioFinding } from '@nexgile/platform-client'
import { STUDIO_ASSISTANT_LIMITS as L } from '@nexgile/platform-client/schemas/studio-assistant'

const cut = (text: string): string => (text.length > L.findingChars ? `${text.slice(0, L.findingChars - 1)}…` : text)

export const findingJson = ({ code, severity, file, line, path, message, fix }: Finding): StudioFinding => ({
  code, severity, file, ...(line !== undefined && { line }), path: path.slice(0, 100), message: cut(message), fix: cut(fix),
})
