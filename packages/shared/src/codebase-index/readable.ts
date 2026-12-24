/**
 * A file as the index reads and shows it: without what no reader can use, and with the credentials of its settings
 * masked before it is cut into passages. An attribute's name and its value can be on two lines, and so in two passages:
 * masking a passage alone would show the value.
 */
import { redactSecretsInMarkup, redactSecretsInText } from '../utils/redaction.ts'
import { readableResources } from './dotnet-symbols.ts'
import { fileTypeOf } from './file-types.ts'
import { metadataPlatform, readableMetadata } from './metadata-symbols.ts'
import { withoutSasPasswords } from './readers/index.ts'
import { readableLines } from './sql-symbols.ts'
import { fileExtension, isDatabaseCode, templateLanguage } from './symbols.ts'

/**
 * Languages whose files hold settings among other things (CIX-2); so do pages and templates (CIX-3), and the loads and
 * reports that are damaged and so searched as plain text (CIX-10).
 */
const WITH_SETTINGS: ReadonlySet<string> = new Set([
  'Visual Basic', 'ASP.NET Web Forms', 'Razor', 'XAML', '.NET project', '.NET resources', 'Entity Framework model', 'SSIS', 'SSRS',
])

/** Whether a template makes a file of settings: `app.properties.j2`, `database.yml.erb`. */
function makesSettings(relPath: string): boolean {
  const name = relPath.slice(relPath.lastIndexOf('/') + 1, relPath.lastIndexOf('.'))
  return fileTypeOf(name.toLowerCase(), fileExtension(name))?.group === 'data'
}

/** The lines of the file at `relPath`, one for each of `lines`; null for a line that is not shown. */
export function readableFile(relPath: string, lines: readonly string[]): readonly (string | null)[] {
  if (isDatabaseCode(relPath)) return readableLines(lines)
  const language = fileTypeOf('', fileExtension(relPath))?.language ?? ''
  if (language === 'SAS') return withoutSasPasswords(redactSecretsInText(lines.join('\n'))).split('\n')
  if (metadataPlatform(relPath, lines)) return readableMetadata(redactSecretsInText(lines.join('\n')).split('\n'))
  const template = templateLanguage(relPath) !== undefined || language === 'Text template'
  // a unit of systemd can set a password for what it starts
  const settings = language === '.NET settings' || language === 'systemd unit' || (template && makesSettings(relPath))
  if (!settings && !template && !WITH_SETTINGS.has(language)) return lines
  const text = lines.join('\n')
  const masked = (settings ? redactSecretsInText(text) : redactSecretsInMarkup(text)).split('\n')
  return language === '.NET resources' ? readableResources(masked) : masked
}
