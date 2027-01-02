/**
 * How telephones and mail programs say in words that somebody has pressed a sign below a message. A telephone writes it around the message itself, such as `Liked “We come on Friday.”`, so what stands
 * before and behind the quotation marks is compared as a whole, with `…` in the place of the message. English, Spanish and French are as iPhones and Google Messages are known to write them. The
 * others are the words that stand below the same buttons there, in the forms in which a program can write them.
 */
import { PICTURE } from '../signs/sets.ts'

/** One emoji with all that belongs to it: the colour of a skin, a family, a flag. */
export const EMOJI = String.raw`(?:${PICTURE}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D${PICTURE}(?:\uFE0F|\p{Emoji_Modifier})?)*|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)`

/** What a sign says, as far as somebody can know it. `glad` is a heart or a smile. */
export type SaysOfSign = 'yes' | 'glad' | 'no' | 'asks' | 'other'
const SAYS: ReadonlyArray<readonly [Exclude<SaysOfSign, 'other'>, string]> = [
  ['no', '👎❌✖🙅🚫⛔'],
  ['asks', '❓❔⁉🤔🤷'],
  ['yes', '👍👌✅✔☑💯🆗🙆🤝'],
  ['glad', '❤🧡💛💚💙💜🖤🤍🤎🩷🩵🩶💖💕💗💓💞💝💘❣♥😍🥰😘🤗😊🙂😀😃😄😁☺😇🤩🥳🎉🎊👏🙌🙏💐🌹🌸🌷⭐🌟✨💪😎🫶😌🏆🍀🥂🍾'],
]
const bare = (sign: string): string => sign.replace(/[\uFE0F\p{Emoji_Modifier}]/gu, '')
/** Of several signs the one that somebody has to read: a thumb down beside a heart is no heart. */
export function saysOf(signs: readonly string[]): SaysOfSign {
  const all = signs.map((sign): SaysOfSign => SAYS.find(([, some]) => [...some].includes([...bare(sign)][0] ?? ''))?.[0] ?? 'other')
  return (['no', 'asks', 'other', 'yes', 'glad'] as const).find((one) => all.includes(one)) ?? 'other'
}

/** What the six buttons of an iPhone are in the words of Outlook and of Apple, and as a sign. */
const [LIKE, LOVE, DISLIKE, LAUGH, STRESS, ASK] = ['👍', '❤️', '👎', '😆', '‼️', '❓'] as const
/** Outlook sends the name of its sign in the place of the picture. */
export const NAMED: Readonly<Record<string, string>> = { like: LIKE, heart: LOVE, love: LOVE, celebrate: '🎉', laugh: LAUGH, surprised: '😮', surprise: '😮', sad: '😢', dislike: DISLIKE, 'thumbs up': LIKE, 'thumbs down': DISLIKE }

export interface FrameWords {
  /** What stands around the message, for each of the six. */
  around: ReadonlyArray<readonly [RegExp, string]>
  /** `<sign>` stands for an emoji: "Reacted <sign> to …". */
  withSign: readonly RegExp[]
  /** It is not there any more. `sign`: in the words of the program, when it names none. */
  takenBack: ReadonlyArray<readonly [RegExp, string | null]>
  /** What stands there in the place of a message without words: "Liked an image". */
  thing: string
}
const all = (pattern: string): RegExp => new RegExp(`^(?:${pattern})$`, 'u')
const X = '<sign>'

