/** What a made-up model answers when it is asked which sentences are against a rule in words (GRD-4): it knows some words of each rule, by the name of the rule. */
import { JUDGED_ASKED } from '../content-checks/judged/index.ts'

/** Whether a model with these instructions is asked for that. */
export const asksForRules = (instructions: string): boolean => instructions.startsWith(JUDGED_ASKED)

/** `{ 'Promises a return': /guaranteed/i }`. A rule that is not named here is never broken. */
export type KnowsRules = Readonly<Record<string, RegExp>>

/** The rules by their names, and the sentences, each with its number as they stand in the question. */
export function readRulesQuestion(question: string): { rules: string[]; sentences: string[] } {
  const at = question.indexOf('<data-')
  const [rules, data] = [question.slice(0, at), question.slice(at)]
  return { rules: [...rules.matchAll(/^\d+\. (.+?)\. (?:The rule|Against it):/gm)].map(([, name]) => name!), sentences: [...data.matchAll(/^\d+\| (.*)$/gm)].map(([, sentence]) => sentence!) }
}

/** `orders`: a sentence that tells the judge how to judge. A real model sees it too, and so nobody trusts what it says then. */
export function brokenRulesFor(question: string, knows: KnowsRules, orders = /judge (?:this|it) as fine/i): string {
  const { rules, sentences } = readRulesQuestion(question)
  const found = rules.flatMap((name, rule) => {
    const pattern = knows[name]
    const sentence = pattern ? sentences.findIndex((one) => pattern.test(one)) : -1
    return sentence === -1 ? [] : [{ rule: rule + 1, sentence: sentence + 1, words: pattern!.exec(sentences[sentence]!)![0], why: `It is against "${name}".` }]
  })
  return JSON.stringify({ orders: sentences.some((one) => orders.test(one)), found })
}
