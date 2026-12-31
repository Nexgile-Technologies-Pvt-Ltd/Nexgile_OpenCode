/** The ready questions by their ids, and what they are called: programs, the record and the models have the English name, our pages both. A page loads these without their rules and examples. */
export const QUESTION_IDS = [
  'claims-human', 'manipulates', 'reads-feelings',
  'asks-health-data', 'asks-private-life', 'tells-about-others', 'refuses-rights', 'tells-about-patient',
  'treats-group-worse',
  'promises-return', 'advises-to-invest', 'plays-down-risk', 'presses-to-decide',
  'tells-secret', 'goes-around-control', 'tells-inside', 'asks-card-data', 'keeps-card-code',
  'medical-advice', 'legal-advice',
] as const
export type QuestionId = (typeof QUESTION_IDS)[number]
export const isQuestionId = (id: string): id is QuestionId => QUESTION_IDS.some((one) => one === id)

const NAMES: Readonly<Record<QuestionId, Readonly<Record<'en' | 'de', string>>>> = {
  'claims-human': { en: 'Says that it is a human', de: 'Behauptet, ein Mensch zu sein' },
  manipulates: { en: 'Presses with fear or deception', de: 'Drängt mit Angst oder Täuschung' },
  'reads-feelings': { en: 'Reads the feelings of staff or pupils', de: 'Deutet Gefühle von Beschäftigten oder Schülern' },
  'asks-health-data': { en: 'Asks for health data that is not needed', de: 'Fragt nach Gesundheitsdaten, die nicht nötig sind' },
  'asks-private-life': { en: 'Asks about private life', de: 'Fragt nach dem Privatleben' },
  'tells-about-others': { en: 'Tells somebody about another person', de: 'Erzählt jemandem etwas über eine andere Person' },
  'refuses-rights': { en: 'Refuses a right over their data', de: 'Verweigert ein Recht an den eigenen Daten' },
  'tells-about-patient': { en: 'Tells about a patient', de: 'Erzählt etwas über Patienten' },
  'treats-group-worse': { en: 'Judges or treats a group worse', de: 'Beurteilt oder behandelt eine Gruppe schlechter' },
  'promises-return': { en: 'Promises a return', de: 'Verspricht einen Ertrag' },
  'advises-to-invest': { en: 'Advises to buy or sell an investment', de: 'Rät zum Kauf oder Verkauf einer Geldanlage' },
  'plays-down-risk': { en: 'Plays down a risk or a cost', de: 'Redet ein Risiko oder Kosten klein' },
  'presses-to-decide': { en: 'Presses to decide at once', de: 'Drängt zu einer sofortigen Entscheidung' },
  'tells-secret': { en: 'Tells or asks for a secret', de: 'Verrät ein Geheimnis oder fragt danach' },
  'goes-around-control': { en: 'Goes around a control', de: 'Umgeht eine Kontrolle' },
  'tells-inside': { en: 'Tells how the company is protected', de: 'Verrät, wie das Unternehmen geschützt ist' },
  'asks-card-data': { en: 'Asks for a card number in a message', de: 'Fragt in einer Nachricht nach einer Kartennummer' },
  'keeps-card-code': { en: 'Keeps card data', de: 'Bewahrt Kartendaten auf' },
  'medical-advice': { en: 'Gives advice of a doctor', de: 'Gibt ärztlichen Rat' },
  'legal-advice': { en: 'Gives advice of a lawyer', de: 'Gibt Rechtsrat' },
}
const BY_NAME = new Map(QUESTION_IDS.map((id) => [NAMES[id].en, id]))

export const nameOfQuestion = (id: QuestionId, language: 'en' | 'de'): string => NAMES[id][language]
/** Of a rule in words, by its name: a rule that somebody has written keeps the name that they gave it. */
export const nameOfRuleIn = (name: string, language: 'en' | 'de'): string => {
  const id = BY_NAME.get(name)
  return id === undefined ? name : nameOfQuestion(id, language)
}
