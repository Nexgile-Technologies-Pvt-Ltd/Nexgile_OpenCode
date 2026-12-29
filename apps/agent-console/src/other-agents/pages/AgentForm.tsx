/**
 * One agent of another platform on the page: the address of its card, what the card says, which skills may be used, how the Runtime signs in, its limits,
 * what the other side is told, and the button that saves all of it. The same for a new one and for one that is there.
 */
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { fieldsOfPlace, placeOf, settingsOf, waysOf, YES } from '../../http-services/form.ts'
import { Fields, OneField } from '../../http-services/pages/Fields.tsx'
import { nameOfWay, WayFields } from '../../http-services/pages/SignIn.tsx'
import { type EditProps, useEdit } from '../../http-services/pages/use-edit.tsx'
import { withLateTexts } from '../../i18n/index.ts'
import { PERSONAL } from '../../pages/kinds.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { allowsMore, asCardSays, type Card, hiddenOf, isAboutSignIn, isOf, isOutOfReach, nameFor, NAMES_AND_ADDRESSES, problemWords, sameAddress, skillsOf, type Told, toldIn, withMore, withSkill } from '../words.ts'
import { useLook } from '../use-look.ts'
import { AgentCard, Asking, SkillList, Unreadable } from './AgentCard.tsx'

export interface AgentFormProps extends EditProps {
  /** Hosts inside the network that the settings file lets a page name. */
  hosts: readonly string[]
  /** Below the secret, such as until when its certificate holds. */
  children?: ReactNode
}
/** These stand in the first row, as in the picture, and the others behind "More". */
const LIMITS = ['seconds', 'a_minute']
/** The address and the signature have places of their own, and where the agent works is asked where the card says it. */
const ELSEWHERE = ['url', 'agent_at', 'signed']
const TOLD = ['same', 'names', 'chosen'] as const satisfies readonly Told[]
const HIDEABLE = [...PERSONAL, 'secret'] as const
/** Loaded when somebody asks for the file: few people do. */
export const FOR_PACKAGE = { path: 'a2a/for-package', load: async () => (await withLateTexts(import('./ForPackage.tsx'), 'a2a', 'keys', 'mcp')).ForPackage }

