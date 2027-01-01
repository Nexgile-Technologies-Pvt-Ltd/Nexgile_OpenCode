/**
 * Whether somebody said a clear yes, a clear no, or anything else (EVR-4, docs/cloud/talk-with-the-agent.md). A program decides it and never a model, because
 * something is done after a yes.
 *
 * Only what is nothing but a yes counts: "Yes, please do it." is one. "Yes, but only the new ones", "I think so", "Okay" and "Yes?" are none, and are asked
 * about again. A language that is not in `YES_NO_LANGUAGES` has no yes that counts; there the person presses it.
 */

/** Every language in which a spoken yes counts. In these, `final-words.ts` knows what cannot be undone. */
export const YES_NO_LANGUAGES = ['de', 'en', 'es', 'fr', 'hi', 'it', 'ja', 'ko', 'pt', 'zh'] as const
export type YesNoLanguage = (typeof YES_NO_LANGUAGES)[number]
const KNOWN: ReadonlySet<string> = new Set(YES_NO_LANGUAGES)
export const isYesNoLanguage = (language: string | null | undefined): language is YesNoLanguage => !!language && KNOWN.has(language)

interface Phrases {
  yes: readonly string[]
  no: readonly string[]
  /** Said beside a yes or a no without a change of what it means. Alone it is neither. */
  beside: readonly string[]
}