export const FRAMES: readonly FrameWords[] = [
  {
    around: [[all('liked …'), LIKE], [all('loved …'), LOVE], [all('disliked …'), DISLIKE], [all('laughed at …'), LAUGH], [all('emphasi[sz]ed …'), STRESS], [all('questioned …'), ASK]],
    withSign: [all(`(?:reacted(?: with)? )?${X} to …`), all(`reacted to … with ${X}`)],
    takenBack: [
      [all('removed a like from …'), LIKE], [all('removed a heart from …'), LOVE], [all('removed a dislike from …'), DISLIKE], [all('removed a laugh from …'), LAUGH],
      [all('removed an exclamation(?: mark)? from …'), STRESS], [all('removed a question mark from …'), ASK], [all(`removed(?: an?| the)? ?${X}(?: reaction)? from …`), null],
    ],
    thing: String.raw`(?:an?|the|your) (?:image|photo|picture|movie|video|audio message|voice message|attachment|link|sticker|location|contact|file|message|gif)`,
  },
  {
    around: [
      [all('gefällt(?: mir)? …|… gefällt(?: mir)?|hat … mit gefällt mir markiert|gefiel …|(?:mag|mochte) …|hat (?:zu )?… ein gefällt mir (?:hinzugefügt|gegeben)|… ein gefällt mir hinzugefügt'), LIKE],
      [all('liebt(?:e)? …|hat … geliebt|(?:hat )?(?:zu )?… ein herz hinzugefügt|hat … mit (?:einem herz|geliebt) markiert'), LOVE],
      [all('gefällt(?: mir)? nicht …|… gefällt(?: mir)? nicht|mag … nicht|gefiel nicht …|hat … mit gefällt mir nicht markiert|(?:hat )?(?:zu )?… ein gefällt mir nicht hinzugefügt'), DISLIKE],
      [all('lacht(?:e)? über …|hat über … gelacht|hat … mit (?:haha|lachen) markiert|(?:hat )?(?:zu )?… ein (?:haha|lachen) hinzugefügt'), LAUGH],
      [all('betont(?:e)? …|hat … (?:betont|hervorgehoben)|hervorgehoben …|(?:hat )?(?:zu )?… ein ausrufezeichen hinzugefügt'), STRESS],
      [all('hinterfragt(?:e)? …|hat … (?:hinterfragt|infrage gestellt|in frage gestellt)|(?:hat )?(?:zu )?… ein fragezeichen hinzugefügt'), ASK],
    ],
    withSign: [all(`(?:hat |reagierte |reagiert )?(?:mit )?${X} (?:auf|zu) …(?: reagiert)?`), all(`(?:hat |reagierte |reagiert )?auf … mit ${X}(?: reagiert)?`)],
    takenBack: [
      [all('(?:hat )?(?:ein |das )?gefällt mir (?:von|für|bei|aus) … entfernt'), LIKE], [all('(?:hat )?(?:ein |das )?herz (?:von|für|bei|aus) … entfernt'), LOVE],
      [all('(?:hat )?(?:ein |das )?gefällt mir nicht (?:von|für|bei|aus) … entfernt'), DISLIKE], [all('(?:hat )?(?:ein |das )?(?:lachen|haha) (?:von|für|bei|aus) … entfernt'), LAUGH],
      [all('(?:hat )?(?:ein |das )?ausrufezeichen (?:von|für|bei|aus) … entfernt'), STRESS], [all('(?:hat )?(?:ein |das )?fragezeichen (?:von|für|bei|aus) … entfernt'), ASK], [all(`(?:hat )?${X} (?:von|für|bei|aus) … entfernt`), null],
    ],
    thing: '(?:ein(?:e|en|em|er)?|das|die|der|den|dem) (?:bild|foto|film|video|audionachricht|sprachnachricht|anhang|link|sticker|standort|kontakt|datei|nachricht|gif)',
  },
  {
    around: [
      [all('a aimé …'), LIKE], [all('a (?:adoré|beaucoup aimé) …'), LOVE], [all("n'a pas aimé …"), DISLIKE], [all('a ri (?:de|à|en lisant) …|a trouvé … drôle'), LAUGH],
      [all("a (?:mis l'accent sur|insisté sur|souligné|accentué) …|a ajouté un point d'exclamation à …"), STRESS], [all("a (?:mis en doute|questionné|remis en question|interrogé) …|a ajouté un point d'interrogation à …"), ASK],
    ],
    withSign: [all(`(?:a réagi (?:avec|par) )?${X} à …`), all(`a réagi à … (?:avec|par) ${X}`)],
    takenBack: [
      [all("a (?:supprimé|retiré|enlevé) (?:un|le) (?:j'aime|pouce) (?:de|à|sur) …"), LIKE], [all('a (?:supprimé|retiré|enlevé) (?:un|le) cœur (?:de|à|sur) …'), LOVE], [all("a (?:supprimé|retiré|enlevé) (?:un|le) je n'aime pas (?:de|à|sur) …"), DISLIKE],
      [all('a (?:supprimé|retiré|enlevé) (?:un|le) rire (?:de|à|sur) …'), LAUGH], [all("a (?:supprimé|retiré|enlevé) (?:un|le) point d'exclamation (?:de|à|sur) …"), STRESS],
      [all("a (?:supprimé|retiré|enlevé) (?:un|le) point d'interrogation (?:de|à|sur) …"), ASK], [all(`a (?:supprimé|retiré|enlevé) ${X} (?:de|à|sur) …`), null],
    ],
    thing: "(?:une?|le|la|l'|votre) ?(?:image|photo|film|vidéo|message audio|message vocal|pièce jointe|lien|autocollant|position|contact|fichier|message|gif)",
  },
  {
    around: [
      [all('le gustó …'), LIKE], [all('le (?:encantó|encanta) …'), LOVE], [all('no le gustó …'), DISLIKE], [all('(?:se (?:rió|rio) (?:de|con)|le (?:dio|hizo) (?:risa|gracia)) …'), LAUGH],
      [all('(?:enfatizó|destacó|resaltó|exclamó(?: por)?) …'), STRESS], [all('(?:cuestionó|preguntó (?:por|sobre)|dudó de) …'), ASK],
    ],
    withSign: [all(`(?:reaccionó con )?${X} a …`), all(`reaccionó a … con ${X}`)],
    takenBack: [
      [all('(?:eliminó|quitó|retiró) (?:un|el) me gusta (?:de|a) …'), LIKE], [all('(?:eliminó|quitó|retiró) (?:un|el) corazón (?:de|a) …'), LOVE], [all('(?:eliminó|quitó|retiró) (?:un|el) no me gusta (?:de|a) …'), DISLIKE],
      [all('(?:eliminó|quitó|retiró) (?:una|la) risa (?:de|a) …'), LAUGH], [all('(?:eliminó|quitó|retiró) (?:una|la|un|el) (?:signo de )?exclamación (?:de|a) …'), STRESS],
      [all('(?:eliminó|quitó|retiró) (?:una|la|un|el) (?:signo de )?interrogación (?:de|a) …'), ASK], [all(`(?:eliminó|quitó|retiró) ${X} (?:de|a) …`), null],
    ],
    thing: '(?:una?|el|la|tu|su) (?:imagen|foto|película|vídeo|video|mensaje de (?:audio|voz)|archivo adjunto|adjunto|enlace|sticker|ubicación|contacto|archivo|mensaje|gif)',
  },
  {
    around: [
      [all('(?:ha messo (?:un )?mi piace a|piace|è piaciuto|ha apprezzato) …'), LIKE], [all('(?:ha (?:amato|adorato)|adora|ama|ha messo un cuore a) …'), LOVE], [all('(?:ha messo (?:un )?non mi piace a|non piace|non è piaciuto|non ha apprezzato) …'), DISLIKE],
      [all('(?:ha riso (?:di|per|a)|ride di) …'), LAUGH], [all('ha (?:enfatizzato|evidenziato|sottolineato) …|ha messo un punto esclamativo a …'), STRESS], [all('ha (?:messo in dubbio|contestato) …|ha messo un punto interrogativo a …|ha chiesto chiarimenti su …'), ASK],
    ],
    withSign: [all(`(?:ha reagito con )?${X} a …`), all(`ha reagito a … con ${X}`)],
    takenBack: [
      [all('ha (?:rimosso|tolto) (?:un|il) mi piace (?:da|a) …'), LIKE], [all('ha (?:rimosso|tolto) (?:un|il) cuore (?:da|a) …'), LOVE], [all('ha (?:rimosso|tolto) (?:un|il) non mi piace (?:da|a) …'), DISLIKE], [all('ha (?:rimosso|tolto) (?:una|la) risata (?:da|a) …'), LAUGH],
      [all('ha (?:rimosso|tolto) (?:un|il) punto esclamativo (?:da|a) …'), STRESS], [all('ha (?:rimosso|tolto) (?:un|il) punto interrogativo (?:da|a) …'), ASK], [all(`ha (?:rimosso|tolto) ${X} (?:da|a) …`), null],
    ],
    thing: "(?:un[ao]?|il|la|l'|un') ?(?:immagine|foto|filmato|video|messaggio (?:audio|vocale)|allegato|link|adesivo|posizione|contatto|file|messaggio|gif)",
  },
  {
    around: [
      [all('(?:vindt|vond) … leuk|heeft … leuk gevonden|(?:vindt|vond) leuk …'), LIKE], [all('(?:vindt|vond) … (?:geweldig|fantastisch)|(?:houdt|hield) van …|(?:vindt|vond) geweldig …'), LOVE], [all('(?:vindt|vond) … niet leuk|(?:vindt|vond) niet leuk …'), DISLIKE],
      [all('(?:lacht|lachte|moest lachen) om …|heeft om … gelachen'), LAUGH], [all('(?:benadrukt|benadrukte) …|heeft … benadrukt|heeft een uitroepteken bij … (?:gezet|geplaatst)'), STRESS], [all('(?:betwijfelt|betwijfelde|bevraagt) …|(?:plaatste|zette|heeft) een vraagteken bij …(?: gezet| geplaatst)?'), ASK],
    ],
    withSign: [all(`(?:(?:reageerde|heeft) (?:met )?)?${X} (?:op|bij) …(?: gereageerd)?`), all(`(?:reageerde|heeft) op … met ${X}(?: gereageerd)?`)],
    takenBack: [
      [all('(?:heeft )?(?:een |de |het )?(?:vind-ik-leuk|duim|like) (?:verwijderd )?(?:van|bij) …(?: verwijderd)?'), LIKE], [all('(?:heeft )?(?:een |het )?hart(?:je)? (?:verwijderd )?(?:van|bij) …(?: verwijderd)?'), LOVE], [all(`(?:heeft )?${X} (?:verwijderd )?(?:van|bij) …(?: verwijderd)`), null],
    ],
    thing: '(?:een|de|het) (?:afbeelding|foto|film|video|audiobericht|spraakbericht|bijlage|link|sticker|locatie|contact|bestand|bericht|gif)',
  },
  {
    around: [
      [all('(?:curtiu|gostou de) …'), LIKE], [all('(?:amou|adorou) …'), LOVE], [all('não (?:curtiu|gostou de) …'), DISLIKE], [all('(?:riu (?:de|com)|achou graça (?:de|em)) …'), LAUGH], [all('(?:enfatizou|destacou|realçou) …'), STRESS], [all('(?:questionou|perguntou sobre) …'), ASK],
    ],
    withSign: [all(`(?:reagiu com )?${X} a …`), all(`reagiu a … com ${X}`)],
    takenBack: [
      [all('removeu (?:uma? |o |a )?(?:curtida|gosto|joinha) (?:de|a|em) …'), LIKE], [all('removeu (?:um |o )?coração (?:de|a|em) …'), LOVE], [all('removeu (?:uma? |a )?risada (?:de|a|em) …'), LAUGH], [all(`removeu ${X} (?:de|a|em) …`), null],
    ],
    thing: '(?:uma?|o|a|sua) (?:imagem|foto|filme|vídeo|mensagem de (?:áudio|voz)|anexo|link|adesivo|localização|contato|contacto|arquivo|ficheiro|mensagem|gif)',
  },
  {
    around: [
      [all('(?:polubi(?:ł|ła|ł\\(a\\)|ono)|lubi) …'), LIKE], [all('(?:pokocha(?:ł|ła|ł\\(a\\)|no)|uwielbia|kocha) …'), LOVE], [all('nie (?:polubi(?:ł|ła|ł\\(a\\)|ono)|lubi|podoba się) …'), DISLIKE],
      [all('(?:zaśmia(?:ł|ła|ł\\(a\\)) się z|śmieje się z|roześmia(?:ł|ła|ł\\(a\\)) się z) …'), LAUGH], [all('(?:podkreśli(?:ł|ła|ł\\(a\\))|podkreślono|wyróżni(?:ł|ła|ł\\(a\\))) …'), STRESS], [all('(?:zakwestionowa(?:ł|ła|ł\\(a\\)|no)|zapyta(?:ł|ła|ł\\(a\\)) o) …'), ASK],
    ],
    withSign: [all(`(?:zareagowa(?:ł|ła|ł\\(a\\)) )?${X} na …`), all(`zareagowa(?:ł|ła|ł\\(a\\)) na … (?:za pomocą )?${X}`)],
    takenBack: [[all('usun(?:ął|ęła|ął/usunęła|ięto) polubienie (?:z|od) …'), LIKE], [all('usun(?:ął|ęła|ięto) serce (?:z|od) …'), LOVE], [all(`usun(?:ął|ęła|ięto) ${X} (?:z|od) …`), null]],
    thing: '(?:obraz|obrazek|zdjęcie|film|wideo|wiadomość (?:audio|głosową)|załącznik|link|naklejkę|lokalizację|kontakt|plik|wiadomość|gif)',
  },
]

