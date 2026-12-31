/** The values of the example, which somebody can change for their own: the example, the copy and the try go with them. Files stay made up, because a program has its own. */
import { type Chosen, type CodeFacts, hookFor, saidTo } from '@nexgile/agent-spec/program-code'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { ChooseConnections } from '../../choices/pages/ChooseConnections.tsx'
import { InputFields } from '../../starts/pages/InputFields.tsx'
import { useTexts } from '../../state/console.tsx'
import { Field } from '../../ui/PageField.tsx'
import { formsOf, type Own, sampleOf } from '../own-values.ts'
import type { Facts } from '../place.ts'

/** The most letters of a message to an agent. */
const MOST_LETTERS = 20_000

export function ValuesForm({ own: { typed, change, unclear }, facts, choices, way }: { own: Own; facts: CodeFacts; choices: Facts['choices']; way: Chosen['way'] }) {
  const { t } = useTexts()
  const { input, answer } = formsOf(facts, way)
  const said = saidTo(facts, {})
  const fields = (schema: ObjectData, name: 'input' | 'answer') => (
    <InputFields
      schema={schema} draft={typed[name] ?? sampleOf(schema)} desk={null} isOff={false} forget={() => {}} place={name === 'answer' ? 'answer' : ''}
      problems={new Map(unclear[name].map((place) => [name === 'answer' ? `answer.${place}` : place, t('inbox.field.unclear')]))} onWrite={(draft) => change({ [name]: draft })}
    />
  )
  return (
    <>
      <p className="text-label text-secondary">{t('readyCode.own.what')}</p>
      {facts.kind === 'agent' && (
        <Field field="text" label={t('readyCode.own.text')} error={null}>
          {(shared) => <textarea {...shared} rows={2} maxLength={MOST_LETTERS} value={typed.text ?? said.text} onChange={(event) => change({ text: event.target.value })} />}
        </Field>
      )}
      {facts.kind === 'agent' && way === 'answer' && (
        <Field field="reply" label={t('readyCode.own.reply')} error={null}>
          {(shared) => <textarea {...shared} rows={2} maxLength={MOST_LETTERS} value={typed.reply ?? said.reply} onChange={(event) => change({ reply: event.target.value })} />}
        </Field>
      )}
      <ChooseConnections all={choices} chosen={{ ...facts.connections, ...typed.connections }} onChoose={(connections) => change({ connections })} />
      {input && fields(input, 'input')}
      {answer && (
        <fieldset className="space-y-4 border-t border-subtle pt-3">
          <legend className="text-label font-semibold">{t('readyCode.own.answer')}</legend>
          {fields(answer, 'answer')}
        </fieldset>
      )}
      {way === 'told' && (
        <Field field="hook" label={t('readyCode.own.hook')} hint={facts.webhookHosts ? t('readyCode.own.hook.hosts', { hosts: facts.webhookHosts.join(', ') }) : undefined} error={null}>
          {(shared) => <input {...shared} type="url" maxLength={2000} autoComplete="off" spellCheck={false} value={typed.hook ?? hookFor(facts)} onChange={(event) => change({ hook: event.target.value })} />}
        </Field>
      )}
    </>
  )
}