const PHRASES: Readonly<Record<YesNoLanguage, Phrases>> = {
  en: {
    yes: ['yes', 'yeah', 'yep', 'yup', 'sure', 'of course', 'absolutely', 'definitely', 'do it', 'do that', 'go ahead', 'please do', 'send it', 'start it', 'tell it', 'i confirm', 'confirmed'],
    no: [
      'no', 'nope', 'nah', 'no thanks', 'no thank you', 'don\'t', 'do not', 'don\'t do it', 'don\'t do that', 'do not do it', 'do not do that', 'stop', 'cancel', 'cancel that', 'cancel it', 'never mind', 'nevermind',
      'leave it', 'forget it', 'not now', 'not yet', 'better not', 'rather not', 'no way',
    ],
    beside: ['please', 'thanks', 'thank you', 'ok', 'okay', 'alright', 'all right', 'now', 'right now'],
  },
  de: {
    yes: [
      'ja', 'jawohl', 'jep', 'jup', 'gern', 'gerne', 'klar', 'na klar', 'natürlich', 'selbstverständlich', 'auf jeden fall', 'mach das', 'macht das', 'mach es', 'mach', 'mach mal', 'tu das', 'tu es', 'leg los', 'schick es', 'schick es ab',
      'starte es', 'sag ihm das', 'sag es ihm', 'einverstanden', 'bestätigt', 'ich bestätige',
    ],
    no: [
      'nein', 'nee', 'nö', 'ne', 'lieber nicht', 'liebe nicht', 'besser nicht', 'bloß nicht', 'mach das nicht', 'mach es nicht', 'tu das nicht', 'tu es nicht', 'auf keinen fall', 'nicht', 'noch nicht', 'jetzt nicht', 'nicht jetzt',
      'stopp', 'stop', 'halt', 'abbrechen', 'brich ab', 'brich das ab', 'lass es', 'lass das', 'lass mal', 'vergiss es',
    ],
    beside: ['bitte', 'danke', 'danke schön', 'dankeschön', 'vielen dank', 'gut', 'ok', 'okay', 'genau', 'in ordnung', 'alles klar', 'sofort', 'jetzt', 'so'],
  },
  fr: {
    yes: ['oui', 'ouais', 'vas-y', 'allez-y', 'fais-le', 'faites-le', 'bien sûr', 'absolument', 'tout à fait', 'évidemment', 'envoie-le', 'envoyez-le', 'lance-le', 'je confirme', 'confirmé'],
    no: [
      'non', 'surtout pas', 'ne fais pas ça', 'ne le fais pas', 'ne faites pas ça', 'ne le faites pas', 'pas maintenant', 'pas encore', 'plutôt pas', 'arrête', 'arrêtez', 'stop', 'annule', 'annulez', 'laisse tomber', 'laissez tomber',
      'laisse', 'oublie', 'oubliez',
    ],
    beside: ['s\'il te plaît', 's\'il vous plaît', 'merci', 'merci beaucoup', 'd\'accord', 'ok', 'okay', 'bien', 'c\'est bon', 'maintenant', 'tout de suite'],
  },
  es: {
    yes: ['sí', 'claro', 'claro que sí', 'por supuesto', 'desde luego', 'hazlo', 'hágalo', 'adelante', 'envíalo', 'envíelo', 'mándalo', 'confirmo', 'confirmado'],
    no: ['no', 'no lo hagas', 'no lo haga', 'mejor no', 'todavía no', 'aún no', 'ahora no', 'detente', 'deténgase', 'cancela', 'cancelar', 'cancele', 'déjalo', 'déjelo', 'olvídalo', 'olvídelo', 'de ninguna manera'],
    beside: ['por favor', 'gracias', 'muchas gracias', 'vale', 'ok', 'okay', 'bien', 'bueno', 'de acuerdo', 'está bien', 'ahora', 'ahora mismo'],
  },
  it: {
    yes: ['sì', 'certo', 'certo che sì', 'certamente', 'fallo', 'lo faccia', 'fai pure', 'faccia pure', 'procedi', 'proceda', 'mandalo', 'invialo', 'confermo', 'confermato'],
    no: ['no', 'non farlo', 'non lo faccia', 'meglio di no', 'non ora', 'non adesso', 'non ancora', 'fermati', 'si fermi', 'annulla', 'annulli', 'lascia stare', 'lascia perdere', 'lasci stare', 'assolutamente no'],
    beside: ['per favore', 'per piacere', 'grazie', 'grazie mille', 'va bene', 'd\'accordo', 'ok', 'okay', 'bene', 'ora', 'adesso', 'subito'],
  },
  pt: {
    yes: ['sim', 'claro', 'claro que sim', 'com certeza', 'pode fazer', 'faça', 'faça isso', 'faz isso', 'pode mandar', 'pode enviar', 'envie', 'confirmo', 'confirmado'],
    no: ['não', 'não faça isso', 'não faz isso', 'não faça', 'melhor não', 'ainda não', 'agora não', 'pare', 'cancela', 'cancele', 'deixa', 'deixa pra lá', 'deixe', 'esquece', 'esqueça', 'de jeito nenhum'],
    beside: ['por favor', 'obrigado', 'obrigada', 'muito obrigado', 'muito obrigada', 'ok', 'okay', 'tá bom', 'está bem', 'tudo bem', 'bem', 'agora', 'agora mesmo'],
  },
  ja: {
    yes: ['はい', 'ええ', 'お願い', 'お願いします', 'やって', 'やってください', 'そうして', 'そうしてください', '進めて', '進めてください', '送って', '送ってください', '始めて', '始めてください', 'もちろん', 'もちろんです', 'どうぞ'],
    no: [
      'いいえ', 'いえ', 'いや', 'やめて', 'やめてください', 'だめ', 'ダメ', 'だめです', 'ダメです', 'ストップ', 'キャンセル', 'キャンセルして', 'キャンセルしてください', 'しないで', 'しないでください', 'まだ', 'まだです', '結構です', 'やめておきます',
      '違います', 'ちがいます',
    ],
    beside: ['ありがとう', 'ありがとうございます', '今', '今すぐ', 'では', 'じゃあ', 'うん', 'オッケー', 'オーケー', 'ok', '了解', '了解です'],
  },
  ko: {
    yes: ['네', '예', '응', '그래', '그래요', '부탁해', '부탁해요', '부탁합니다', '해 줘', '해줘', '해 주세요', '해주세요', '진행해', '진행해 줘', '진행해 주세요', '진행해주세요', '보내 줘', '보내 주세요', '물론', '물론이죠', '물론이지'],
    no: ['아니', '아니요', '아뇨', '아니오', '아니에요', '하지 마', '하지마', '하지 마세요', '하지마세요', '취소', '취소해', '취소해 줘', '취소해 주세요', '그만', '멈춰', '안 돼', '안돼', '안 돼요', '안돼요', '아직', '아직이요', '됐어', '됐어요', '됐습니다'],
    beside: ['고마워', '고마워요', '감사합니다', '좋아', '좋아요', '지금', '바로', '알겠어', '알겠습니다', '오케이', 'ok'],
  },
  zh: {
    yes: [
      '是', '是的', '对', '对的', '對', '對的', '好', '好的', '好啊', '可以', '行', '没问题', '沒問題', '当然', '當然', '当然可以', '當然可以', '做吧', '去做吧', '发吧', '發吧', '开始吧', '開始吧', '确认', '確認', '就这样', '就這樣', '就这么办', '就這麼辦',
      '没错', '沒錯',
    ],
    no: ['不', '不用', '不用了', '不要', '不行', '不可以', '不是', '不对', '不對', '不好', '别', '別', '别做', '別做', '不要做', '取消', '算了', '停', '停下', '先不要', '还不行', '還不行', '还没有', '還沒有'],
    beside: ['请', '請', '谢谢', '謝謝', '谢谢你', '謝謝你', '嗯', '现在', '現在', '马上', '馬上'],
  },
  hi: {
    yes: ['हाँ', 'हां', 'जी हाँ', 'जी हां', 'हाँ जी', 'हां जी', 'कर दो', 'कर दीजिए', 'करो', 'कीजिए', 'बिल्कुल', 'बिलकुल', 'ज़रूर', 'जरूर', 'भेज दो', 'भेज दीजिए', 'शुरू करो', 'शुरू कीजिए'],
    no: ['नहीं', 'जी नहीं', 'नही', 'मत करो', 'मत कीजिए', 'ना', 'न', 'रुको', 'रुकिए', 'रहने दो', 'रहने दीजिए', 'अभी नहीं', 'रद्द करो', 'रद्द कीजिए', 'बिल्कुल नहीं', 'बिलकुल नहीं'],
    beside: ['जी', 'कृपया', 'धन्यवाद', 'शुक्रिया', 'ठीक है', 'ओके', 'ok', 'अभी', 'प्लीज़', 'प्लीज'],
  },
}

