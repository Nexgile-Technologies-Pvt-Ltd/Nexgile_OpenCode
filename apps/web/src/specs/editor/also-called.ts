/**
 * What people call an entry of the document's menu who do not know its name yet (QAL-1): "check" finds **Review with agent** and
 * **Analyze requirements**. The search in the menu shows these after
 * the ones that have the words in their name (`PageBar`). What takes something away has no other words here: Enter runs the first entry that was found.
 */
const ALSO: Readonly<Record<string, string>> = {
  'agent.review': 'specs.frame.also.review',
  'agent.analyze': 'specs.frame.also.analyze',
  'agent.check-design': 'specs.frame.also.review',
  'agent.qa': 'specs.frame.also.questions',
  'agent.draft': 'specs.frame.also.draft',
  'agent.refine': 'specs.frame.also.refine',
  'tests.draft': 'specs.frame.also.tests',
  'one-page': 'specs.frame.also.onePage',
  'drawings.make': 'specs.frame.also.drawing',
  'drawings.make-slides': 'specs.frame.also.slides',
  'mode-editing': 'specs.frame.also.editing',
  'mode-suggesting': 'specs.frame.also.suggesting',
  'mode-viewing': 'specs.frame.also.viewing',
  'name-version': 'specs.frame.also.nameVersion',
  'ask-project': 'specs.frame.also.askProject',
  'choose-quality-targets': 'specs.frame.also.quality',
  outline: 'specs.frame.also.outline',
  history: 'specs.frame.also.history',
  compare: 'specs.frame.also.compare',
  impact: 'specs.frame.also.impact',
  scope: 'specs.frame.also.scope',
  build: 'specs.frame.also.build',
  'copy-link': 'specs.frame.also.link',
  'doc-files.download': 'specs.frame.also.file',
  'repo.download': 'specs.frame.also.file',
  'spec-files': 'specs.frame.also.file',
  'spec-archive': 'specs.frame.also.file',
  rename: 'specs.frame.also.rename',
  move: 'specs.frame.also.move',
}

/** The texts of the entry's other words, as a key; undefined for one that has none. */
export const alsoCalled = (id: string): string | undefined => (Object.hasOwn(ALSO, id) ? ALSO[id] : undefined)
