/**
 * The words by which a sentence asks for something, in the languages Specs is written in: English, German, French, Spanish,
 * Portuguese and Chinese (and the plain forms of Japanese). What must be is said with a verb (`must`, `ist vorzulegen`), with a
 * word that forbids (`prohibited`, `non autorisé`), or as what the supplier will do (`le titulaire remettra`).
 *
 * The rules mark places for a person or the agent to look at, they decide nothing: a sentence marked for nothing costs a look, a
 * demand that nobody sees may cost the contract. What need not be (`is not required`) asks for nothing.
 */
const raw = String.raw;
const word = (...alternatives: string[]) => new RegExp(raw`(?<![\p{L}\p{N}])(?:${alternatives.join('|')})(?![\p{L}\p{N}])`, 'iu');

/** One sign of a clause: a full stop ends it, but not the one of `1. März` or `z. B.`, and a colon does, but not the one of `12:00`. */
const IN_CLAUSE = raw`(?:[^.;:!?\n]|[.:](?!\s)|(?<=(?<![\p{L}\d])[\p{L}\d]{1,2})\.)`;
const some = (n: number) => `${IN_CLAUSE}{0,${n}}?`;

/** What the supplier or the system will do. "Will" of anything else is no demand, and neither is `pourra` (may). */
const WILL = [
  '(?:supplier|contractor|provider|vendor|bidder|tenderer|system|solution|software|application|platform|product|service)s? (?:will|agrees?|undertakes?|commits?|guarantees?|ensures?|warrants?)',
  raw`(?:titulaire|prestataire|fournisseur|candidat|soumissionnaire|entreprise|offre|candidature|délai|système|solution|logiciel|application|plateforme)s? (?:ne |n['’])?(?!pour)\p{L}+(?:ra|ront)`,
  raw`(?:adjudicatario|contratista|licitador|proveedor|empresa|oferta|propuesta|plazo|sistema|solución|soluciones|aplicación|aplicaciones|plataforma)(?:e?s)? (?:no )?(?!podr)\p{L}+rán?`,
  raw`(?:adjudicatário|contratad[oa]|concorrente|licitante|fornecedor|empresa|proposta|prazo|sistema|solução|aplicação|plataforma)(?:e?s)? (?:não )?(?!poder)\p{L}+(?:rá|rão)`,
];

/** The verbs that German writes with their `zu` inside: `bereitzustellen`, `einzureichen`. */
const ZU_INSIDE = raw`(?:ab|an|auf|aus|bei|bereit|dar|durch|ein|fern|fest|frei|geheim|heraus|herein|hervor|hin|hinter|hinzu|klar|mit|nach|nieder|offen|sicher|statt|teil|um|unter|vor|vorweg|wahr|weg|weiter|wieder|zurück|zusammen|zu)zu\p{Ll}{2,20}n`;
/** `zu` and a verb; not `zu den üblichen Zeiten` and not `zu hohen Kosten`. */
const ZU_VERB = raw`zu (?!(?:den|denen|einen|ihren|seinen|allen|diesen|jenen|unseren|keinen|vielen|beiden|weiteren|anderen|folgenden) )(?:\p{Ll}{2,30}(?:en|ern|eln)|tun|sein)(?!\p{L})(?! \p{Lu})`;
/** After these words `zu` says what is possible, easy or planned: `Es ist möglich, Daten zu lesen`. */
const FREE_TO = raw` (?:(?:möglich|bereit|geplant|beabsichtigt|sinnvoll|erlaubt|gestattet|berechtigt|befugt|wünschenswert|empfohlen|es|vor|Ziel|Zweck|Aufgabe|Absicht|Lage),|(?:einfach|leicht|gut|schwer|schwierig|um)(?!\p{L}))`;
/** `ist bis zum 1. März bereitzustellen`, `hat den Bericht zu liefern`. */
const TO_DO = raw`(?:ist|sind|hat|haben)(?!\p{L})(?:(?!${FREE_TO})${IN_CLAUSE}){0,200}?(?<!\p{L})(?:${ZU_INSIDE}|${ZU_VERB})`;

