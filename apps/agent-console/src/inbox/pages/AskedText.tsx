/**
 * What a question says. The words of the Runtime stand on the page as its own, in the language of the reader. What somebody else has written, a package, a
 * system, a model or a person, stands in a frame, with who it was: there nobody takes it for the words of the Console.
 */
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { QuestionWords } from '../own-question.ts'
import type { Question as Asking } from '../words.ts'
import { nameOfFile } from './GivenFiles.tsx'
import { LongText, OutsideBox } from './Values.tsx'

export function AskedText({ view, own }: { view: Pick<Asking, 'text' | 'about' | 'system' | 'connects'>; own: QuestionWords['own'] }) {
  const { t } = useTexts()
  if (view.text === '') return null
  const note = view.about ? t('inbox.question.from', { who: visible(view.about.askedBy) }) : view.system !== null ? t('inbox.question.fromSystem', { system: visible(view.system) }) : t('inbox.fromOutside')
  // above it stands the way to the account already, so only what a no means is left to say
  const said = own?.said.split('\n\n').slice(view.connects === null ? 0 : -1) ?? []
  const theirs = own ? own.theirs : { from: t('inbox.question.text'), text: view.text }
  return (
    <div className="space-y-3">
      {said.map((part) => <p key={part} className="wrap-anywhere whitespace-pre-line">{visible(part)}</p>)}
      {theirs && (
        <OutsideBox source={theirs.from} note={note}>
          <LongText text={theirs.text} nameFile={nameOfFile} />
        </OutsideBox>
      )}
    </div>
  )
}
