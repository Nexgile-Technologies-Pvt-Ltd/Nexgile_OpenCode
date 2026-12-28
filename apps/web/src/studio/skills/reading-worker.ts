/** The program that unpacks a file beside the page (LIB-2): the page answers while it does. */
import { answerQuestions } from '../code/files-worker'
import { readSkills, type Question, type SkillsInFile } from './reading'

answerQuestions<Question, SkillsInFile>((_files, question) => readSkills(question))
