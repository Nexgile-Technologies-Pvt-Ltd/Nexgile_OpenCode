/**
 * Whether a message says anything (QUA-4). Two programs that are polite to one another can go on for ever: "Thank you!" — "You are welcome!".
 * Two such turns in a row end a conversation. Nobody asks a model for that, so it holds whatever the models do.
 */

/** Words of which a message can consist without saying anything. A number, a name or a word of the matter is none of them. */
const COURTESY = new Set(
  `a about again all alright always am amazing and any anytime anything appreciate appreciated are as assist assistance at awesome be best bye can care cheers clear confirmed cool could course day days do don done else enjoy ever everything evening excellent feel fine for free further glad go good goodbye got great happy have hear hello help helped helpful helping here hesitate hey hi hope how i if in is it just kind kindly know later let lot lovely luck many may me more morning much my need nice night no not now of ok okay on once one other our out perfect pleased pleasure please problem reach regards right see so sounds soon still super sure take talk thank thanks that the there things this time to today too up us very wait was way we week weekend welcome well what whenever will wish with wonderful work worries would yep yes you your yours re ll ve s d t m
   aber abend alles allem als auch auf bedanke bei bescheid besten bin bis bitte bitteschön da dabei dafür dank danke dankeschön das dass dem den der dich die dir doch ein eine einen erholsamen es etwas freut freue freundliche freundlichen für gern gerne ganz geholfen geschehen gut gute guten haben hallo hat helfen hilfe hilft ich ihnen ihr ihre ihren immer ist ja jederzeit kann klar können könnte lieben mal melde melden mich mir mit morgen nett noch nochmal nochmals nun oder perfekt prima schöne schönen schönes schön sein sehr sich sie sind so sonst super tag tschüss über und uns viel viele vielen von war weiter weitere weiteren weiterhin wenn wieder wiedersehen wir wochenende woche wunderbar wünsche zu zum zur
   au beaucoup avec avez aide beaucoup aider autre besoin bien bon bonjour bonne bonnes ce cela chose de du encore est et hésitez il je journée la le les merci n ne ou parfait pas plaisir pour puis quoi remercie revoir rien si soirée très tout toute vous votre y
   adiós al algo ayuda ayudar buen buena buenas buenos con cualquier de día días el en encantado es está estoy gracias gusto hasta hay hola la lo luego más mucha muchas muy nada necesita otra perfecto placer por puedo que saludos si tarde tardes todo un una usted
   aiuto altro arrivederci bene buona buongiorno buonasera che ci ciao cosa di è giornata grazie ho il mille molto per perfetto piacere prego posso qualcosa serve se sono tutto
   dag dank dankjewel een fijn fijne geen graag groet groeten goed heel hulp iets je jou kan met nog prettige succes tot u voor wel welkom wens ziens`.split(/\s+/),
)
/** A longer text of such words alone says something all the same. */
const MOST_WORDS = 60
/** So many of the words of a message are the same as in one before, when it only says that one once more. */
const SAME = 0.9

const wordsOf = (text: string): string[] => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

function isSame(words: readonly string[], before: readonly string[]): boolean {
  const [one, other] = [new Set(words), new Set(before)]
  return one.intersection(other).size >= SAME * one.union(other).size
}

/** `before`: what the same side has said until now. */
export function saysNothingNew(text: string, before: readonly string[]): boolean {
  const words = wordsOf(text)
  if (words.length <= MOST_WORDS && words.every((word) => COURTESY.has(word))) return true
  return before.some((one) => isSame(words, wordsOf(one)))
}
