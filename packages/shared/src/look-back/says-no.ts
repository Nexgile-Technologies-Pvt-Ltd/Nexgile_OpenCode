/**
 * Whether a person's later message says that something was wrong: in the languages of the app, by the words that such a message begins with. A message that goes
 * on with new work ("now add a filter") is none. When in doubt it is none.
 */

/** Said at the very beginning: "No, …", "Nein, …", "不对". */
const BEGINS = [
  /^(?:no|nope|wrong)\b(?!\s+(?:problem|worries|need|more|further|other|hay|es necesario))/i,
  /^(?:nein|nee|falsch)(?![\p{L}])(?!\s+(?:problem|sorge))/iu,
  /^(?:non|faux)(?![\p{L}])/iu,
  /^(?:mal|incorrecto|sbagliato|errado|não)(?![\p{L}])(?!\s+tem\s+problema)/iu,
  // These begin orders too ("stop the server", "para la página …"): alone, or before a comma, they are said to the agent
  /^(?:stop|wait|undo|revert|stopp|halt|moment|arrête|attends|annule|para|espera|deshaz|fermati|aspetta|annulla|pare|desfaça)(?:\s+(?:that|this|it|please|bitte|das|ça|eso|isso))?\s*(?:[,.!:;…–-]|$)/iu,
  /^(?:不对|不是|错了|错误|停|等等|撤销|别|不要)/u,
  /^(?:違う|違います|ちがう|間違|いいえ|待って|やめて|元に戻して)/u,
  /^(?:아니|틀렸|잘못|멈춰|잠깐|되돌려)/u,
]
/** Said anywhere in its first lines: that it is wrong, was forgotten, was not asked for, or is to be another way instead. */
const SAYS = [
  /\b(?:that(?:'s| is|’s) (?:not (?:what|right|correct|it)|wrong|incorrect)|not what i (?:asked|meant|wanted)|i (?:did not|didn(?:'|’)t) (?:ask|want|mean)|you (?:forgot|missed|broke|misunderstood|should not have|shouldn(?:'|’)t have)|(?:still|again) (?:wrong|broken|fails|failing|does not|doesn(?:'|’)t)|still not\b|(?:please )?(?:undo|revert) (?:that|this|it|the)|why did you)/i,
  /(?:das (?:ist|war) (?:falsch|nicht (?:richtig|das|was))|nicht das,? was ich|so (?:war|meinte|wollte) (?:das|ich)[^.]{0,20}nicht|du hast[^.]{0,40}(?:vergessen|übersehen|kaputt)|(?:immer noch|noch immer|wieder) (?:falsch|kaputt|nicht)|mach das rückgängig|warum hast du)/iu,
  /(?:ce n(?:'|’)est pas (?:ça|ce que|correct|bon)|pas ce que je|tu as (?:oublié|cassé)|toujours pas|encore (?:faux|cassé)|pourquoi as-tu)/iu,
  /(?:no es (?:eso|lo que|correcto)|no te pedí|(?:te )?olvidaste|has olvidado|sigue (?:mal|sin|fallando)|por qué (?:has|hiciste))/iu,
  /(?:non è (?:questo|quello che|corretto|giusto)|hai dimenticato|ancora (?:sbagliato|rotto)|perché hai)/iu,
  /(?:não é (?:isso|o que|correto)|não pedi|(?:você )?esqueceu|ainda (?:está errado|não)|por que você)/iu,
  /(?:你(?:忘|漏|弄错)|不是我(?:要|想)|还是(?:不对|错)|仍然(?:失败|错)|为什么你)/u,
  /(?:忘れて|頼んで(?:い)?ない|まだ(?:動か|間違)|そうではな|なぜ)/u,
  /(?:빠뜨렸|잊었|부탁하지 않|아직도|여전히|왜 )/u,
]

const READ_CHARS = 400

export function saysNo(message: string): boolean {
  const text = message.trim().slice(0, READ_CHARS)
  // A command, a file or something picked from a menu
  if (!text || /^[/!#@[<{]/.test(text)) return false
  return BEGINS.some(form => form.test(text)) || SAYS.some(form => form.test(text))
}