/** Every phrase that counts in a language. A test looks that none is a yes somewhere and a no elsewhere. */
export const yesNoPhrases = (language: YesNoLanguage): Phrases => PHRASES[language]

/** Without spaces between its words. */
const DENSE: ReadonlySet<YesNoLanguage> = new Set(['ja', 'zh'])

/** Small letters, no accents and no signs, one space between words. The vowels of Hindi are signs too, and stay. */
export function plainWords(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
}

const phraseKey = (language: YesNoLanguage, phrase: string): string => (DENSE.has(language) ? plainWords(phrase).replaceAll(' ', '') : plainWords(phrase))
const patternOf = (keys: Iterable<string>): string => [...new Set(keys)].sort((a, b) => b.length - a.length).join('|')

function wholly(kind: 'yes' | 'no', languages: readonly YesNoLanguage[], text: string): boolean {
  const spaced = languages.filter((language) => !DENSE.has(language))
  const dense = languages.filter((language) => DENSE.has(language))
  const is = (own: readonly YesNoLanguage[], said: string, between: string): boolean => {
    if (own.length === 0) return false
    const main = patternOf(own.flatMap((language) => PHRASES[language][kind].map((phrase) => phraseKey(language, phrase))))
    const beside = patternOf(own.flatMap((language) => PHRASES[language].beside.map((phrase) => phraseKey(language, phrase))))
    const any = `(?:${main}|${beside})`
    // A few of them after each other, one of which is the yes or the no
    return new RegExp(`^(?:${any}${between}){0,5}(?:${main})(?:${between}${any}){0,5}$`, 'u').test(said)
  }
  return is(spaced, text, ' ') || is(dense, text.replaceAll(' ', ''), '')
}

export type YesNo = 'yes' | 'no' | 'unclear'

/**
 * `languages`: the one that was heard, the one of the talk and the one of the app. "Ya" is a yes in one language and "enough" in another, so nobody is taken at
 * a word of a language that has nothing to do with them.
 */
export function yesOrNo(text: string, languages: ReadonlyArray<string | null | undefined>): YesNo {
  const known = [...new Set(languages.filter(isYesNoLanguage))]
  const said = plainWords(text)
  if (!said || known.length === 0) return 'unclear'
  // Somebody who asks back, or who goes on thinking
  if (/[?？¿؟]|\.{2,}|…/u.test(text)) return 'unclear'
  const [isYes, isNo] = [wholly('yes', known, said), wholly('no', known, said)]
  return isYes === isNo ? 'unclear' : isYes ? 'yes' : 'no'
}
