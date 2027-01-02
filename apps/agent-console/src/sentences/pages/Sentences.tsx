/** Which sentences of an answer have a source. Loaded where somebody is asked about one: most requests have none. */
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import type { SentenceListProps } from './SentenceList.tsx'

const LIST = { path: 'sentences/list', load: async () => (await withLateTexts(import('./SentenceList.tsx'), 'runs.sentences.source', 'sentences')).SentenceList }

export const Sentences = (props: SentenceListProps) => <OpenPage<SentenceListProps> page={LIST} {...props} />