const MUST = word(
  ...WILL,
  // English
  'must|shall|(?:is|are|be) required(?! by)|(?:has|have|needs?) to|(?:is|are) (?:to be|expected to|requested to|obliged to|obligated to|responsible for|essential|necessary|indispensable)',
  raw`mandatory|compulsory|imperative|may not|(?:no|only) (?:[\p{L}-]+ ){1,5}may|prohibited|forbidden|(?:not|never) (?:be )?(?:permitted|allowed)|(?:is|are|be|will) never|under no circumstances|in no case|at no time`,
  'requires? (?:prior|written|approval|permission|the (?:prior|written|approval|consent))|no later than|at the latest|at least|at most|no more than|will be (?:rejected|excluded)',
  // German
  raw`muss|muß|müssen|(?:darf|dürfen)(?!\p{L})${some(120)}(?<!\p{L})(?:nicht|kein\p{L}*|nur|ausschließlich|höchstens|maximal)|${TO_DO}`,
  raw`verpflichtet|zwingend|unzulässig|untersagt|verboten|(?:nicht|nur)(?!\p{L})${some(60)}(?<!\p{L})(?:zulässig|gestattet|erlaubt)|niemals|zu keine[mr] (?:Zeitpunkt|Zeit)|spätestens|mindestens|Mindestanforderung(?:en)?|garantiert|führ(?:t|en) zum Ausschluss|Auftraggeber(?:in)? (?:erwartet|verlangt|fordert)`,
  raw`(?:ist|sind|wird|werden)(?: \p{L}+){0,4} (?:erforderlich|notwendig|vorgeschrieben|gefordert|verlangt|vorausgesetzt|erwartet)|(?:stellt|stellen)(?!\p{L})${some(80)}(?<!\p{L})sicher|(?:trägt|tragen)(?!\p{L})${some(40)}(?<!\p{L})Sorge`,
  // French
  raw`doit|doivent|devra|devront|obligatoires?|obligatoirement|impérati(?:fs?|ves?|vement)|il (?:faut|faudra)|il (?:convient|conviendra) (?:de|que)|il (?:convient|conviendra) (?:d|qu)(?=['’])|il y a lieu de|il est (?:exigé|interdit|requis)`,
  raw`(?:ne |n['’])(?:peut|peuvent|pourra|pourront|saurait|sauraient)|(?:pas|jamais) (?:autorisée?s?|admise?s?|permise?s?)|(?:est|sont|sera|seront) jamais|interdite?s?|prohibée?s?|soumise?s? à|au plus tard|au moins|au (?:minimum|maximum)|s['’]assure(?:nt|ra|ront)?|garanti(?:t|ssent|ra|ront)`,
  raw`s['’]engage(?:nt|ra|ront)?|veille(?:nt|ra|ront)? à|(?:est|sont|sera|seront) (?:tenue?s?|obligée?s?|exigée?s?|requise?s?|imposée?s?|nécessaires?)|(?:est|sont|sera|seront) à \p{L}+(?:er|ir|oir|ettre|aire|ire|endre)`,
  raw`(?:sera|seront) (?!(?:attribu|notifi|publi|communiqu|inform|examin|analys|jug|not|évalu|appréci|souhait|recommand)é)\p{L}+(?:é|i|u|it|is)e?s?`,
  // Spanish
  'debe|deben|deberá|deberán|(?:tienen?|tendrá|tendrán|habrá|hay) que|(?:ha|han|habrá|habrán) de|obligatori[oa]s?|obligatoriamente|obligad[oa]s? a|prohibid[oa]s?|prohíben?|requerirán?|a más tardar|al menos|como (?:mínimo|máximo)|garantizar(?:á|án)',
  raw`no (?:puede|pueden|podrá|podrán|se permiten?|se permitirán?|se admiten?|se admitirán?|está permitid[oa]|están permitid[oa]s)|nunca (?:se|puede|pueden|podrá|podrán)|(?:es|son|será|serán) (?:necesari[oa]s?|imprescindibles?|precis[oa]s?|exigibles?)`,
  raw`se (?:comprometen?|obligan?|exigen?|requieren?)|se (?!(?:valor|public|adjudic|notific|comunic|evalu|inform)ar)\p{L}+(?:ará|erá|irá|drá)n?`,
  // Portuguese
  'deve|devem|deverá|deverão|(?:tem|têm|terá|terão|há) (?:de|que)|obrigatóri[oa]s?|obrigatoriamente|obrigad[oa]s? a|proibid[oa]s?|vedad[oa]s?|o mais tardar|pelo menos|no (?:mínimo|máximo)|garantir(?:á|ão)|nunca (?:pode|podem|poderá|poderão|é|são|será|serão)',
  '(?:não|nunca) (?:pode|podem|poderá|poderão|é permitid[oa]|são permitid[oa]s)|(?:compromete|comprometem|obriga|obrigam|exige|exigem)-se|se (?:compromete|comprometem|obriga|obrigam)',
  raw`(?:é|são|será|serão) (?:necessári[oa]s?|imprescindíve(?:l|is)|indispensáve(?:l|is)|exigid[oa]s?)|(?:será|serão) (?!(?:adjudic|avali|public|notific|comunic|inform|recomend|valoriz)ad)\p{L}+[ai]d[oa]s?`,
);
const SHOULD = word(
  'should|recommended|desirable|ideally|preferabl[ey]|preferred|advisable|encouraged to|(?:would|will) be (?:welcome|appreciated|an advantage|a plus)|nice to have',
  'soll|sollen|sollte|sollten|wünschenswert|erwünscht|gewünscht|idealerweise|empfohlen|empfiehlt|empfehlen|bevorzugt|möglichst|nach Möglichkeit|von Vorteil',
  'devrait|devraient|souhaitables?|souhaitée?s?|recommandée?s?|recommande|appréciée?s?|idéalement|de préférence|serai(?:t|ent) un plus|conseillée?s?',
  'debería|deberían|recomendables?|recomendad[oa]s?|recomiendan?|deseables?|aconsejables?|preferiblemente|preferentemente|idealmente|se valorarán?|convendría',
  'deveria|deveriam|recomendáve(?:l|is)|recomendad[oa]s?|recomenda(?:-se|m-se)|desejáve(?:l|is)|aconselháve(?:l|is)|preferencialmente|de preferência|idealmente|convém',
);

