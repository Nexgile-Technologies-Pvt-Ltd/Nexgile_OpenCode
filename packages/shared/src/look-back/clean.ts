/** What goes to a model for the words of a look back, and what comes back, holds no key, no personal data and no folder with a person's name (WIS-6). Node only. */
import { homedir } from 'node:os'
import { withoutKeys } from '../chat-moves/record.ts'
import { maskPersonalData } from '../personal-data/index.ts'
import { scrubPaths } from '../skills/proposals/draft.ts'
import { redactSecretsInText } from '../utils/redaction.ts'

const SOMEBODYS = /(?:\/home|\/Users)\/[^\s/"'`]+|[A-Za-z]:[\\/]Users[\\/][^\s\\/"'`]+/g

export const cleanForWords = (text: string, workspace?: string): string =>
  maskPersonalData(redactSecretsInText(withoutKeys(scrubPaths(text, { workspace, home: homedir() })))).text.replace(SOMEBODYS, '~')
