/** How the Console calls what an agent remembers. */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

/** Whom or what a memory is about, such as "customer_id C-1". */
export function aboutText({ t }: Pick<Texts, 't'>, about: Answer<'memory.list'>['memories'][number]['about']): string {
  if (about === null) return t('memory.about.all')
  const { field, is, value } = about
  return is === 'plain' ? t('memory.about.plain', { field, value: visible(value ?? '') }) : t(`memory.about.${is}`, { field })
}
