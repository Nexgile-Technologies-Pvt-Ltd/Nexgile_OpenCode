/**
 * How people name a time that goes by today, such as "last month", "três meses atrás" and "지난 세 달", in the languages of the app and in Hindi, Arabic and Dutch. A number that counts all days for such a
 * question looks as right as any other, so each word that is missing here is a wrong number without a sentence about it (#2481). Browser-safe: no Node imports.
 */
const any = (...parts: readonly string[]): string => `(?:${parts.join('|')})`;
/** A whole word, in letters that have spaces between words. */
export const word = (pattern: string): string => String.raw`(?<![\p{L}\p{M}])${pattern}(?![\p{L}\p{M}])`;

/** "The last three months", "the last few weeks". */
const MANY = any(
  'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|eighteen|twenty|thirty|sixty|ninety|few|couple of', 'zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|vierzehn|dreißig|sechzig|neunzig|paar|beiden|wenigen',
  'deux|trois|quatre|cinq|sept|huit|neuf|dix|onze|douze|quinze|trente|soixante|quelques', 'dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|treinta|sesenta|noventa|poc[oa]s', 'due|tre|quattro|cinque|sei|sette|otto|nove|dieci|dodici|quindici|trenta|sessanta|novanta|poch[ei]',
  'dois|duas|três|quatro|sete|oito|dez|doze|trinta|sessenta|pouc[oa]s', 'twee|drie|vijf|zes|zeven|negen|tien|twaalf|dertig|paar',
  'दो|तीन|चार|पाँच|पांच|छह|छः|छ|सात|आठ|नौ|दस|ग्यारह|बारह|पंद्रह|पन्द्रह|तीस|साठ|नब्बे|कुछ', '(?:ال)?(?:ثلاثة|ثلاث|أربعة|أربع|خمسة|خمس|ستة|ست|سبعة|سبع|ثمانية|ثماني|تسعة|تسع|عشرة|عشر|ثلاثين|ستين|تسعين)',
);
const N = String.raw`(?:(?:\d+|${MANY}) )?`;
const ONE_OR_N = (one: string): string => String.raw`(?:\d+|${MANY}|${one}) `;
/** Chinese and Japanese write how many also with signs, and put nothing in between. */
const HAN = String.raw`(?:\d+|[一二两兩三四五六七八九十]{1,3}|[几幾数數半])`;
const HANGUL = String.raw`(?:\d+|[한두세네석넉몇일이삼사오육칠팔구십]{1,3}|다섯|여섯|일곱|여덟|아홉|열두?)`;

/** "This year" in every language of the app, and in Hindi, Arabic and Dutch. What stands before 度 is the year of a company, which begins in April for most in Japan. */
const THIS_YEAR = any(
  word('(?:this|(?:the )?current) (?:calendar )?year'), word('since the (?:beginning|start) of the year'), word('(?:diese|laufende|aktuelle)[nmrs]? (?:Kalender)?jahr(?:e?s)?'), word('(?:heuer|diesjährige[nmrs]?|seit Jahres(?:beginn|anfang))'),
  word("(?:cette année|l['’]année (?:en cours|actuelle|courante)|depuis le début de l['’]année)"), word('(?:este año|año (?:en curso|actual|corriente)|desde (?:el )?(?:principio|inicio|comienzo)s? del? año|(?:en lo )?que va del? año)'),
  word("(?:quest['’]anno|anno (?:in corso|corrente|attuale)|(?:da|dall['’])[ ]?inizio (?:dell['’])?anno)"), word('(?:[dn]?este ano|ano (?:em curso|corrente|atual|vigente)|desde o (?:início|começo) do ano)'), word('(?:dit|(?:het )?(?:lopende|huidige)) jaar'),
  '[今本当當]年(?!度)|年初(?:来|至今)', String.raw`올해|(?<!\p{L})금년|연초(?:부터| 이후)`,
  word('(?:(?:इस|चालू|वर्तमान|मौजूदा) (?:साल|वर्ष)|(?:साल|वर्ष) की शुरुआत से)'), word('(?:هذا العام|هذه السنة|(?:[وفبك]?ال|لل)(?:عام الحالي|عام الجاري|سنة الحالية|سنة الجارية)|منذ بداية (?:العام|السنة))'),
);
const THIS_MONTH = any(
  word('(?:this|(?:the )?current) month'), word('(?:diese|laufende|aktuelle)[nmrs]? Monat(?:e?s)?'), word('(?:ce mois|mois (?:en cours|actuel|courant))'), word('(?:este mes|mes (?:en curso|actual|corriente))'), word('(?:questo mese|mese (?:in corso|corrente|attuale))'),
  word('(?:[dn]?este mês|mês (?:em curso|corrente|atual|vigente))'), word('(?:deze|(?:de )?(?:lopende|huidige)) maand'), '[今本当當]月', '[这這][个個]?月', String.raw`이번\s?달|(?<!\p{L})(?:이달|당월)`, word('(?:इस|चालू|वर्तमान|मौजूदा) (?:महीने|माह)'),
  word('(?:هذا الشهر|(?:[وفبك]?ال|لل)شهر (?:الحالي|الجاري))'),
);
/** The year is in the first group. */
export const THIS_ONE = new RegExp(`(${THIS_YEAR})|${THIS_MONTH}`, 'iu');

