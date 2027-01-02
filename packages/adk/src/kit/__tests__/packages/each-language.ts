/** An agent for each language that a program can tell, which writes to people in nothing else. A package holds fifty agents at most, so there are two. */
import { agent, agentPackage, money, role } from '@nexgile/adk'
import { WRITTEN_LANGUAGES } from '@nexgile/agent-spec/schema'

const packageOf = (name: string, languages: readonly (typeof WRITTEN_LANGUAGES)[number][]) =>
  agentPackage({
    name,
    version: '1.0.0',
    title: 'Each language',
    description: 'An agent for each language that a program can tell.',
    owner: role('store-lead'),
    models: { main: { testedWith: 'maker/model-large-1' } },
    contents: languages.map((language) =>
      agent(`writes-${language}`, { role: 'You write to people.', instructions: 'Write short letters.', model: 'main', mode: 'act', tools: [], languages: { only: [language], others: language }, output: { letter: 'text' }, budget: { money: money('1', 'EUR') }, maxModelCalls: 2 })),
  })

export const languagesFirst = packageOf('each-language', WRITTEN_LANGUAGES.slice(0, 40))
export const languagesThen = packageOf('each-language-after', WRITTEN_LANGUAGES.slice(40))
