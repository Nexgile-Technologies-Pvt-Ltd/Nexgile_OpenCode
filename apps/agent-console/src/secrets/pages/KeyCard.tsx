/**
 * The page of a secret that is a key for steps (docs/agents/protect.md): which key it is, the half that a partner gets, a new one beside it, the keys of before
 * that still open what was encrypted with them, and the steps that use it. Nobody ever sees its secret half.
 */
import { type ReactNode, useId, useRef, useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { saveText } from '../../ui/save-text.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn, dayOf, momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { type KeyDraft, keyProblems, type KeyToSee, keyToMake, kindWords, NEW_KEY, type StepWithKey, stepWords, useOf } from '../keys.ts'
import { keepWords, type OneSecret, titleOf, whoWords } from '../words.ts'
import { KeyFields } from './KeyFields.tsx'
import { Refused } from './Refused.tsx'
import { type CardProps, KEEP_HOURS, USUAL_HOURS } from './RenewCard.tsx'
import { TakeNew } from './TakeNew.tsx'
import { VALUE, ValueFields } from './ValueFields.tsx'

type State = 'idle' | 'busy' | 'given' | 'waits' | 'taken' | 'dropped' | 'added' | Lost | ApiError

export function KeyCard({ area, one, at, refresh }: CardProps) {
  const { client, texts: { t, language } } = useConsole()
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const focusOn = useFocusAfterDrawing()
  const known = useAnswer('secrets.key', { params: { area: area.id, secret: one.name } })
  const [state, setState] = useState<State>('idle')
  const { data } = known
  const { next, mayChange, isWritable } = one
  const title = titleOf(one)
  const mayGive = mayChange && isWritable
  const locks = one.purposes?.includes('lock') === true
  const toHeading = (): HTMLElement | null => box.current?.querySelector<HTMLElement>('h2') ?? null
  const again = async (): Promise<void> => void (await Promise.all([refresh(), known.refresh()]))
  const drop = async (): Promise<void> => {
    setState('busy')
    try {
      await client('secrets.drop', { params: { area: area.id, secret: one.name }, query: { ...(next && { id: next.id }) } })
      await again()
      setState('dropped')
      focusOn(toHeading)
    } catch (error) {
      setState(failureOf(error))
      void again()
    }
  }
  const problem = typeof state === 'object' ? state : null
  const moment = (time: string): string => momentIn(language, Date.parse(time), one.timeZone)
  const part = { area: area.id, one, at, refresh: again, toHeading }
  return (
    <section ref={box} aria-labelledby={id} className="min-w-0 space-y-4 rounded-lg border bg-paper p-4">
      <h2 id={id} tabIndex={-1} className="text-title wrap-anywhere">
        {t('secrets.key.title', { name: title })}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <div className="space-y-4">
            {data.problem !== null && (
              <Notice kind="bad" title={t('secrets.key.unreadable')}>
                <p lang="en" className="wrap-anywhere">
                  {visible(data.problem)}
                </p>
              </Notice>
            )}
            {data.key === null && data.problem === null && <p className="text-label">{t('secrets.key.none')}</p>}
            {data.key && <KeyFacts name={one.name} of={data.key} timeZone={one.timeZone} />}
            {data.key?.publicText != null && <PublicHalf name={one.name} text={data.key.publicText} />}
            {next && (
              <div className="space-y-3 border-t border-subtle pt-3">
                <h3 className="text-label font-semibold">{t('secrets.key.next')}</h3>
                <p className="text-label text-secondary wrap-anywhere">{t('secrets.next.by', { who: whoWords(t, next.by), at: moment(next.at) })}</p>
                {data.next && <KeyFacts name={one.name} of={data.next} timeZone={one.timeZone} />}
                {data.next?.publicText != null && data.next.isWhole && (
                  <>
                    <p className="text-label">{t('secrets.key.next.give')}</p>
                    <PublicHalf name={one.name} text={data.next.publicText} isNew />
                  </>
                )}
              </div>
            )}
            {mayChange && (
              <div className="flex flex-wrap items-center gap-2">
                {next && (
                  <>
                    <TakeNew {...part} one={{ ...one, next }} missing={[]} isOff={state === 'busy'} onLost={() => {}} onDone={() => setState('taken')} about={takeWords(t, locks, one.purposes?.includes('sign') === true, next.keepHours)} />
                    <Button disabled={state === 'busy'} onClick={() => void drop()}>
                      {t('secrets.next.drop')}
                    </Button>
                  </>
                )}
                {mayGive && <NewKey {...part} onDone={(now) => setState(now)} />}
              </div>
            )}
            {mayChange && !isWritable && <p className="text-label text-secondary">{t('secrets.renew.outside')}</p>}
            {locks && <OldKeys {...part} old={data.old} mayChange={mayChange} say={setState} />}
            <Steps steps={data.steps} />
          </div>
        )}
      </KnownPart>
      <Said isResult when={state} className="text-label font-medium empty:hidden">
        {typeof state === 'string' && state !== 'idle' && state !== 'busy' && t(`secrets.key.said.${state}`)}
      </Said>
      <div role="alert" className="empty:hidden">
        {problem instanceof Lost ? <NoAnswer text="secrets.unsure" at={at} lost={problem} /> : problem && <Refused failure={{ error: problem, isHeard: true }} isValue />}
      </div>
    </section>
  )
}