const LATIN = {
  en: { unit: '(?:day|night|week(?:end)?|month|quarter|half[- ]year|year|season)s?', weekday: '(?:mon|tues|wednes|thurs|fri|satur|sun)day' },
  de: { unit: '(?:Tage?n?|Wochen?(?:ende[ns]?)?|(?:Kalender)?(?:monat|jahr|woche)(?:e?[sn]?)?|(?:Quartal|Halbjahr)(?:e?[sn]?)?|Saison)', weekday: '(?:Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonnabend|Sonntag)' },
  fr: { unit: '(?:jours?|semaines?|week-ends?|mois|trimestres?|semestres?|années?|ans?|saisons?)', weekday: '(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)' },
  es: { unit: '(?:días?|dias?|semanas?|fin de semana|mes(?:es)?|trimestres?|semestres?|años?|temporadas?)', weekday: '(?:lunes|martes|miércoles|jueves|viernes|sábado|domingo)' },
  it: { unit: '(?:giorn[oi]|settiman[ae]|mes[ei]|trimestr[ei]|semestr[ei]|ann[oi]|stagion[ei])', weekday: '(?:lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica)' },
  pt: { unit: '(?:dias?|semanas?|fim de semana|mês|meses|trimestres?|semestres?|anos?|temporadas?)', weekday: '(?:(?:segunda|terça|quarta|quinta|sexta)-feira|sábado|domingo)' },
  nl: { unit: '(?:dag(?:en)?|week(?:end)?|weken|maand(?:en)?|kwarta(?:al|len)|halfjaar|jaar|jaren|seizoen)', weekday: '(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)' },
} as const;
const [en, de, fr, es, it, pt, nl] = [LATIN.en, LATIN.de, LATIN.fr, LATIN.es, LATIN.it, LATIN.pt, LATIN.nl];
const HINDI = '(?:दिन(?:ों)?|सप्ताह(?:ों)?|हफ़?्त(?:ा|े|ों)|महीन(?:ा|े|ों)|माह|तिमाही|तिमाहियों|छमाही|साल(?:ों)?|वर्ष(?:ों)?)';
const ARABIC = { one: '(?:يوم|[أا]سبوع|شهر|ربع|نصف|عام|سنة|موسم)', many: '(?:[أا]يام|[أا]سابيع|[أا]شهر|شهور|أرباع|سنوات|سنين|[أا]عوام|يومين|أسبوعين|شهرين|عامين|سنتين|يوم[ًا]{0,2}|شهر[ًا]{0,2})', the: '(?:[وفبك]?ال|لل)', is: 'ال(?:ماضي|أخير|سابق|حالي|جاري|قادم|مقبل|تالي|منصرم|فائت)(?:ة|ين)?' } as const;