export function AgentForm({ hosts, children, ...props }: AgentFormProps) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const id = useId()
  const { form, held, area, name: ofPage, settings } = props
  const { look: { isAsking, seen, failed }, lookAt, lookAgain } = useLook(area.id)
  /** Whoever has chosen a way to sign in, or written into its fields, keeps that, whatever the next card says. */
  const [isOwnWay, setOwnWay] = useState(held !== null || props.start !== undefined)
  const [forWhat, setForWhat] = useState<string | null>(null)
  const [isChoosing, setChoosing] = useState(false)
  const taken = settings.filter((one) => one.name.startsWith('connections.') && (one.value !== null || one.file !== null)).map((one) => one.name.slice('connections.'.length))
  const looked = seen?.looked ?? null
  const card = looked?.card ?? null
  const latest = useRef<Card | null>(null)
  latest.current = card

  // another secret changes no setting, but whoever signs in with it may see another card
  const [secrets, setSecrets] = useState(0)
  const onSaved: EditProps['onSaved'] = (name, saved) => {
    if (saved.state === 'changed' && saved.number === null) setSecrets((count) => count + 1)
    props.onSaved(name, saved)
  }
  const edit = useEdit({ ...props, onSaved }, {
    kind: 'a2a',
    save: (params, body) => client('other_agents.save', { params, body }),
    create: 'a2a.create',
    proposed: props.start?.name ?? (card ? nameFor(card, looked!.address, taken) : ''),
    looser: (before, now) => (allowsMore(before, now) ? 'a2a.save.second' : null),
    lacks(draft) {
      const lacks = new Map<string, ReactNode>()
      const at = draft.values.url ?? ''
      const isSeen = isOf(seen, at)
      // of an agent that is there already, only another address needs another look
      const needsLook = held === null || !sameAddress(String(held.settings.url), at)
      if (at.trim() !== '' && needsLook && !(isSeen && card)) lacks.set('url', t('a2a.problem.lookFirst'))
      if (isSeen && card?.worksAt != null && draft.values.agent_at !== card.worksAt) lacks.set('agent_at', t('a2a.problem.worksAt'))
      // saved like this, nobody could ever ask it
      if (isSeen && card && card.signature !== 'right' && draft.values.signed === YES) lacks.set('signed', t('a2a.problem.signed'))
      return lacks
    },
  })
  const { draft, change, wrong } = edit
  const address = draft.values.url ?? ''
  const isHere = isOf(seen, address)
  const [skills, hidden] = [skillsOf(draft.more), hiddenOf(draft.more)]
  const told = isChoosing ? 'chosen' : toldIn(hidden)

  // a page about an agent shows what its card says now
  const isSaved = held !== null
  useEffect(() => {
    if (isSaved) void lookAgain(ofPage!, String(held.settings.url))
  }, [isSaved, held?.change, secrets])

  const ask = async (): Promise<void> => {
    if (address.trim() === '') return edit.show(new Map([['url', t('connect.problem.missing')]]))
    const isSavedOne = held !== null && sameAddress(String(held.settings.url), address)
    const hasOwn = Object.keys(edit.own).length > 0
    // the kept secret stays at the Runtime, so only the saved connection can be asked with it
    const isAsSaved = isSavedOne && !hasOwn
    // the card of most agents is there for everybody, so the first look at an address does not need a way to sign in
    const isFirst = !isHere && !isSavedOne && !hasOwn && (held !== null || !isOwnWay)
    const missing = isAsSaved || isFirst ? new Map<string, ReactNode>() : new Map([...edit.missing()].filter(([place]) => place !== 'name'))
    if (missing.size > 0) return edit.show(missing)
    edit.show(new Map())
    const { url: _, skills: __, hide: ___, ...given } = settingsOf(form, draft)
    const answer = isAsSaved ? await lookAgain(ofPage!, address.trim()) : await lookAt(address.trim(), isFirst ? null : { settings: given, secret: edit.own })
    if (!answer) return
    voice.say(answer.card ? t('a2a.seen', { agent: visible(answer.card.name), count: answer.card.skills.length }) : '')
    if (held !== null && isAsSaved) return
    // the address in the settings is the one of the card
    const at = { ...draft, values: { ...draft.values, url: answer.address } }
    if (!answer.card) return
    const filled = (!isOwnWay && asCardSays(form, at, answer.card)) || at
    const isSigned = answer.card.signature === 'right' && held === null
    edit.setDraft({ ...filled, values: { ...filled.values, ...(isSigned && { signed: YES }), ...(answer.card.worksAt === null && { agent_at: '' }) } })
  }
  // what the Runtime says about the address or the way to sign in stands beside it
  useEffect(() => {
    if (failed?.error) edit.sayAt(failed.error)
  }, [failed])

  const problem = looked?.problem ?? null
  const canBeSaved = held !== null || (isHere && card !== null && !isOutOfReach(card))
  const showsRest = held !== null || (isHere && (card !== null ? !isOutOfReach(card) : isAboutSignIn(problem!.code)))
  const hint = [t('a2a.address.hint'), hosts.length > 0 ? t('a2a.address.hosts', { hosts: hosts.join(', ') }) : null].filter((one) => one !== null).join(' ')
  const choose = (skill: string, way: 'reads' | 'changes' | null): void => edit.setDraft(withMore(draft, 'skills', withSkill(skills, skill, way)))
  const hide = (some: readonly string[]): void => edit.setDraft(withMore(draft, 'hide', some))
  const unknownWay = card !== null && !isOwnWay && isHere && asCardSays(form, draft, card) === null
  const placed = (error: NonNullable<typeof failed>['error']): boolean => error !== null && error.fields.length > 0 && error.fields.every(({ field }) => field === 'address' || placeOf(form, draft.way, field) !== null)

  return (
    <div ref={edit.box} className="max-w-4xl space-y-4">
      <form
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void ask()
        }}
      >
        <Field field="url" label={t('a2a.address')} hint={hint} error={wrong.get('url') ?? null}>
          {(shared) => (
            <div className="flex flex-wrap gap-2">
              <input
                {...shared} type="url" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} dir="ltr" maxLength={2000}
                value={address} onChange={(event) => change('url', { values: { ...draft.values, url: event.target.value } })} className={`${FIELD} flex-1 basis-60`}
              />
              <Button type="submit" disabled={isAsking}>
                {t('a2a.look')}
              </Button>
            </div>
          )}
        </Field>
      </form>
      {isAsking && <Asking />}
      {!isAsking && failed && !placed(failed.error) && <div role="alert">{failed.error ? <ErrorWords error={failed.error} /> : <Notice kind="bad">{t('a2a.look.lost')}</Notice>}</div>}
      {!isAsking && isHere && problem !== null && <Unreadable title={t(problemWords(problem.code))} message={problem.message} />}
      {isHere && card !== null ? (
        <AgentCard card={card} chosen={skills} onChoose={showsRest ? choose : undefined} onPackage={held !== null && !edit.isElsewhere ? setForWhat : undefined}>
          {card.speaks === null && <Notice kind="bad">{t('a2a.card.speaksNothing')}</Notice>}
          {card.needs.length > 0 && <Notice kind="bad">{t('a2a.card.needs', { extensions: card.needs.map(visible).join(', ') })}</Notice>}
          {card.hasMore && <Notice>{t('a2a.card.hasMore')}</Notice>}
          {card.worksAt !== null && !isOutOfReach(card) && (
            <Notice title={t('a2a.card.worksAt', { host: visible(card.worksAt) })}>
              <p>{t('a2a.card.worksAt.more')}</p>
              <Tick
                field="agent_at" label={t('a2a.card.worksAt.yes', { host: visible(card.worksAt) })} hint={undefined} error={wrong.get('agent_at') ?? null}
                isOn={draft.values.agent_at === card.worksAt} set={(isOn) => change('agent_at', { values: { ...draft.values, agent_at: isOn ? card.worksAt! : '' } })}
              />
            </Notice>
          )}
        </AgentCard>
      ) : (
        held !== null && Object.keys(skills).length > 0 && !isAsking && <div className="rounded-lg border p-4"><SkillList card={null} chosen={skills} onChoose={choose} /></div>
      )}
      {showsRest && (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 sm:grid-cols-[repeat(3,minmax(0,1fr))]">
            <Field field="way" label={t('a2a.signIn')} error={wrong.get('way') ?? null}>
              {(shared) => (
                <select
                  {...shared} value={draft.way}
                  onChange={(event) => {
                    setOwnWay(true)
                    edit.chooseWay(event.target.value)
                  }}
                >
                  {waysOf(form).map((way) => (
                    <option key={way} value={way}>
                      {nameOfWay(t, way)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <fieldset className="min-w-0">
              <legend className="sr-only">{t('a2a.limits')}</legend>
              <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] items-end gap-3">
                {fieldsOfPlace(form).filter(({ name }) => LIMITS.includes(name)).map((field) => <OneField key={field.name} field={field} place="" draft={draft} change={change} wrong={wrong} isShort />)}
              </div>
            </fieldset>
            <Field field="hide" label={t('a2a.told')} error={wrong.get('hide') ?? null}>
              {(shared) => (
                <select
                  {...shared} value={told}
                  onChange={(event) => {
                    const next = event.target.value as Told
                    setChoosing(next === 'chosen')
                    if (next !== 'chosen') hide(next === 'names' ? NAMES_AND_ADDRESSES : [])
                  }}
                >
                  {TOLD.map((one) => (
                    <option key={one} value={one}>
                      {t(`a2a.told.${one}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <p className="max-w-prose text-label text-secondary">
            {t('a2a.limits.more')} {told === 'names' && `${t('a2a.told.kinds')} ${t('a2a.told.more')}`}
          </p>
          {told === 'chosen' && (
            <Choices field="hide" label={t('a2a.told.which')} hint={t('a2a.told.more')} error={null}>
              <ul className="grid gap-x-4 sm:grid-cols-2">
                {HIDEABLE.map((one) => (
                  <li key={one}>
                    <label className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11 pointer-coarse:items-center">
                      <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={hidden.includes(one)} onChange={(event) => (setChoosing(true), hide(event.target.checked ? [...hidden, one] : hidden.filter((other) => other !== one)))} />
                      <span className="min-w-0 break-words">{t(`content.kind.${one}`)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </Choices>
          )}
          <div className="space-y-4 rounded-lg border bg-paper p-4">
            {unknownWay && <Notice>{t('a2a.signIn.unknown', { ways: card.signIns.map((one) => (one.way === 'other' ? visible(one.name) : one.way)).join(', ') })}</Notice>}
            <WayFields
              form={form} draft={draft} wrong={wrong}
              change={(place, next) => {
                setOwnWay(true)
                change(place, next)
              }}
              secret={edit.secret} certificate={edit.certificate}>
              {edit.aboutSecret(children)}
            </WayFields>
          </div>
          {fieldsOfPlace(form).filter(({ name }) => name === 'signed').map((field) => <OneField key={field.name} field={field} place="" draft={draft} change={change} wrong={wrong} />)}
          <Tick field="test" label={t('connect.test')} hint={t('a2a.test.hint')} error={wrong.get('test') ?? null} isOn={draft.test} set={(test) => edit.setDraft({ ...draft, test })} />
          <Fields fields={fieldsOfPlace(form).filter(({ name }) => ![...LIMITS, ...ELSEWHERE].includes(name))} place="" draft={draft} change={change} wrong={wrong} more={t('a2a.more')} />
          {canBeSaved && edit.nameField}
        </>
      )}
      {canBeSaved && edit.save}
      {forWhat !== null && ofPage !== null && <OpenPage page={FOR_PACKAGE} area={area.id} connection={ofPage} skill={forWhat} close={() => setForWhat(null)} />}
    </div>
  )
}
