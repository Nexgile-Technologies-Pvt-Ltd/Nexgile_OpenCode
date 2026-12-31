/** The folder of a skill (LIB-2): what is in it, what a person has to have seen of it, and how the folder of somebody else comes in. docs/agents/skills.md is the guide. */
export { CALLS_FOR_SKILLS, filesBeside, filesInWords, programsAmong, sizeInWords, type FileBeside } from './files.ts'
export { isLicenceFile, LICENCE_KINDS, licenceOf, type LicenceKind, type SkillLicence } from './licence.ts'
export { languageOfProgram, lookAtSkill, SKILL_TEXT, type SkillFileLook, type SkillFolder, type SkillLook } from './look.ts'
export { isMarked, MARKED_NOTICES, noticeText, OTHER_NOTICES, SKILL_NOTICES, type SkillNotice, type SkillNoticeCode } from './notices.ts'
export { skillsAmong, skillsIn, type FoundSkill, type SkillEntry, type SkillMistake, type SkillNote, type SkillsFound } from './take-in.ts'
