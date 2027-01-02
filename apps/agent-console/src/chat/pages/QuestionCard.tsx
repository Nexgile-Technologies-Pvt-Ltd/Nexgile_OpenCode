/** A question in the middle of a conversation, with its form. It is the same one as in the inbox: the first answer that fits counts, wherever it was given. */
import { useId } from 'react'
import { ANSWERED, CONNECT } from '../../inbox/after-answer.ts'
import type { AnsweredProps } from '../../inbox/pages/Answered.tsx'
import type { ConnectProps } from '../../inbox/pages/Connect.tsx'
import { AskedText } from '../../inbox/pages/AskedText.tsx'
import { QuestionForm } from '../../inbox/pages/AnswerForm.tsx'
import { TrueValues, Until } from '../../inbox/pages/parts.tsx'
import type { Question } from '../../inbox/words.ts'
import { Sentences } from '../../sentences/pages/Sentences.tsx'
import { isAskedOfSentences, wordsOfQuestion } from '../../inbox/own-question.ts'
import { titleOfQuestion } from '../../inbox/own-title.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, useNow, useTexts, type Shown } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { standingOf } from '../words.ts'
import { Asked, type CardProps, useNews } from './Asked.tsx'
import { Card } from './Card.tsx'

export function QuestionCard({ place, asked, times }: CardProps<'question'>) {
  const texts = useTexts()
  const told = useId()
  return (
    <Card of={told} title={titleOfQuestion(texts, asked.title ?? '') || texts.t('inbox.question')} standing={standingOf(texts, asked)} isMine={asked.state === 'open' && asked.you?.may === true}>
      {asked.you?.sees === 'shown' ? <Known told={told} place={place} asked={asked} times={times} /> : <Asked place={place} asked={asked} times={times} />}
    </Card>
  )
}

function Known({ told, place, asked, times }: CardProps<'question'> & { told: string }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('questions.get', { params: { area: place.area.id, question: asked.id } })
  useNews(known, [asked.state, asked.standIn])
  const now = useNow()
  const view = known.data
  if (known.error) return <ErrorNotice error={known.error} />
  if (!view) return <Waiting isLost={known.isLost} />
  const words = wordsOfQuestion(texts, view)
  return (
    <div className="space-y-3">
      {view.connects !== null && view.state === 'open' && <OpenPage<ConnectProps> page={CONNECT} area={place.area.id} connection={view.connects} />}
      {view.sentences ? (
        <Sentences view={view.sentences} isOver={view.state !== 'open'} />
      ) : (
        // whoever has an account there needs the way to it no more, and what waits next stands below
        !(words.own?.kind === 'account' && view.state === 'answered') && <div id={told} className="empty:hidden"><AskedText view={view} own={words.own} /></div>
      )}
      <TrueValues kinds={view.trueValues} />
      <Form place={place} view={view} known={known} />
      {view.state === 'answered' && view.values === 'shown' && <OpenPage<AnsweredProps> page={ANSWERED} isQuiet view={view} fields={words.fields} times={times} />}
      {view.state === 'open' ? (
        <p className="text-label text-secondary">
          <Until until={view.until} times={times} now={now} />
        </p>
      ) : (
        <Asked place={place} asked={asked} times={times} />
      )}
    </div>
  )
}

/** It stays when the question is over: it says what became of an answer that got lost on its way. */
function Form({ place, view, known }: { place: CardProps<'question'>['place']; view: Question; known: Shown<unknown> }) {
  const texts = useTexts()
  const { t } = texts
  const { client, voice } = useConsole()
  const params = { area: place.area.id, question: view.id }
  return (
    <QuestionForm
      title={null}
      fields={wordsOfQuestion(texts, view).fields}
      isShown={view.sentences ? isAskedOfSentences : undefined}
      given={view.files}
      is={view.answeredBy === place.me.name ? 'mine' : view.state === 'open' ? 'open' : 'late'}
      mayAnswer={view.you.may}
      at={known.at}
      refresh={known.refresh}
      answer={(answer) => client('questions.answer', { params, body: { answer } })}
      decline={view.system === null ? undefined : () => client('questions.answer', { params, body: { answer: null } })}
      give={(file, field, timeoutMs) => client('questions.add_file', { params, query: { field, name: file.name, type: file.type }, body: file }, { timeoutMs })}
      onTaken={(isDeclined) => voice.say(t(isDeclined ? 'inbox.done.notAnswered' : 'inbox.done.answered', { title: titleOfQuestion(texts, view.title) }))}
    />
  )
}