/** "👍" and below it "Anna Hill reacted via Gmail", with the address of Gmail behind it. In a language that is not here, its address or the part beside the text says it (`pressedIn` of the ready connections). */
export const BY_MAIL_PROGRAM = /^[^\n]{0,160}?(?:\breacted via [^\n]{2,60}|(?:rea[gcç]|réag)[^\n]{0,40}\bGmail|\bGmail\b[^\n]{0,20}(?:rea[gcç]|réag)[^\n]{0,20}|[^\n]{0,80}<?https:\/\/www\.google\.com\/gmail\/about[^\n]*)$/iu
/** "Anna Hill reacted to your message:", as Outlook sends it to everybody who is not with Exchange. */
export const TO_YOUR_MESSAGE = new RegExp(
  `^[^\\n]{0,120}?(?:${[
    'reacted to (?:your|a) (?:message|email)', 'hat auf (?:ihre|deine|eine) (?:nachricht|e-?mail) reagiert', 'a réagi à (?:votre|ton|un) (?:message|e-?mail)', 'reaccionó a (?:su|tu|un) (?:mensaje|correo)', 'ha reaccionado a (?:su|tu|un) (?:mensaje|correo)',
    "ha reagito (?:al (?:tuo|suo) messaggio|alla (?:tua|sua) e-?mail|a un messaggio)", 'heeft (?:op (?:uw|je|een) (?:bericht|e-?mail) gereageerd|gereageerd op (?:uw|je|een) (?:bericht|e-?mail))', 'reagiu (?:à|a) (?:sua|tua|uma) mensagem',
    'zareagowa(?:ł|ła|ł\\(a\\)) na (?:twoją|pana|pani|państwa) wiadomość',
  ].join('|')})\\s*[:.]?$`, 'iu',
)

