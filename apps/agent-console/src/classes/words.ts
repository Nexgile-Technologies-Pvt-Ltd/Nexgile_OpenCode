/** What a class of information, such as PROTECTED, asks for, and why a case or a file has it (docs/agents/classes-of-information.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type RunClassAnswer = Answer<'runs.class'>
export type ClassChange = RunClassAnswer['changes'][number]
export type NamedClass = RunClassAnswer['choices'][number]
type Needs = Pick<NonNullable<RunClassAnswer['needs']>, 'connections' | 'labels' | 'systems' | 'roles'>

/** The services of the Runtime itself that a rule can name beside the connections of the area. */
const SERVICES = new Map<string, TextKey>([['mail', 'classes.system.mail'], ['telemetry', 'classes.system.telemetry'], ['webhooks', 'classes.system.webhooks'], ['studio', 'classes.system.studio']])

/** What holds for a text, a file or a case of this class, a sentence for each. */
export function needsInWords({ t, language }: Texts, { connections, labels, systems, roles }: Needs): string[] {
  const list = (names: readonly string[]): string => new Intl.ListFormat(language, { type: 'conjunction' }).format(names.map(visible))
  const systemsOf = systems?.map((one) => (SERVICES.has(one) ? t(SERVICES.get(one)!) : one))
  return [
    ...(connections === null ? [] : [t(connections.length > 0 ? 'classes.needs.connections' : 'classes.needs.noModel', { names: list(connections) })]),
    ...(labels.length === 0 ? [] : [t('classes.needs.labels', { names: list(labels), count: labels.length })]),
    ...(systemsOf == null ? [] : [t(systemsOf.length > 0 ? 'classes.needs.systems' : 'classes.needs.noSystem', { names: list(systemsOf) })]),
    ...(roles === null ? [] : [t(roles.length > 0 ? 'classes.needs.roles' : 'classes.needs.nobody', { names: list(roles), count: roles.length })]),
  ]
}

/** `A text in it is marked so.` */
export const whyInWords = ({ t }: Texts, { because, name }: Pick<RunClassAnswer['why'][number], 'because' | 'name'>): string =>
  because === 'person' ? t('classes.why.person', { who: name === null ? t('shell.somebody') : visible(name) }) : because === 'file' && name !== null ? t('classes.why.fileNamed', { name: visible(name) }) : t(`classes.why.${because}`)

/** `Mia Member asks that the case be OFFICIAL and no longer PROTECTED.` */
export function askInWords({ t }: Texts, { asked, file, from, to }: ClassChange): string {
  const who = asked.by.name === null ? t('shell.somebody') : visible(asked.by.name)
  const [before, now] = [from.name, to?.name ?? '']
  if (file === null) return t(to ? 'classes.asked' : 'classes.askedNone', { who, before, class: now })
  return t(to ? 'classes.askedFile' : 'classes.askedFileNone', { who, before, class: now, name: file.name === null ? t('classes.someFile') : visible(file.name) })
}