type T = ReturnType<typeof useTexts>['t']
const takeWords = (t: T, locks: boolean, signs: boolean, keepHours: number): string =>
  [...(locks ? [t('secrets.key.take.locks')] : []), ...(signs ? [keepHours === 0 ? t('secrets.key.take.signs.not') : t('secrets.key.take.signs', { time: keepWords(t, keepHours) })] : [])].join(' ')

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid grid-cols-[minmax(6rem,2fr)_minmax(0,5fr)] gap-3">
    <dt className="text-secondary">{name}</dt>
    <dd className="min-w-0 wrap-anywhere">{children}</dd>
  </div>
)

function KeyFacts({ name, of, timeZone }: { name: string; of: KeyToSee; timeZone: string }) {
  const { t, language } = useTexts()
  return (
    <dl className="space-y-2 text-label">
      <Fact name={t('secrets.key.kind')}>{kindWords(t, of)}</Fact>
      <Fact name={t('secrets.key.number')}>
        <code className="font-mono text-mono-ui">{`${name}.${of.id}`}</code>
      </Fact>
      {of.fingerprint !== null && (
        <Fact name={t('secrets.key.fingerprint')}>
          {/* people read it out to each other, four signs at a time */}
          <code className="font-mono text-mono-ui">{of.fingerprint.toUpperCase().replace(/(.{4})(?=.)/g, '$1 ')}</code>
        </Fact>
      )}
      {of.users.length > 0 && <Fact name={t('secrets.key.user')}>{of.users.map(visible).join(', ')}</Fact>}
      {of.until !== null && <Fact name={t('secrets.key.until')}>{dateIn(language, Date.parse(of.until), timeZone)}</Fact>}
      {!of.isWhole && <Fact name={t('secrets.key.half')}>{t('secrets.key.half.only')}</Fact>}
    </dl>
  )
}

/** What a partner gets. It is no secret. */
function PublicHalf({ name, text, isNew = false }: { name: string; text: string; isNew?: boolean }) {
  const { t } = useTexts()
  const label = t(isNew ? 'secrets.key.public.new' : 'secrets.key.public')
  return (
    <details className="text-label">
      <summary className="cursor-pointer font-medium">{label}</summary>
      <div className="mt-2 space-y-2">
        <p className="text-secondary">{t('secrets.key.public.more')}</p>
        <CopyText
          text={text}
          name={label}
          label={t('secrets.key.public.copy')}
          copied="secrets.key.public.copied"
          notCopied="secrets.key.public.notCopied"
          isGrey
          beside={<Button onClick={() => saveText(`${name}.${text.includes('BEGIN PGP') ? 'asc' : 'pem'}`, text)}>{t('secrets.key.public.save')}</Button>}
        />
      </div>
    </details>
  )
}

interface PartProps {
  area: string
  one: OneSecret
  at: number | null
  refresh(): Promise<void>
}

