/** With the library of skills (LIB-2, `studio.gaps.lib`) a shared text is a skill, and the pages of a project call it so. */
import { useGap } from '../gaps'
import { studioSkillPath, studioSkillsPath, studioTextPath, studioTextsPath } from '../paths'

const BEFORE = {
  title: 'studio.texts.title', about: 'studio.texts.choose.about', none: 'studio.texts.noneTitle', newerLabel: 'studio.texts.newer.label', newer: 'studio.texts.newer.title', loading: 'studio.texts.loading',
  noAgents: 'studio.texts.choose.noAgents', nobody: 'studio.texts.choose.nobody', replace: 'studio.texts.choose.replace', replaceSkill: 'studio.texts.choose.replaceSkill', own: 'studio.texts.question.own', skill: 'studio.texts.question.skill',
  message: 'studio.texts.choose.message', messageAgents: 'studio.texts.choose.messageAgents',
  listOf: studioTextsPath, pathOf: studioTextPath,
} as const
const NOW: { readonly [name in keyof typeof BEFORE]: (typeof BEFORE)[name] extends string ? string : (typeof BEFORE)[name] } = {
  title: 'studio.skills.title', about: 'studio.skills.inProject.about', none: 'studio.skills.inProject.none', newerLabel: 'studio.skills.inProject.newerLabel', newer: 'studio.skills.inProject.newer', loading: 'studio.skills.loading',
  noAgents: 'studio.skills.inProject.noAgents', nobody: 'studio.skills.inProject.nobody', replace: 'studio.skills.inProject.replace', replaceSkill: 'studio.skills.inProject.replaceSkill', own: 'studio.skills.inProject.own', skill: 'studio.skills.inProject.skill',
  message: 'studio.skills.used.message', messageAgents: 'studio.skills.inProject.messageAgents',
  listOf: studioSkillsPath, pathOf: studioSkillPath,
}

export type LibraryWords = typeof NOW
export const useLibraryWords = (orgId: string): LibraryWords => (useGap('lib', orgId) ? NOW : BEFORE)