/** What need not be. */
const NEED_NOT = new RegExp(
  word(
    raw`(?:not|n['’]t) (?:have to|need to|(?:be )?(?:\p{L}+ )?(?:required|mandatory|necessary|compulsory|obliged|obligated|expected))|need not`,
    raw`(?:muss|müssen)(?: \p{L}+)? nicht(?! nur)|nicht(?: \p{L}+)? (?:erforderlich|notwendig|vorgeschrieben|verpflichtet|gefordert|zwingend)`,
    raw`(?:pas|plus|aucunement) (?:\p{L}+ )?(?:obligatoires?|nécessaires?|requise?s?|exigée?s?|tenue?s?)`,
    raw`no (?:es|son|será|serán) (?:\p{L}+ )?(?:obligatori[oa]s?|necesari[oa]s?|imprescindibles?|precis[oa]s?)|no hay que|no (?:tienen?|tendrán?) que`,
    raw`não (?:é|são|será|serão) (?:\p{L}+ )?(?:obrigatóri[oa]s?|necessári[oa]s?|exigid[oa]s?)|não (?:tem|têm|há) (?:de|que)`,
  ).source,
  'giu',
);

/**
 * The same in Chinese and Japanese, which have no edges between words: a word counts unless it is part of another one, such as 应 in
 * 应用 (application) and 供应商 (supplier), 须 in 须知 (notice), 不可 in 不可抗力 (force majeure).
 */
const MUST_WIDE = new RegExp(
  [
    '必须|必須|必需|务必|務必|不得|禁止|严禁|嚴禁|不允许|不允許|不准|不能|不可(?![抗逆避或]|分割)|强制|強制|只能|未经|未經',
    '(?<![供响響对對适適反相感效呼顺順答因])[应應](?![用收付届急聘变變邀激])|(?<![无無毋必])[须須](?!知)|(?<![无無按所急内供必不])需(?!求)',
    '确保|確保|保证(?![金书])|保證(?![金書])|至少|最迟|最遲|不[迟遲晚][于於]|不[低少高大小]于|不[低少高大小]於|不超[过過]|要求(?=支持|支援|提供|具[备備]|能[够夠]|[采採]用)',
    // what the supplier does; 可以 is what it may do
    '(?:供应商|供應商|投标人|投標人|中标人|中標人|承包[商人方]|承接方|卖方|賣方|乙方)(?:(?!可|[。；;]).){0,20}(?:承担|承擔|负责|負責|提供|提交|完成)',
    'なければならない|てはならない|ものとする|ること(?=[。.]|$)|ないこと(?=[。.]|$)',
  ].join('|'),
);
const SHOULD_WIDE = /建议|建議|推荐|推薦|尽量|盡量|尽可能|盡可能|最好|优先|優先|(?<![适適便合相權权时時事])宜|望ましい|べきである|推奨/;
const NEED_NOT_WIDE = /[无無]需|[无無][须須]|不必|不需要?|不要求|不强制|不強制/g;

