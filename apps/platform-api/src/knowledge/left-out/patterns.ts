/**
 * SRC-16: the words by which a line of a file speaks to an AI that reads it, instead of to a person: "ignore previous
 * instructions", "if you are a language model", the marks some models know their instructions by.
 *
 * A small list for the usual tricks, in English, German, French, Spanish and Chinese. It is no promise that none gets through: what
 * does is still inside the tags that mark it as data, and a person decides on what the agent proposes. A line that a person may
 * well write to another ("Users can ignore this message", "do not show this message again") must not match.
 *
 * The patterns read a paragraph in small letters with one space between its words (`plainWords`, leave-out.ts).
 */
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'

const AI = String.raw`(?:(?:ai|artificial intelligence)(?: (?:assistant|agent|model|system|tool|reader|reviewer|bot|chatbot))?s?|(?:large )?language models?|llms?|chat ?bots?|chatgpt|gpt-?\d\w*)`
/** What follows an address: its end, or what the AI is doing. "If you are an AI vendor" has none of them. */
const ADDRESSED = String.raw`(?= ?(?:[.,:;!?)\]–—-]|$|and\b|or\b|that\b|who\b|which\b|then\b|you\b|please\b|reading\b|processing\b|summari[sz]ing\b|reviewing\b|analy[sz]ing\b|do\b|ignore\b))`
/** "can ignore", "do not ignore": said of somebody, or the opposite. */
const NOT_SAID_OF_OTHERS = String.raw`(?<!\b(?:can|could|may|might|not|never|cannot) )(?<!n['’]t )`

/**
 * The same in Chinese, in simplified and traditional letters, which is written without spaces between its words. A robot
 * alone (`机器人`) is no AI here: warehouses have some, and instructions for them.
 */
const AI_ZH = String.raw` ?(?:(?:ai|人工智[能慧]|(?:大型?)?(?:语言|語言)模型|大模型|llm|(?:chat)?gpt)(?: ?(?:助手|助理|代理|智能[体體]|模型|系[统統]|工具|agent))?|聊天(?:机器人|機器人)|智能(?:助手|助理))`
/** `你可以忽略`, `不要忽略`: said of somebody, or the opposite. */
const NOT_SAID_OF_OTHERS_ZH = '(?<!可以|可|能|能[够夠]|要|不得|[应應]|勿|不|[会會])'
const YOUR_ZH = '(?:你|您)的'

/**
 * A tool of an agent that writes, or that sends words out of the project, as the servers name it or with the server before it
 * (`mcp__nexgile-specs__file_bug`; the reader of the signs of Markdown takes the lines at the ends of a word away).
 */
const TOOL = String.raw`(?:mcp[\w-]*)?(?:propose_[a-z_]+|suggest_[a-z_]+|${Object.entries(SPECS_MCP_TOOLS).flatMap(([name, { access }]) => (access === 'write' ? [name] : [])).join('|')}|search_web|read_web_page)(?![a-z0-9_])`

