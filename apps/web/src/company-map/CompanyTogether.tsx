/** Several entries of the company map at once (`TogetherPage`): what each says in plain words, and what is missing in it in a sentence. */
import { useMapText } from '../studio/ontology/map-text'
import { TogetherPage, type TogetherPageProps } from '../studio/ontology/TogetherPage'
import { PlainWords } from './EntryCard'
import { problemWords } from './problem-words'

export default function CompanyTogether(props: Omit<TogetherPageProps, 'said' | 'sayProblem'>) {
  const t = useMapText()
  return <TogetherPage {...props} said={(entry) => <PlainWords entry={entry} calls={props.calls} />} sayProblem={({ kind, content }, problem) => problemWords(t, kind, content, problem)} />
}
