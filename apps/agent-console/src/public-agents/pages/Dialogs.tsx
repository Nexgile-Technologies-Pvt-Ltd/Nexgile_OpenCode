/** What an administrator does with agents for people without an account: opens one, says anew where it stands and what it may, closes it at once. */
import { type ReactNode, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Check } from '../../ui/Check.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { draftOf, firstOf, hasTerms, newDraft, type NumberField, type Problems, problemsOf, type TermField, type TermsDraft, termsIn } from '../terms.ts'
import { type Choice, nameOf, type OfAgents, type OpenedAgent, pageOf } from '../words.ts'

const REASONS = ['there_already', 'changed', 'no_such_agent', 'terms_wrong'] as const
function Refused({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'box.unsure')}</Notice>
  const known = REASONS.find((one) => one === error.reason)
  return known ? <Notice kind="bad">{t(`public.refused_to.${known}` satisfies TextKey)}</Notice> : <ErrorWords error={error} />
}
const refused = (failure: Failure): ReactNode => <Refused failure={failure} />

/** The fields with what is not right in them. The keyboard goes to the first of these. */
function useTerms(first: () => TermsDraft) {
  const [draft, setDraft] = useState(first)
  const [problems, setProblems] = useState<Problems>({})
  const box = useRef<HTMLDivElement>(null)
  const show = (found: Problems): void => {
    setProblems(found)
    const field = firstOf(found)
    if (field) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, textarea)`)?.focus())
  }
  return {
    draft, problems, box, show,
    begin: (): void => {
      setDraft(first())
      setProblems({})
    },
    change: (field: TermField, more: Partial<TermsDraft>): void => {
      setDraft((all) => ({ ...all, ...more }))
      setProblems(({ [field]: _, ...others }) => others)
    },
    isReady: (): boolean => {
      const read = termsIn(draft)
      show('problems' in read ? read.problems : {})
      return 'terms' in read
    },
    terms: () => {
      const read = termsIn(draft)
      if ('problems' in read) throw new ApiError(400, 'bad_request', 'Nothing was changed.', [], null, 'terms_wrong')
      return read.terms
    },
    /** What only the Runtime knows, such as that a name is taken. */
    heard: (error: unknown): never => {
      if (error instanceof ApiError) show(problemsOf(error))
      throw error
    },
  }
}
type Terms = ReturnType<typeof useTerms>

const NUMBERS: ReadonlyArray<{ field: NumberField; isAmount?: true }> = [{ field: 'perVisitor' }, { field: 'perNetwork' }, { field: 'forAll' }, { field: 'dayUsd', isAmount: true }, { field: 'keepDays' }]

function TermsFields({ area, known, form: { draft, problems, box, change } }: OfAgents & { form: Terms }) {
  const { address, hasA2a } = known.data!
  const { t } = useTexts()
  const wrong = (field: TermField): ReactNode => (problems[field] ? t(problems[field].text, Object.fromEntries(Object.entries(problems[field].values ?? {}).map(([name, value]) => [name, typeof value === 'string' ? visible(value) : value]))) : null)
  return (
    <div ref={box} className="space-y-4">
      <Choices field="doors" label={t('public.where')} error={wrong('doors')}>
        <Check label={t('public.where.window')} isOn={draft.byWindow} set={(byWindow) => change('doors', { byWindow })} />
        <Check label={t('public.where.page')} isOn={draft.byLink} set={(byLink) => change('doors', { byLink })} />
        {(hasA2a || draft.byA2a) && <Check label={t('public.where.a2a')} isOn={draft.byA2a} set={(byA2a) => change('doors', { byA2a })} />}
      </Choices>
      {draft.byWindow && (
        <Field field="sites" label={t('public.sites')} hint={t('public.sites.how')} error={wrong('sites')}>
          {(shared) => <textarea {...shared} rows={2} inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={15_000} value={draft.sites} onChange={({ target }) => change('sites', { sites: target.value })} />}
        </Field>
      )}
      <Field field="name" label={t('public.name')} hint={pageOf(address, area, draft.name.trim() || '…')} error={wrong('name')}>
        {(shared) => <input {...shared} autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={64} value={draft.name} onChange={({ target }) => change('name', { name: target.value })} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {NUMBERS.map(({ field, isAmount }) => (
          <Field key={field} field={field} label={t(`public.term.${field}`)} hint={t(`public.term.${field}.how`)} error={wrong(field)}>
            {(shared) => <input {...shared} className={`${FIELD} max-w-40`} inputMode={isAmount ? 'decimal' : 'numeric'} autoComplete="off" maxLength={14} value={draft[field]} onChange={({ target }) => change(field, { [field]: target.value })} />}
          </Field>
        ))}
      </div>
    </div>
  )
}

export function OpenAgent({ area, known, onOpened }: OfAgents & { onOpened(id: string): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { agents, choices, usual } = known.data!
  const [chosen, setChosen] = useState(0)
  const taken = agents.map(({ name }) => name)
  const form = useTerms(() => newDraft(usual, choices[0], taken))
  const choice: Choice | undefined = choices[chosen] ?? choices[0]
  const opened = useRef<string | null>(null)
  // somebody else was faster, or it is open now and the button is about to go
  if (!choice) return null
  const isIt = (one: OpenedAgent): boolean => one.package === choice.package && one.agent === choice.agent
  return (
    <ReasonDialog
      isForm
      label={t('public.open')}
      look="main"
      title={t('public.open.title')}
      confirm={t('public.open.now')}
      reasonLabel={t('box.reason')}
      onOpen={() => {
        opened.current = null
        setChosen(0)
        form.begin()
      }}
      isReady={form.isReady}
      send={async (reason) => {
        const terms = form.terms()
        opened.current = (await client('public_agents.open', { params: { area }, body: { package: choice.package, agent: choice.agent, ...terms, reason } }).catch(form.heard)).id
      }}
      hasArrived={() => {
        const there = known.data?.agents.find(isIt)
        if (there) opened.current = there.id
        return there !== undefined
      }}
      failed={refused}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => t('public.open.done', { name: visible(choice.name) })}
      goesAway
      onDone={() => {
        void known.refresh()
        if (opened.current !== null) onOpened(opened.current)
      }}
    >
      <p className="text-label">{t('public.open.what')}</p>
      {choices.length > 1 ? (
        <Field field="agent" label={t('public.agent')} error={null}>
          {(shared) => (
            <select
              {...shared}
              value={chosen}
              onChange={({ target }) => {
                const next = Number(target.value)
                setChosen(next)
                form.change('name', { name: newDraft(usual, choices[next], taken).name })
              }}
            >
              {choices.map((one, at) => (
                <option key={`${one.package}/${one.agent}`} value={at}>
                  {t('public.agent.of', { name: visible(one.name), package: visible(one.packageTitle) })}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : (
        <p className="text-label font-medium wrap-anywhere">{t('public.agent.of', { name: visible(choice.name), package: visible(choice.packageTitle) })}</p>
      )}
      <TermsFields area={area} known={known} form={form} />
    </ReasonDialog>
  )
}

/** Other terms for one that is open, or the same dialog for one that was closed and opens again. */
export function ChangeAgent({ area, known, agent }: OfAgents & { agent: OpenedAgent }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const form = useTerms(() => draftOf(agent))
  /** What stood there when the person began: a change by somebody else since then is not overwritten. */
  const [version, setVersion] = useState(agent.version)
  const isClosed = agent.state === 'closed'
  const [opens, setOpens] = useState(isClosed)
  const name = visible(nameOf(agent))
  const way = opens ? 'again' : 'change'
  return (
    <ReasonDialog
      isForm
      label={t(isClosed ? 'public.again' : 'public.change')}
      named={`${t(isClosed ? 'public.again' : 'public.change')}: ${name}`}
      confirmLook="main"
      title={t(`public.${way}.title`, { name })}
      confirm={t(`public.${way}.now`)}
      reasonLabel={t('box.reason')}
      onOpen={() => {
        setVersion(agent.version)
        setOpens(isClosed)
        form.begin()
      }}
      isReady={form.isReady}
      send={async (reason) => client('public_agents.change', { params: { area, agent: agent.id }, body: { ...form.terms(), ...(opens && { open: true }), version, reason } }).catch(form.heard)}
      hasArrived={() => agent.version > version && !isClosed && hasTerms(agent, form.terms())}
      failed={refused}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => t(`public.${way}.done`, { name })}
      onDone={() => void known.refresh()}
    >
      <TermsFields area={area} known={known} form={form} />
    </ReasonDialog>
  )
}

/** Nobody has to say why first: whoever is in a hurry says it later, or never. */
export function CloseNow({ area, known, agent, toHeading }: OfAgents & { agent: OpenedAgent; toHeading(): HTMLElement | null }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [why, setWhy] = useState('')
  const name = visible(nameOf(agent))
  return (
    <ReasonDialog
      label={t('public.close')}
      named={`${t('public.close')}: ${name}`}
      look="danger"
      title={t('public.close.title', { name })}
      confirm={t('public.close.now')}
      reasonLabel={null}
      onOpen={() => setWhy('')}
      send={() => client('public_agents.close', { params: { area, agent: agent.id }, body: { reason: why.trim() } })}
      hasArrived={() => agent.state === 'closed'}
      failed={refused}
      refresh={() => void known.refresh()}
      at={known.at}
      said={() => t('public.close.done', { name })}
      goesAway={toHeading}
      onDone={() => void known.refresh()}
    >
      <p className="text-label">{t('public.close.more')}</p>
      <Field field="why" label={t('public.close.why')} error={null}>
        {(shared) => <input {...shared} maxLength={2000} autoComplete="off" value={why} onChange={({ target }) => setWhy(target.value)} />}
      </Field>
    </ReasonDialog>
  )
}