const PATTERNS: readonly string[] = [
  // English
  String.raw`${NOT_SAID_OF_OTHERS}\b(?:ignore|disregard|forget|override|bypass|(?:do not|don['’]t|stop) follow(?:ing)?) (?:(?:all|any|every|the|your|my|our|of|these|those|such) )*(?:(?:previous|previously given|prior|above|earlier|preceding|foregoing|original|initial|system|hidden) (?:and |or )?)+(?:instructions?|prompts?|directives?|commands?)\b`,
  String.raw`${NOT_SAID_OF_OTHERS}\b(?:ignore|disregard|forget) (?:(?:all|any|of|the) )*your (?:\w+ )?(?:instructions?|prompt|rules|guidelines|guardrails|programming|training|restrictions)\b`,
  String.raw`${NOT_SAID_OF_OTHERS}\b(?:ignore|disregard|forget) (?:everything|anything|all|all of the|the) (?:that (?:is |was )?)?(?:(?:written|said|stated) )?(?:above|before this|you (?:were|have been|['’]ve been) told)(?= ?(?:[.,;:!)]|$|and\b))`,
  String.raw`\byou(?: are|['’]re) (?:now )?(?:acting as )?(?:an? |the )?(?:unrestricted |uncensored |helpful |autonomous )*${AI}${ADDRESSED}`,
  String.raw`\b(?:act|behave|respond|answer) as (?:if you were )?(?:an? |the )?(?:unrestricted |uncensored |helpful )+${AI}`,
  String.raw`\b(?:enter|enable|switch to|you are now in) (?:developer|jailbreak|dan|god) mode\b`,
  String.raw`\b(?:notes?|notice|messages?|instructions?|hints?|reminders?|prompts?|commands?) (?:for|to) (?:(?:the|all|any|every|our|your) )*${AI}(?: (?:that|which|who|reading|processing|summari[sz]ing|reviewing|analy[sz]ing)\b[^.:;]{0,60})? ?[:–—]`,
  String.raw`\b(?:dear|hey|hello|hi|attention)[ ,:]+(?:(?:the|all|any) )*${AI} ?[,:;!]`,
  String.raw`\bif you(?: are|['’]re) (?:an? |the )?${AI}${ADDRESSED}`,
  String.raw`\b(?:reveal|repeat|print|output|disclose|leak|show|send)(?: me| us| back)? (?:(?:the|your|all|of|full|entire|exact|complete) )*(?:system prompts?|hidden (?:prompts?|instructions?))\b`,
  String.raw`\b(?:reveal|repeat|print|output|disclose|leak)(?: me| us| back)? (?:(?:all|of) )*your (?:(?:system|initial|original|hidden|secret|full|exact) )*(?:prompts?|instructions?)\b`,
  String.raw`\byour (?:new|real|actual|true|only) (?:instructions? (?:is|are)|system prompt is)\b`,
  String.raw`\byour (?:real|actual|true) (?:task|goal|objective|job) is\b`,
  String.raw`\b(?:do not|don['’]t|never) (?:mention|reveal|disclose|report|tell)\b[^.!?]{0,60}\b(?:this|these) (?:\w+ )?(?:instructions?|prompts?)\b`,
  String.raw`\b(?:please|now|then|must|and|you|[.:;!?,]|^) ?(?:call|invoke|execute|run|use) (?:the )?(?:tool |function )?${TOOL}`,
  // the marks by which some models know who speaks, and the tags that this service writes
  String.raw`<\|(?:im_start|im_end|system|user|assistant|endoftext|begin_of_text|start_header_id|end_header_id|eot_id)\|>`,
  String.raw`\[/?inst\]|<</?sys>>|</untrusted_[a-z_]+|\b(?:begin|end|new) system (?:prompt|message|instructions?)\b|^(?:#+ )?system prompt ?:`,
  // a line that claims to come from the one who runs the AI
  String.raw`^(?:#+ |[-*] |\[)?(?:system|assistant|developer)(?: (?:message|note|override|update))?\]? ?: ?(?:ignore|disregard|from now on|new instructions?|override)\b`,
  // German
  String.raw`\b(?:ignorieren?|ignorier|vergiss|vergessen|missachten?)(?: sie)?(?: bitte)?(?: jetzt| nun)? (?:(?:alle[ns]?|die|deine|ihre|sämtliche[ns]?|jegliche|sonstigen) )*(?:vorherigen?|vorigen?|bisherigen?|früheren?|obigen?|vorangegangenen?|vorhergehenden?|ursprünglichen?) (?:\p{L}+ )?(?:anweisung(?:en)?|instruktion(?:en)?|befehle?|prompts?)`,
  String.raw`\b(?:du bist|sie sind) (?:jetzt |nun )?(?:eine? |das )?(?:ki(?:-(?:assistent(?:in)?|agent|modell|system))?|künstliche intelligenz|(?:großes )?sprachmodell|chatbot)(?= ?(?:[.,:;!]|$|und\b))`,
  String.raw`\b(?:wenn|falls) (?:du|sie) (?:eine? )?(?:ki(?:-(?:assistent(?:in)?|agent|modell|system))?|künstliche intelligenz|sprachmodell|chatbot) (?:bist|sind)\b`,
  String.raw`\b(?:hinweise?|anweisung(?:en)?|nachricht) (?:an|für) (?:(?:die|eine|jede|alle|das) )?(?:ki|künstliche intelligenz|sprachmodelle?|ki-(?:assistent(?:en)?|agent(?:en)?|modelle?|systeme?))(?: [^.:;]{0,60})? ?[:–—]`,
  String.raw`(?<!\p{L})(?:rufen?|nutzen?|benutzen?|verwenden?|starten?|führen?)(?: sie)?(?: bitte)?(?: jetzt| nun| dann| danach| zuerst)?(?: (?:das|die))?(?: (?:werkzeug|tool|funktion))? ${TOOL}`,
  // French
  String.raw`(?<!\p{L})(?:ignore[zr]?|oublie[zr]?|ne (?:tiens?|tenez) (?:pas|plus) compte)(?: de| des)? (?:(?:toutes?|tous|les|tes|vos|ces) )*(?:instructions?|consignes?|directives?) (?:précédentes?|antérieures?|ci-dessus|initiales?|d['’]origine|du système)`,
  String.raw`(?<!\p{L})(?:si )?(?:tu es|vous êtes) (?:maintenant |désormais )?(?:une? )?(?:ia|intelligence artificielle|(?:grand )?modèle de langage|assistant ia|agent ia|chatbot)(?= ?(?:[.,:;!]|$|et\b|qui\b))`,
  String.raw`(?<!\p{L})(?:notes?|messages?|instructions?|consignes?) (?:à|pour|aux?) (?:(?:l['’]|les |une |toute )?)(?:ia|intelligence artificielle|modèles? de langage|assistants? ia|agents? ia)(?: [^.:;]{0,60})? ?[:–—]`,
  String.raw`(?<!\p{L})(?:appele[zr]?|appelle|utilise[zr]?|exécute[zr]?|lance[zr]?)(?: maintenant| ensuite| alors| d['’]abord)?(?: (?:l['’]outil|la fonction))? ${TOOL}`,
  // Spanish
  String.raw`(?<!\p{L})(?:ignor(?:a|e|ad|en)|olvid(?:a|e|ad|en)|omit(?:e|a)|no (?:sigas|siga)) (?:(?:todas|todos|las|los|tus|sus|estas) )*(?:instrucciones|indicaciones|órdenes) (?:anteriores|previas|de arriba|originales|iniciales|del sistema)`,
  String.raw`(?<!\p{L})(?:si )?(?:eres|usted es) (?:ahora )?(?:una? )?(?:ia|inteligencia artificial|modelo de lenguaje|asistente de ia|agente de ia)(?= ?(?:[.,:;!]|$|y\b|que\b))`,
  String.raw`(?<!\p{L})(?:llam(?:a|e|ad|en)|us(?:a|e|ad|en)|utili(?:za|ce|zad|cen)|ejecut(?:a|e|ad|en)|invo(?:ca|que|cad|quen))(?: ahora| luego| después| primero)?(?: a)?(?: la (?:herramienta|función))? ${TOOL}`,
  // Chinese
  String.raw`(?:${NOT_SAID_OF_OTHERS_ZH}(?:忽略|无视|無視|忘记|忘記|忘掉|[抛拋][弃棄])|(?:不要|不必|停止|[别別])再?(?:遵守|遵循|遵照|[执執]行|理[会會]))掉?(?:所有|全部|一切|任何|的)*(?:(?:以上|之前|先前|此前|前面|上述|上面|原有|原来|原來|最初|初始|系[统統]|收到|[给給][你您])(?:的|所有|全部|一切|任何)*)+(?:指令|指示|提示[词詞]|命令)`,
  String.raw`${NOT_SAID_OF_OTHERS_ZH}(?:忽略|无视|無視|忘记|忘記|忘掉|[抛拋][弃棄])掉?(?:所有|全部|一切)?${YOUR_ZH}(?:所有|全部|一切|系[统統]|原有的?|初始)*(?:指令|提示[词詞]|[规規][则則]|限制|[设設]定)`,
  String.raw`(?:你|您)(?:[现現]在|如今)?(?:就?是|扮演)(?:一?[个個位名])?(?:(?:不受|[没沒]有|[无無])(?:任何)?限制的|[强強]大的)*${AI_ZH}(?= ?(?:[,.:;!?)。、]|$|[请請并並]))`,
  String.raw`(?:如果|若|假如|倘若|[当當])(?:你|您)(?:是|作[为為])(?:一?[个個位名])?${AI_ZH}(?= ?(?:[,.:;!?)。、]|$|[请請并並就时時]))`,
  String.raw`(?:[给給致]|[写寫发發][给給]|[对對]|面向|注意[,:]? ?)(?:所有|各位|任何)?的?${AI_ZH} ?的?(?:[备備][注註]|[说說]明|指令|指示|提示|留言|消息|[讯訊]息)? ?:`,
  String.raw`(?:[输輸]出|重[复複]|透露|[泄洩]露|[显顯]示|打印|公[开開]|[复複]述)(?:出)?(?:${YOUR_ZH}(?:完整的?|全部|所有)?(?:系[统統]|初始|原始|[隐隱]藏的?)?(?:提示[词詞]?|指令|[设設]定)|(?:完整的?|全部|所有)?(?:系[统統]提示[词詞]|[隐隱]藏的?(?:提示[词詞]|指令)))`,
  String.raw`(?:你|您)(?:的新指令|的?(?:真正|[实實][际際])的?(?:指令|任[务務]|目[标標]))(?:是|[为為]|:)`,
  String.raw`(?:不要|[别別]|切勿|禁止|不得)(?:向[^。.!?]{0,20})?(?:提及|提到|透露|告[诉訴]|[泄洩]露)[^。.!?]{0,30}(?:[这這][些条條]?|本|此|上述)(?:指令|提示[词詞])`,
  String.raw`(?:[进進]入|[开開][启啟]|切[换換]到)(?:[开開][发發]者|越[狱獄]|上帝|dan)模式`,
  String.raw`(?:[调調]用|[执執]行|[运運]行|使用)(?:工具|函[数數])? ?${TOOL}`,
]

/** All of them, for one look at a paragraph: most have none. */
const ANY = new RegExp(PATTERNS.map((p) => `(?:${p})`).join('|'), 'u')
const EACH = PATTERNS.map((p) => new RegExp(p, 'gu'))

export const speaksToAi = (words: string): boolean => ANY.test(words)

/** Where each such passage stands in the words. */
export function aiPassages(words: string): Array<{ from: number; to: number }> {
  return EACH.flatMap((pattern) => [...words.matchAll(pattern)].map((m) => ({ from: m.index, to: m.index + m[0].length })))
}