/** Days that go up to today, or that are not over yet: "this quarter", "the last 90 days". */
export const UP_TO_NOW = new RegExp(any(
  String.raw`\d`, word(MANY), THIS_YEAR, THIS_MONTH, word('(?:this|current)'), word('(?:diese|laufende|aktuelle)[nmrs]?'), word('(?:ces?|cette|en cours|actuel(?:le)?s?)'), word('(?:est[ea]|en curso|actual(?:es)?)'), word('(?:quest[oiae]|in corso|corrente|attuale)'), word('(?:[dn]?est[ea]s?|em curso|atual|atuais)'),
  word('(?:deze|dit|huidige|lopende)'), '[今本]|過去|直近|最近|[过過]去|近|[这這]', '이번|최근', word('(?:इस|चालू|वर्तमान|मौजूदा)'), word('(?:هذا|هذه|هذين)'), 'ال(?:حالي|جاري)', word('[yqm]td|[- ]to[- ]date'), word('(?:today|tomorrow)'),
), 'iu');
/** "Three months ago" has a number, and is over. */
export const AGO = new RegExp(any(word('ago|vor|il y a|hace|fa|há|atrás|geleden|पहले|قبل|منذ'), '[前전]$'), 'iu');

/** Each of them names a time in a question. */
export const A_TIME = new RegExp(any(
  String.raw`(?<!\d)(?:19|20)\d\d(?!\d)`, '二[〇零○][一二三四五六七八九〇零○]{2}年', '(?:令和|平成) ?(?:\\d+|元)年', THIS_YEAR, THIS_MONTH,
  word(`(?!next day(?!s))(?:last|this|past|previous|preceding|current|next|coming|upcoming) ${N}(?:${en.unit}|${en.weekday})`), word(`${ONE_OR_N('an?|one')}${en.unit} ago`), word('(?:an?|one) (?:year|quarter|month|week) (?:earlier|before)(?=\\s*(?:[?.!,]|$))'), word(`(?:on|since|until|by) ${en.weekday}`), word('(?:the )?day (?:before yesterday|after tomorrow)'), word('yesterday|tomorrow'), word('[yqm]td|(?:year|quarter|month)[- ]to[- ]date'),
  word(`(?!nächste[nrs]? tag(?!e))(?:(?:vor)?letzte|diese|vorige|vergangene|laufende|aktuelle|(?:über)?nächste|kommende)[nmrs]? ${N}(?:${de.unit}|${de.weekday})`), word(`vor ${ONE_OR_N('eine[mnr]')}${de.unit}`), word(`(?:am|seit|bis|ab) ${de.weekday}`), word('Vor(?:jahr(?:e?s)?|monat(?:e?s)?|woche|quartal(?:e?s)?)|(?:vor)?gestern|(?:über|(?<!(?:am|jeden|guten) ))morgen|(?:letzt|vor)jährige[nmrs]?|Jahres(?:beginn|anfang)'),
  word(`(?:derni(?:er|ère)s?|ces?|cette|prochaine?s?) ${N}${fr.unit}`), word(`(?:${fr.unit}|${fr.weekday}) (?:derni(?:er|ère)s?|passée?s?|précédente?s?|prochaine?s?|en cours|actuel(?:le)?s?)`), word(`il y a ${ONE_OR_N('une?')}${fr.unit}`), word(`depuis ${fr.weekday}`), word('(?:avant-)?hier|(?:après-)?demain'),
  word(`(?:últim[oa]s?|pasad[oa]s?|est[ea]|próxim[oa]s?) ${N}(?:${es.unit}|${es.weekday})`), word(`(?:${es.unit}|${es.weekday}) (?:pasad[oa]s?|anterior(?:es)?|en curso|actual(?:es)?|próxim[oa]s?|que vienen?)`), word(`hace ${ONE_OR_N('una?')}${es.unit}`), word('(?:ante)?ayer|(?<!(?:la|por) )mañana'),
  word(`(?:ultim[oiae]|scors[oiae]|quest[oiae]|passat[oiae]|prossim[oiae]) ${N}(?:${it.unit}|${it.weekday})`), word(`(?:${it.unit}|${it.weekday}) (?:scors[oaie]|passat[oaie]|precedent[ei]|in corso|corrente|attuale|prossim[oaie])`), word(`${ONE_OR_N('una?')}${it.unit} fa`), word("(?:l['’]altro )?ieri|(?:dopo)?domani"),
  word(`(?:últim[oa]s?|passad[oa]s?|[dn]?est[ea]s?|próxim[oa]s?) ${N}(?:${pt.unit}|${pt.weekday})`), word(`(?:${pt.unit}|${pt.weekday}) (?:passad[oa]s?|anterior(?:es)?|em curso|corrente|atual|atuais|que vem)`), word(`(?:há ${ONE_OR_N('uma?')}${pt.unit}|${ONE_OR_N('uma?')}${pt.unit} atrás)`), word('(?:ante)?ontem|amanhã'),
  word(`(?:afgelopen|vorige?|laatste|deze|dit|komende?|volgende?|huidige|lopende) ${N}(?:${nl.unit}|${nl.weekday})`), word(`${ONE_OR_N('een')}${nl.unit} geleden`), word('(?:eer)?gisteren|overmorgen'),
  '[今本当]年度|おととい|おととし|昨年|一昨年|去年|来年|再来年|先々?[月週]|今週|来[月週]|再来[月週]|一?昨日|明日|前(?:年(?!度)|月|週|日)|翌(?:年(?!度)|月|週|日(?!配|便|着|出荷))|(?:前|今|来|翌|先|直近の?)四半期|[上下]半期',
  `(?:過去|直近|最近|この|ここ|今後|向こう)[の ]?${HAN} ?(?:日|週|[かカヶケヵ箇]月|四半期|年)`, `(?<!第)${HAN} ?(?:日|週間?|[かカヶケヵ箇]月|年)前`,
  `上{1,2}[个個]?月|上{1,2}[个個]?(?:[周週]|星期|[礼禮]拜)|(?:本|[这這][个個]?)(?:[周週]|星期|[礼禮]拜)|下{1,2}[个個]?(?:[周週]|星期|[礼禮]拜|月)|昨天|前天|明天|后天|後天|(?:上一?[个個]?|本|[这這][个個]?|下一?[个個]?)季度?|上一?年(?!度)|前年|明年|[上下]半年`,
  `(?:[过過]去|最近|近|未[来來]|今[后後]|接下[来來])的? ?${HAN} ?(?:天|日|[周週]|[个個]?(?:星期|[礼禮]拜)|[个個]?季度|[个個]月|年)`, `${HAN} ?(?:天|[周週]|[个個]?(?:星期|[礼禮]拜)|[个個]月|年)(?:之)?前`,
  String.raw`재?작년|지난해|전년|내년|(?:지난|저번|최근|이번|다음|향후)\s?(?:(?:${HANGUL}\s?)?(?:달(?!러)|주(?![문소요인식력행제유최방택차민])|분기|반기|해(?![외당결지상약운]))|${HANGUL}\s?(?:일|개월|년)|[월화수목금토일]요일)(?!\s?전)|(?<!\p{L})(?:어제|그저께|그제|내일|모레|전월|전분기|익월)|[상하]반기|${HANGUL}\s?(?:일|주일?|개월|달|년)\s?전(?!체)`,
  word(`(?:पिछल[ेीा]|बीत[ेीा]|गत|इस|अगल[ेीा]|आने वाल[ेी]|आगामी|चालू|वर्तमान|मौजूदा) ${N}(?:${HINDI}|(?:सोम|मंगल|बुध|गुरु|शुक्र|शनि|रवि)वार)`), word(`${ONE_OR_N('एक')}${HINDI} पहले`), word('कल|परसों'),
  word(`${ARABIC.the}${ARABIC.one} ${ARABIC.is}`), word(`(?:${ARABIC.the}ـ? ?${N})?(?:ال)?${ARABIC.many}(?: ${MANY}| (?:الـ? ?)?\\d+)? ${ARABIC.is}`), word(`[وفبكل]?[آا]خر ${N}(?:${ARABIC.one}|${ARABIC.many})`), word(`(?:هذا|هذه|هذين) ال(?:${ARABIC.one.slice(3, -1).replace('يوم|', '')})`), word(`(?:قبل|منذ) ${N}(?:${ARABIC.one}|${ARABIC.many})`),
  word('منذ بداية الشهر'), word('(?:أمس|امس|البارحة|غد[ًا]{0,2})'), word('يوم (?:الاثنين|الإثنين|الثلاثاء|الأربعاء|الخميس|الجمعة|السبت|الأحد)'),
), 'iu');
