/** What somebody wants to know of a system before they connect it: how one signs in, what asks a person first, what begins work, and what its terms and its maker ask for. */
import { type AppDescription, rightsOf } from '@nexgile/agent-connectors/schema'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { listOf } from '../together.ts'

type SignIn = keyof AppDescription['sign_in']
const SIGN_IN: Record<SignIn, TextKey> = {
  none: 'connections.facts.signIn.none',
  consent: 'connections.facts.signIn.person', key: 'connections.facts.signIn.key', channel: 'connections.facts.signIn.key', program: 'connections.facts.signIn.program', certificate: 'connections.facts.signIn.program',
  service_account: 'connections.facts.signIn.program',
}
/** Of what a person decides, the order in which it matters. */
const FIRST = ['public', 'many', 'strangers', 'deletes', 'rights', 'costs', 'starts', 'team'] as const

/** The keys of the texts, each once: how one signs in, and why something waits for a person. */
export function factsOf({ sign_in: signIn, actions }: Pick<AppDescription, 'sign_in' | 'actions'>): { signIn: TextKey[]; first: Array<(typeof FIRST)[number]> } {
  const reasons = new Set(Object.values(actions).flatMap(({ asks_first: asks = [] }) => asks.map(({ because }) => because)))
  return { signIn: [...new Set((Object.keys(SIGN_IN) as SignIn[]).filter((way) => signIn[way] !== undefined).map((way) => SIGN_IN[way]))], first: FIRST.filter((one) => reasons.has(one)) }
}

export function Facts({ app }: { app: AppDescription }) {
  const { t, language } = useTexts()
  const { signIn, first } = factsOf(app)
  const starts = Object.values(app.starts ?? {})
  const all = (words: readonly string[]): string => listOf(language, words)
  return (
    <ul aria-label={t('connections.facts', { system: app.name })} className="flex flex-wrap gap-1.5">
      <li>
        <Pill>{t('connections.facts.actions', { count: Object.keys(app.actions).length })}</Pill>
      </li>
      {signIn.map((one) => (
        <li key={one}>
          <Pill>{t(one)}</Pill>
        </li>
      ))}
      {first.length > 0 && (
        <li>
          <Pill tone="info">{t('connections.facts.first', { what: all(first.map((one) => t(`connections.facts.first.${one}`))) })}</Pill>
        </li>
      )}
      {starts.length > 0 && (
        <li>
          <Pill>{starts.length > MOST_STARTS ? t('connections.facts.starts.count', { count: starts.length }) : t('connections.facts.starts', { what: all(starts.map(({ title }) => title[language])) })}</Pill>
        </li>
      )}
    </ul>
  )
}
export const FactsAndLetIn = ({ app }: { app: AppDescription }) => (
  <>
    <Facts app={app} />
    <LetIn app={app} />
  </>
)
/** With more, their names would be longer than everything else. */
const MOST_STARTS = 2

const SENTENCE = 'max-w-prose text-label break-words'

/** What the terms of the system do not allow to keep. */
export function Leaves({ app }: { app: AppDescription }) {
  const { t, language } = useTexts()
  if (!app.leaves_record) return null
  return (
    <p className={SENTENCE}>
      {app.leaves_record.about[language]}{' '}
      <a href={app.leaves_record.docs} target="_blank" rel="noreferrer" className="underline underline-offset-2">
        {t('connections.actions.leaves.terms', { system: app.name })}
      </a>
    </p>
  )
}

/** What a sister system does for a program and this one does not: nobody has to look for it. */
export function NotHere({ app }: { app: AppDescription }) {
  const { t, language } = useTexts()
  if (!app.not_here) return null
  return (
    <section aria-labelledby="not-here">
      <h2 id="not-here" className="mb-2 text-title">
        {t('connections.actions.notHere', { system: app.name })}
      </h2>
      <ul className="list-disc space-y-1 ps-5">
        {Object.entries(app.not_here).map(([id, why]) => (
          <li key={id}>{why[language]}</li>
        ))}
      </ul>
    </section>
  )
}

/** What an action costs over there, which the person reads before they say yes. */
export function Costs({ app }: { app: AppDescription }) {
  const { t } = useTexts()
  return factsOf(app).first.includes('costs') ? <p className={SENTENCE}>{t('connections.facts.costs')}</p> : null
}

/** Rights that the system gives an app only after it has looked at it, and where somebody asks for that. */
export function LetIn({ app }: { app: AppDescription }) {
  const { t, language } = useTexts()
  const pages = [...new Set(Object.values(app.rights).flatMap(({ by_vendor: page }) => page ?? []))]
  if (pages.length === 0) return null
  const all = Object.values(app.actions)
  const needing = all.filter((one) => [one.right, ...Object.values(one.right_with ?? {})].flatMap((right) => rightsOf({ right })).some((name) => app.rights[name]?.by_vendor))
  const titles = listOf(language, needing.map(({ title }) => t('connections.actions.letIn.name', { action: title[language] })))
  return (
    <p className={SENTENCE}>
      {needing.length === all.length ? t('connections.actions.letIn.all', { system: app.name }) : t('connections.actions.letIn.some', { system: app.name, actions: titles })}{' '}
      {pages.map((page) => (
        <a key={page} href={page} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          {t('connections.actions.letIn.where', { system: app.name })}
        </a>
      ))}
    </p>
  )
}