/** A new key beside the one that holds, or the first one. */
function NewKey({ area, one, at, refresh, onDone }: PartProps & { onDone(state: 'given' | 'waits'): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const today = dayOf(useNow(60_000), one.timeZone)
  const [draft, setDraft] = useState<KeyDraft>(NEW_KEY)
  const [value, setValue] = useState('')
  const [keep, setKeep] = useState<number>(USUAL_HOURS)
  const [wrong, setWrong] = useState<ReadonlyMap<string, string>>(new Map())
  const seen = useRef(one)
  const done = useRef<Answer<'secrets.make_key'> | null>(null)
  const use = useOf(one.purposes)
  const signs = one.purposes?.includes('sign') === true && one.hasValue
  const label = t(one.next ? 'secrets.key.other' : one.hasValue ? 'secrets.key.new' : 'secrets.key.first')
  const show = (problems: ReadonlyMap<string, string>): void => {
    setWrong(problems)
    const [field] = problems.keys()
    if (field !== undefined) requestAnimationFrame(() => document.querySelector<HTMLElement>(`dialog[open] [data-field="${CSS.escape(field)}"] :is(input, select, textarea)`)?.focus())
  }
  return (
    <ReasonDialog
      label={label}
      look={one.hasValue ? undefined : 'main'}
      confirmLook="main"
      title={t(one.hasValue ? 'secrets.key.new.title' : 'secrets.key.first.title', { name: titleOf(one) })}
      confirm={t(draft.way === 'make' ? 'secrets.key.make.now' : 'secrets.key.give.now')}
      reasonLabel={null}
      isForm
      onOpen={() => {
        seen.current = one
        done.current = null
        setDraft(NEW_KEY)
        setValue('')
        setKeep(USUAL_HOURS)
        setWrong(new Map())
      }}
      // nothing of it stays in the memory of the page
      onClose={() => setValue('')}
      isReady={() => {
        const problems = keyProblems(t, draft, value, { today, isNeeded: true })
        show(problems)
        return problems.size === 0
      }}
      send={async () => {
        const params = { area, secret: one.name }
        const more = { keepHours: signs ? keep : 0, replaces: seen.current.next?.id ?? null }
        try {
          done.current = draft.way === 'make' ? await client('secrets.make_key', { params, body: { ...keyToMake(draft), ...more } }) : await client('secrets.put_value', { params, body: { value, ...more } })
        } catch (error) {
          if (error instanceof ApiError) show(new Map(error.fields.flatMap(({ field, message }) => (['user', 'until', 'kind', VALUE].includes(field) ? [[field, message] as const] : []))))
          throw error
        }
      }}
      failed={(failure) => {
        // whoever sends once more after "somebody else has put one" has read that
        if (failure.error?.reason === 'waits_already') seen.current = one
        return <Refused failure={failure} isValue />
      }}
      refresh={() => void refresh()}
      at={at}
      hasArrived={() => (one.hasValue && !seen.current.hasValue) || (one.next?.id ?? null) !== (seen.current.next?.id ?? null)}
      said={() => null}
      onDone={() => {
        void refresh()
        // the answer may be lost, and the page knows it by the key that is there: the first one holds at once
        onDone((done.current?.state ?? (seen.current.hasValue ? 'waits' : 'holds')) === 'holds' ? 'given' : 'waits')
      }}
    >
      {one.hasValue && <p className="text-label">{t('secrets.key.new.more')}</p>}
      <KeyFields
        use={use}
        draft={draft}
        change={(more) => {
          setDraft((last) => ({ ...last, ...more }))
          setWrong(new Map())
        }}
        value={value}
        setValue={(text) => {
          setValue(text)
          setWrong(new Map())
        }}
        wrong={wrong}
      />
      {signs && (
        <Field field="keepHours" label={t('secrets.key.keep')} hint={t('secrets.key.keep.hint')} error={null}>
          {(given) => (
            <select {...given} value={keep} onChange={(event) => setKeep(Number(event.target.value))}>
              {KEEP_HOURS.map((hours) => (
                <option key={hours} value={hours}>
                  {keepWords(t, hours)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </ReasonDialog>
  )
}

/** The keys that open what was encrypted with them, and encrypt nothing any more. */
function OldKeys({ area, one, at, refresh, old, mayChange, say, toHeading }: PartProps & { old: Answer<'secrets.key'>['old']; mayChange: boolean; say(state: 'added'): void; toHeading(): HTMLElement | null }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [value, setValue] = useState('')
  const [wrong, setWrong] = useState<ReadonlyMap<string, string>>(new Map())
  const count = useRef(old.length)
  if (old.length === 0 && !mayChange) return null
  return (
    <div className="space-y-2">
      <h3 id={id} className="text-label font-semibold">
        {t('secrets.key.old')}
      </h3>
      <p className="text-label text-secondary">{t(old.length === 0 ? 'secrets.key.old.none' : 'secrets.key.old.more')}</p>
      {old.length > 0 && (
        <div className="-mx-4 max-h-96 overflow-y-auto overscroll-contain border-y border-subtle">
          <Table label={t('secrets.key.old')} look="short" isInCard columns={[{ id: 'number', name: t('secrets.key.number') }, { id: 'since', name: t('secrets.key.old.since'), className: 'w-[36%]' }, ...(mayChange ? [{ id: 'do', name: t('secrets.key.old.do'), className: 'w-[22%]' }] : [])]}>
            {old.map((key) => (
              <Row key={key.id}>
                <RowName>
                  <code className="font-mono text-mono-ui wrap-anywhere">{key.id}</code>
                </RowName>
                <Cell>{t('secrets.value.by', { who: whoWords(t, key.by), at: momentIn(language, Date.parse(key.at), one.timeZone) })}</Cell>
                {mayChange && (
                  <Cell>
                    <ReasonDialog
                      label={t('secrets.delete')}
                      named={`${t('secrets.delete')}: ${key.id}`}
                      confirmLook="danger"
                      title={t('secrets.key.old.delete.title', { number: key.id })}
                      confirm={t('secrets.delete')}
                      reasonLabel={null}
                      send={() => client('secrets.delete_old_key', { params: { area, secret: one.name, key: key.id } })}
                      failed={(failure) => <Refused failure={failure} />}
                      refresh={() => void refresh()}
                      at={at}
                      hasArrived={() => !old.some((other) => other.id === key.id)}
                      // the row goes with its window as soon as the page knows it, so the page says it, and not the card
                      said={() => t('secrets.key.said.deleted')}
                      goesAway={toHeading}
                      onDone={() => void refresh()}
                    >
                      <Notice kind="bad">{t('secrets.key.old.delete.more')}</Notice>
                    </ReasonDialog>
                  </Cell>
                )}
              </Row>
            ))}
          </Table>
        </div>
      )}
      {mayChange && (
        <ReasonDialog
          label={t('secrets.key.old.add')}
          confirmLook="main"
          title={t('secrets.key.old.add.title', { name: titleOf(one) })}
          confirm={t('secrets.key.give.now')}
          reasonLabel={null}
          isForm
          onOpen={() => {
            count.current = old.length
            setValue('')
            setWrong(new Map())
          }}
          onClose={() => setValue('')}
          isReady={() => {
            if (value.trim() !== '') return true
            setWrong(new Map([[VALUE, t('secrets.key.missing')]]))
            return false
          }}
          send={() => client('secrets.add_old_key', { params: { area, secret: one.name }, body: { value } })}
          failed={(failure) => <Refused failure={failure} isValue />}
          refresh={() => void refresh()}
          at={at}
          hasArrived={() => old.length > count.current}
          said={() => null}
          onDone={() => {
            void refresh()
            say('added')
          }}
        >
          <p className="text-label">{t('secrets.key.old.add.more')}</p>
          <ValueFields
            isInFile
            label={t('secrets.key')}
            fields={null}
            given={{ [VALUE]: value }}
            change={(_, text) => {
              setValue(text)
              setWrong(new Map())
            }}
            wrong={wrong}
          />
        </ReasonDialog>
      )}
    </div>
  )
}

/** The steps of the releases that work now. */
function Steps({ steps }: { steps: readonly StepWithKey[] }) {
  const { t } = useTexts()
  if (steps.length === 0) return <p className="text-label text-secondary">{t('secrets.key.steps.none')}</p>
  return (
    <div className="-mx-4 max-h-96 overflow-y-auto overscroll-contain border-y border-subtle">
      <Table label={t('secrets.key.steps')} look="short" isInCard columns={[{ id: 'step', name: t('secrets.key.steps') }, { id: 'of', name: t('secrets.key.steps.of'), className: 'w-[36%]' }, { id: 'does', name: t('secrets.what'), className: 'w-[24%]' }]}>
        {steps.map((step) => (
          <Row key={`${step.package} ${step.workflow} ${step.step} ${step.purpose}`}>
            <RowName>{visible(step.stepTitle)}</RowName>
            <Cell>
              {visible(step.workflowTitle)}
            </Cell>
            <Cell>{stepWords(t, step)}</Cell>
          </Row>
        ))}
      </Table>
    </div>
  )
}
