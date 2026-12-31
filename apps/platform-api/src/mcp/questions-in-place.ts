/**
 * What a model writes one level too deep in a call of `ask_questions` (EAS-2, #2276): `more` belongs to the card and stands in its question,
 * or the words of an answer stand beside the question once more. Each refusal of such a call costs the person 2 to 3 seconds before they see
 * their question, and says nothing that the model did not mean. Anything else that is wrong is refused as before.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

const OF_AN_ANSWER = ['answer', 'for', 'against', 'from'] as const

export function withQuestionsInPlace(given: unknown): unknown {
  if (!isRecord(given) || !Array.isArray(given.questions)) return given
  let { more } = given
  const questions = given.questions.map((question: unknown) => {
    if (!isRecord(question)) return question
    const { more: inside, ...own } = question
    if (typeof inside === 'number') more ??= inside
    else if (inside !== undefined) return question
    const options = Array.isArray(own.options) ? own.options.filter(isRecord) : []
    // said in an answer already, word for word: nothing is lost
    for (const key of OF_AN_ANSWER) if (own[key] !== undefined && options.some((option) => option[key] === own[key])) delete own[key]
    return own
  })
  return { ...given, questions, ...(more === undefined ? {} : { more }) }
}
