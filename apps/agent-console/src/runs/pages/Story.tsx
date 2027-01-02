/** What happened in a run, wherever a page shows it. Its code and its texts come after the page: a start has no room for them. */
import type { ComponentProps } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import type { StoryView } from './StoryView.tsx'

type StoryProps = ComponentProps<typeof StoryView>
const STORY = { path: 'runs/story', load: async () => (await withLateTexts(import('./StoryView.tsx'), 'files', 'inbox.files', 'inside', 'otherwise.how', 'outside.why', 'runs.asker', 'runs.code', 'runs.content', 'runs.depth', 'runs.fact', 'runs.fit', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.memory', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.scored', 'runs.sentences', 'runs.sentences.source', 'runs.source', 'runs.story', 'runs.used', 'runs.value', 'runs.values', 'severity')).StoryView }

export const Story = (props: StoryProps) => <OpenPage<StoryProps> page={STORY} {...props} />