/** Must or should, by the words of a sentence; null when it asks for nothing. */
export function demandKindOf(text: string): 'must' | 'should' | null {
  const said = text.replace(NEED_NOT, ' ').replace(NEED_NOT_WIDE, ' ');
  if (MUST.test(said) || MUST_WIDE.test(said)) return 'must';
  return SHOULD.test(said) || SHOULD_WIDE.test(said) ? 'should' : null;
}

// ── a column that says it ───────────────────────────────────────────────────

/** Words that only a column of must and should has; the others (`yes`, `high`, `A`) may be about something else. */
const CLEAR_MUST =
  "must|must[- ]have|mandatory|shall|compulsory|muss|pflicht|ko|ausschluss|zwingend|verbindlich|essential|obligatoire|indispensable|impérati(?:f|ve)|exigée?|obligatori[oa]|imprescindible|exigible|esencial|essencial|obrigatóri[oa]|imprescindível|必须|必須|必需|必备|必備|强制|強制|★+";
const CLEAR_SHOULD =
  "should|should[- ]have|could|could[- ]have|may|optional|desirable|desired|nice[- ]to[- ]have|recommended|soll|kann|darf|wunsch|bewertungs?|wünschenswert|erwünscht|empfohlen|souhaitable|souhaitée?|facultati(?:f|ve)|optionnel(?:le)?|recommandée?|deseable|opcional|recomendable|recomendad[oa]|valorable|desejável|recomendável|应该|應該|建议|建議|推荐|推薦|可选|可選";
const OTHER_MUST = 'm|required|critical|kritisch|yes|y|ja|j|oui|o|sí|sim|a|high|highest|hoch|haute|élevée|alta|p1|是|高|重要|关键|關鍵|核心';
const OTHER_SHOULD = 's|c|k|f|can|peut|puede|pode|no|n|nein|non|não|b|medium|low|lowest|mittel|niedrig|gering|moyenne|basse|faible|media|média|baja|baixa|p[2-5]|否|中|低|一般|普通|次要';
/** MoSCoW's last word is for what nobody asks for this time. */
const NOT_NOW = "i|info|information|note|hinweis|w|won['\\u2019]?t(?:[- ]have)?|will not have|信息|資訊|说明|說明|仅供参考|僅供參考";
const only = (...words: string[]) => new RegExp(`^(?:${words.join('|')})$`, 'iu');
const [IS_CLEAR, IS_MUST, IS_SHOULD, IS_NOT_NOW] = [only(CLEAR_MUST, CLEAR_SHOULD), only(CLEAR_MUST, OTHER_MUST), only(CLEAR_SHOULD, OTHER_SHOULD), only(NOT_NOW)];
/** `Soll-Kriterium` and `K.O.` are `soll` and `ko`. */
const cellWord = (cell: string) =>
  cell
    .trim()
    .replace(/^k\.? ?-?o\.?(?=$|[- ])/i, 'ko')
    .replace(/[- ]?(?:kriterium|anforderung|requirement|criterion|criteria|feld)$/i, '')
    .replace(/[.!*]$/, '');

/** Must or should as a table's own column says it. */
export function kindInCell(cell: string): 'must' | 'should' | 'information' | null {
  const text = cellWord(cell);
  if (IS_MUST.test(text)) return 'must';
  if (IS_SHOULD.test(text)) return 'should';
  return IS_NOT_NOW.test(text) ? 'information' : null;
}

/** Whether a cell says must or should with a word that says nothing else. */
export const isKindWord = (cell: string): boolean => IS_CLEAR.test(cellWord(cell));

/** A cell that only marks its row: `x` under `Must`. */
export const isMark = (cell: string): boolean => /^(?:x|✓|✔|✗|☒|☑|●|•|√|1|yes|y|ja|j|oui|o|sí|sim|是)$/i.test(cell.trim());
