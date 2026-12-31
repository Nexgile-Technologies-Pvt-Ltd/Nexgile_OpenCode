/** The button that adds a connection to models, and its dialog. */
import { useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import type { ModelsOfArea } from '../draft.ts'
import { type Draft, emptyDraft, NAME, ownPartsOf, type Provider, PROVIDERS, valueOf, WAYS, withNamed } from '../provider.ts'
import { PROVIDER_NAMES, wayWords } from '../provider-words.ts'
import { type Given, MoreFields, PlaceFields, SignInFields, useWrong, WhyNot } from './ProviderFields.tsx'

export interface AddProviderProps {
  area: AreaOfMe
  me: string
  known: Shown<ModelsOfArea>
  /** `model`: the one that somebody wants to test it with. Empty: none. */
  onAdded(name: string, model: string): void
}

export function AddProvider({ area, me, known, onAdded }: AddProviderProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const { wrong, heal, clear, check, say } = useWrong(box)
  const [name, setName] = useState('')
  const [model, setModel] = useState('')
  const [draft, setDraft] = useState<Draft>(() => emptyDraft('azure-openai'))
  const [given, setGiven] = useState<Given>({})
  const done = useRef<Answer<'models.save_connection'> | null>(null)
  const { connections = [], newOnes = [] } = known.data ?? {}
  const parts = ownPartsOf(draft)
  const own = Object.fromEntries(parts.flatMap((part) => ((given[part] ?? '').trim() === '' ? [] : [[part, given[part]!]])))
  const isReady = (): boolean => {
    const problem = !NAME.test(name) ? 'models.provider.name.wrong' : [...connections, ...newOnes].some((one) => one.name === name) ? 'models.provider.name.taken' : null
    return check(draft, parts.filter((part) => !Object.hasOwn(own, part)), problem ? [['name', problem]] : [])
  }
  const hasArrived = ({ reason }: Failure): boolean => {
    const isMine = (one: { by: { id: string }; reason: string } | null | undefined): boolean => one?.by.id === me && one.reason === reason
    const isThere = isMine(connections.find((one) => one.name === name)?.change)
    const isWaiting = isMine(newOnes.find((one) => one.name === name))
    if (isThere || isWaiting) done.current ??= { state: isWaiting ? 'waits' : 'changed', number: null, proposal: null, key: 'none' }
    return isThere || isWaiting
  }
  return (
    <ReasonDialog
      label={`+ ${t('models.provider.add')}`}
      look="main"
      title={t('models.provider.add')}
      confirm={t('models.provider.add.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody has filled in before stays, except a key
        setGiven({})
        clear()
        done.current = null
      }}
      isReady={isReady}
      send={async (reason) => {
        done.current = null
        try {
          done.current = await client('models.save_connection', { params: { area: area.id, connection: name }, body: { value: valueOf(draft), keys: parts.length === 0 ? null : own, replaces: null, reason } })
        } catch (error) {
          if (error instanceof Error && 'fields' in error) say(draft, error as NonNullable<Failure['error']>)
          throw error
        }
      }}
      failed={(failure) => <WhyNot draft={draft} failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={hasArrived}
      said={() => t(done.current?.state === 'waits' ? 'changes.said.waits' : 'models.provider.said.saved')}
      onDone={() => {
        const isThere = done.current?.state === 'changed'
        setName('')
        setModel('')
        setGiven({})
        setDraft(emptyDraft(draft.kind))
        void known.refresh().then(() => onAdded(name, isThere ? model.trim() : ''))
      }}
    >
      <div ref={box} className="space-y-4">
        <p className="text-label">{t('models.provider.add.more')}</p>
        <Field field="kind" label={t('models.provider.kind')} error={wrong.get('kind') ?? null}>
          {(shared) => (
            <select
              {...shared}
              value={draft.kind}
              onChange={(event) => {
                clear()
                setGiven({})
                setDraft(emptyDraft(event.target.value as Provider))
              }}
            >
              {PROVIDERS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(PROVIDER_NAMES[kind])}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field field="name" label={t('models.provider.name')} hint={t('models.provider.name.hint')} error={wrong.get('name') ?? null}>
          {(shared) => (
            <input
              {...shared}
              value={name}
              maxLength={64}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="none"
              dir="ltr"
              onChange={(event) => {
                heal('name')
                setName(event.target.value)
              }}
            />
          )}
        </Field>
        <PlaceFields draft={draft} set={setDraft} wrong={wrong} heal={heal} />
        <div className="space-y-2">
          {WAYS[draft.kind].length > 1 && (
            <>
              <p aria-hidden className="text-label font-medium">
                {t('models.provider.way')}
              </p>
              <Segments
                label={t('models.provider.way')}
                field="way"
                options={WAYS[draft.kind].map((way) => ({ id: way, name: t(wayWords(draft.kind, way).label) }))}
                chosen={draft.way}
                isWrong={wrong.has('way')}
                onChoose={(way) => {
                  heal('way')
                  setGiven({})
                  setDraft({ ...draft, way })
                }}
              />
            </>
          )}
          <SignInFields
            draft={draft}
            set={setDraft}
            wrong={wrong}
            heal={heal}
            area={area}
            choose={(part, one) => {
              heal(`keys.${part}`)
              setDraft(withNamed(draft, part, one))
            }}
            parts={parts}
            given={given}
            give={(part, value) => {
              heal(`keys.${part}`)
              setGiven((before) => ({ ...before, [part]: value }))
            }}
          />
        </div>
        <MoreFields key={draft.kind} draft={draft} set={setDraft} wrong={wrong} heal={heal} />
        <Field field="model" label={t('models.provider.add.test')} hint={t('models.provider.add.test.hint')} error={null}>
          {(shared) => <input {...shared} value={model} maxLength={2048} spellCheck={false} autoComplete="off" autoCapitalize="none" dir="ltr" onChange={(event) => setModel(event.target.value)} />}
        </Field>
      </div>
    </ReasonDialog>
  )
}