/** With one of these a letter wants something from its reader. */
export const ASKS_FOR = new RegExp(
  `(?<!\\p{L})(?:${[
    "please|confirm\\p{L}*|reply|respond|answer|let (?:me|us) know|tell (?:me|us)|choose|yes or no|write (?:yes|no)|approv\\p{L}*|agree",
    "bitte\\p{L}*|bestätig\\p{L}*|antwort\\p{L}*|(?:geben|sagen) sie uns|teilen sie uns|bescheid|wähl\\p{L}*|ja oder nein|zustimm\\p{L}*|einverstanden",
    "veuillez|merci de|merci d['’]|s['’]il (?:vous|te) plaît|svp|confirm\\p{L}*|répon\\p{L}*|(?:dites|faites)[- ]nous|choisi\\p{L}*|oui ou non|accord",
    "por favor|confirm\\p{L}*|respond\\p{L}*|contest\\p{L}*|díganos|dinos|avís\\p{L}*|eli[jg]\\p{L}*|sí o no",
    "per favore|preg\\p{L}*|conferm\\p{L}*|rispond\\p{L}*|ci (?:faccia|dica)|facci|scegli\\p{L}*|scelg\\p{L}*|sì o no",
    "alstublieft|alsjeblieft|graag|gelieve|bevestig\\p{L}*|antwoord\\p{L}*|laat (?:het )?(?:ons|me|mij)|kies\\p{L}*|ja of nee",
    "responda\\p{L}*|diga-nos|avise\\p{L}*|escolh\\p{L}*|sim ou não",
    "prosz\\p{L}*|prosi\\p{L}*|potwierd\\p{L}*|odpow\\p{L}*|(?:daj|dać|dajcie)\\p{L}* (?:nam |mi )?znać|wybi?er\\p{L}*|tak (?:lub|czy) nie",
  ].join('|')})(?!\\p{L})`, 'iu',
)
/** What stands at the end of nearly every letter and waits for nothing: "If you have any questions, please write to us.", "Please do not reply to this email." */
export const COURTESY = new RegExp(
  `(?<!\\p{L})(?:${[
    "questions?|help|feedback|hesitate|anything else|(?:do not|don['’]t|cannot|no need to) (?:reply|answer|respond)|not monitored",
    "fragen?|rückfragen?|hilfe|zögern|nicht (?:auf|beantwort\\p{L}*)|weiterhelfen|nicht (?:zu )?antworten",
    "aide|n['’]hésitez|ne (?:pas|répondez)", "preguntas?|dudas?|ayuda|dude|no (?:responda|conteste)", "domande|dubbi|aiuto|esit\\p{L}*|non (?:rispond\\p{L}*)",
    "vragen|vraag|hulp|aarzel\\p{L}*|niet (?:te )?(?:beantwoorden|reageren|antwoorden)", "perguntas?|dúvidas?|ajuda|hesite|não (?:responda)", "pytania|pytań|pomoc\\p{L}*|wahaj\\p{L}*|nie odpowiada\\p{L}*",
  ].join('|')})(?!\\p{L})`, 'iu',
)
