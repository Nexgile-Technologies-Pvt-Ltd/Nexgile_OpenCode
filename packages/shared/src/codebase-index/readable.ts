/**
 * A file as the index reads and shows it: without what no reader can use, and with the credentials of its settings
 * masked before it is cut into passages. An attribute's name and its value can be on two lines, and so in two passages:
 * masking a passage alone would show the value.
 */
import { redactSecretsInMarkup, redactSecretsInText } from '../utils/redaction.ts'
import { readableResources } from './dotnet-symbols.ts'
import { fileTypeOf } from './file-types.ts'
import { readableLines } from './sql-symbols.ts'
import { fileExtension, isDatabaseCode } from './symbols.ts'

/** Languages whose files hold settings among other things (CIX-2). */
const WITH_SETTINGS: ReadonlySet<string> = new Set([
  'Visual Basic', 'ASP.NET Web Forms', 'Razor', 'XAML', '.NET project', '.NET resources', 'Entity Framework model',
])

/** The lines of the file at `relPath`, one for each of `lines`; null for a line that is not shown. */
export function readableFile(relPath: string, lines: readonly string[]): readonly (string | null)[] {
  if (isDatabaseCode(relPath)) return readableLines(lines)
  const language = fileTypeOf('', fileExtension(relPath))?.language ?? ''
  const settings = language === '.NET settings'
  if (!settings && !WITH_SETTINGS.has(language)) return lines
  const text = lines.join('\n')
  const masked = (settings ? redactSecretsInText(text) : redactSecretsInMarkup(text)).split('\n')
  return language === '.NET resources' ? readableResources(masked) : masked
}
