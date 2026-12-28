/** The chat programs as people call them. Whoever adds one to the Runtime writes its name here too; without it, the word of the settings stands there. */
import { keyNamed, type Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export function channelName({ t }: Pick<Texts, 't'>, kind: string): string {
  const key = keyNamed(`runs.channel.${kind}`)
  return key ? t(key) : visible(kind)
}
