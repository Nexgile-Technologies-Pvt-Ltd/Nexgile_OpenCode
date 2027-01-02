/** Where a connection to a model leads, in the words of the reader. */
import { makerAt, nameOfMaker } from '@nexgile/agent-spec/model-makers'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { Connection } from './draft.ts'

const KINDS: Readonly<Record<string, TextKey>> = {
  anthropic: 'models.kind.anthropic', 'azure-openai': 'models.kind.azure', 'amazon-bedrock': 'models.kind.bedrock', 'google-vertex': 'models.kind.vertex', 'google-gemini': 'models.kind.gemini', 'openai-compatible': 'models.kind.compatible',
}
/** `Azure, example.openai.azure.com`. */
export function whereOf({ t }: Pick<Texts, 't'>, connection: Pick<Connection, 'kind' | 'at'> | undefined): string {
  if (!connection) return ''
  // the host says whose it is, and the maker is what a person knows
  const its = connection.kind === 'openai-compatible' ? makerAt(`https://${connection.at}`) : null
  if (its) return `${nameOfMaker(its.maker)}, ${visible(connection.at)}`
  const kind = KINDS[connection.kind]
  return kind ? t(kind, { at: visible(connection.at) }) : visible(connection.at)
}
