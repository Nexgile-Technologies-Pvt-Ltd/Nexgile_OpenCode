/** Code of packages and of agents, in the sealed boxes (SBX-1, #2072). docs/agents/sealed-box.md is the guide. */
export { type CodeAnswer, type CodeCall, type FileOut, inBytes, LIMIT_WORDS, problemOf, type RanCode, runAside, runCode } from './call.ts'
export { FolderFileLost } from './lost.ts'
export type { KnownFiles } from './content.ts'
export { callOfJudge, judgeInBox, judgesInBox, type JudgedByProgram, markOf, mistakeIn, type ProgramToJudge, type WhyNoMark } from './judge.ts'
export { answerOf, errorIn, inputFile, ownErrors, programOf, type ScriptAnswer, takenFrom } from './script.ts'
export { type AreaCode, CodeDesk, type CodeDeskOptions, type CodeSwitch } from './desk.ts'
