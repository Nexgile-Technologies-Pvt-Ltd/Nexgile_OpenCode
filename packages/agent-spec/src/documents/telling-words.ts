/**
 * The words of a question that say what it is about. "What is the fee for a parcel?" is about "fee" and "parcel": the others stand in every
 * document, and a search that takes them finds everything. They are left out for the languages below. In another language every word counts.
 */
const COMMON: ReadonlySet<string> = new Set(
  `
  a about after all also am an and any are as at be been before but by can could did do does for from get had has have how i if in into is it its may me more most must my no not of on or our shall should so
  some such than that the their them then there these they this those to under up us was we were what when where which who whom whose why will with would you your
  aber alle als am an auch auf aus bei beim bis da damit dann das dass dem den der des die dies diese dieser dieses doch du durch ein eine einem einen einer eines er es für gibt haben hat hier ich ihr ihre im in ist
  ja kann kein keine können man mein meine mich mir mit muss müssen nach nicht noch nur oder ohne sein seine sich sie sind so soll sollen über um und uns unser unsere vom von vor wann war was welche welcher welches
  wenn wer werden wie wir wird wo zu zum zur
  à au aux avec ce ces cette comment dans de des du elle en est et être il ils je la le les leur mais ne nos notre nous on ou où par pas plus pour quand que quel quelle quelles quels qui sans ses son sont sur un
  une vos votre vous
  al como con cuál cuándo cuánto de del dónde el ella en es esta este esto hay la las lo los más me mi no nos o para pero por qué que quién se si sin sobre son su sus un una y ya
  che chi come con cosa da dal dei del della delle di dove e è gli ha i il in io la le lo ma mi nel nella non o per più quale quando quanto se si sono su sul sulla un una uno
  aan als bij dat de deze die dit een en er heeft het hoe ik is kan maar met mijn moet naar niet of om onder ons ook op over te tot uit van voor waar wanneer wat we welke wie wij wordt zijn
  ao aos as com como da das de do dos e é ela ele em esta este eu foi mais mas na não nas no nos o onde os ou para pela pelo por qual quando que quem se sem ser seu sua são um uma
  `.match(/\S+/gu),
)

/** Of the words of a question those that say something. When there are none of them, all count: "Who is who" is a question, too. */
export function tellingWords(words: readonly string[]): readonly string[] {
  const telling = words.filter((word) => !COMMON.has(word))
  return telling.length > 0 ? telling : words
}
