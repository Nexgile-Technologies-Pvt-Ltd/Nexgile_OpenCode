/**
 * TIM-1 (#2261): whether a message asks the agent to write something of the specification, by its words. Such an answer takes
 * minutes and not seconds: it gets the time of longer work from its first second (platform-api `specs/agent-chat/workflow-caps.ts`).
 *
 * - A request that these words miss is found a moment later: the agent's list of what it is going to do (`plansToWrite`), or the
 *   first tool it writes with, gives the answer the same time. A question that they take for a request costs nobody
 *   anything: its answer may then take longer, and does not.
 * - "What does the page say?", "Who wrote this?" and "How do I write a requirement?" ask to know something. "Can you write it?" asks
 *   for the page. What stands in quotation marks or in a code block is not said by the person.
 * - A summary, a table or an email is written into the answer, so it is no request to write.
 * - English, German and French, the languages of our pages (`ears-languages.ts`), are read sentence by sentence; for others the
 *   verbs of writing are enough.
 *
 * Pure and browser-safe.
 */

/** Words between letters: `\b` knows only Latin letters without marks. */
const words = (pattern: string, flags = 'iu'): RegExp => new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}])(?:${pattern})(?![\p{L}\p{M}\p{N}])`, flags);

/** How a language asks for a page. */
interface Asking {
  /** What a sentence begins with that asks to know something. */
  asksToKnow: RegExp;
  /** "Can you …?" asks to do something, whatever it begins with. */
  asksYou: RegExp;
  /** Verbs of writing, as an order says them ("write") and after "can you" ("schreiben"). */
  writes: RegExp;
  /** Verbs that ask to write only with a word for what is written: "add a requirement", and not "add the two numbers". */
  makes: RegExp;
  /** "I need a page about …": a wish without a verb of writing. */
  wishes: RegExp;
  /** What a specification is made of. */
  pages: RegExp;
  /** What stands in the answer itself. */
  inAnswer: RegExp;
  /** The page that the answer is to become, whatever else the sentence names: "an overview page", "… as a page", "… in a document". */
  asPage: RegExp;
  /** "Describe how it works" asks to know, unless it says `asPage`. */
  tells?: RegExp;
  /** "Do not write anything yet." */
  not: RegExp;
}

const EN: Asking = {
  asksToKnow: words("what(?:'s)?|which|who|whose|whom|when|where|why|how|does|do|did|is|are|was|were|has|have|had|should|shall|must|may|can (?:i|we|people|someone|anybody|somebody|the)|could (?:i|we)|would (?:it|this|that)|am"),
  asksYou: words("(?:can|could|will|would) you(?: please)?|(?:i|we)(?:'d| would) like you to|(?:i|we) (?:want|need) you to|please|let(?:'|\\s+u)s|go ahead and"),
  writes: words('write(?: down| up| out)?|draft|specify|spec out|document|elaborate|author|rewrite|redraft|compose|formulate|flesh out|work out|put into words'),
  makes: words('create|make|add|prepare|produce|generate|build|extend|expand|complete|finish|fill(?: in| out)?|describe|detail|deepen|define|propose|suggest|give me|give us|split|turn|revise|update|improve|cover|set up|start|develop|break|derive|extract|continue|go on with|do'),
  wishes: words("(?:i|we)(?:'d| would)? (?:want|need|like|love)(?: to (?:have|get|see|write|create|make|add|draft|document|specify))?|there should be|(?:is|are) missing|it is time for"),
  pages: words('pages?|specs?|specifications?|requirements?|criteri(?:on|a)|acceptance tests?|user stor(?:y|ies)|features?|design(?:s| document| page)?|system design|documents?|documentation|chapters?|sections?|epics?|brief|bug reports?|test cases?|work items?|tasks?|tickets?|backlog|rules?|use cases?|product documents?|architecture|plan of the work|glossary|srs|prd'),
  inAnswer: words('summary|summaries|e-?mails?|mails?|messages?|tables?|lists?|answers?|repl(?:y|ies)|sentences?|overviews?|translations?|tweets?|jokes?|sql|quer(?:y|ies)|regex|scripts?|sum'),
  asPage: words('overview pages?|(?:as|in|into|on) (?:a|an|one|our own|its own|a new)(?: \\p{L}+){0,3} (?:pages?|documents?|specs?|specifications?)'),
  tells: words('describe (?:to me )?(?:what|how|why|the difference)'),
  not: words("(?:do not|don't|never|without|not|stop) (?:yet )?(?:writ\\p{L}*|chang\\p{L}*|creat\\p{L}*|add\\p{L}*|mak\\p{L}*|suggest\\p{L}*|propos\\p{L}*|draft\\p{L}*)"),
};

const DE: Asking = {
  asksToKnow: words('was|welche[rsmn]?|wer|wessen|wem|wen|wann|wo|woher|wohin|warum|wieso|weshalb|wie|wozu|gibt|ist|sind|war|waren|hat|haben|habe|steht|stehen|soll|sollen|sollte|muss|müssen|darf|dürfen|kann (?:ich|man|ein\\p{L}*|der|die|das)|können (?:wir|die)|wird|werden|bin|fehlt|fehlen'),
  asksYou: words('(?:kannst|könntest|würdest|magst|willst) du(?: bitte)?|(?:können|könnten|würden) sie(?: bitte)?|bitte|lass uns|(?:ich|wir) (?:möchten?|will|wollen|hätten?),? dass du'),
  writes: words('(?:auf|um|nieder|be)?schreib(?:e|en|st)?|verfass(?:e|en)|entwirf|entwerfen|formulier(?:e|en)|spezifizier(?:e|en)|dokumentier(?:e|en)|ausarbeiten|arbeite|auszuarbeiten|(?:auf|nieder)zuschreiben|zu (?:schreiben|verfassen|formulieren)'),
  makes: words('erstell(?:e|en)|erzeug(?:e|en)|leg(?:e|en)?|anlegen|anzulegen|mach(?:e|en)?|füg(?:e|en)?|hinzufügen|ergänz(?:e|en)|erweiter(?:e|n)?|brich|vervollständig(?:e|en)|füll(?:e|en)|ausfüllen|vertief(?:e|en)|überarbeit(?:e|en)|definier(?:e|en)|schlag(?:e)?|vorschlagen|gib|teil(?:e|en)?|leite|ableiten|bereite|vorbereiten|setz(?:e|en)?|mach weiter|zu (?:erstellen|ergänzen|erweitern|überarbeiten)'),
  wishes: words('(?:ich|wir) (?:brauchen?|benötigen?|möchten?|hätten? gern\\p{L}*|will|wollen)|es (?:fehlt|fehlen|braucht)'),
  pages: words('seiten?|unterseiten?|spec(?:s)?|(?:\\p{L}*)spezifikation(?:en)?|pflichtenhefts?|lastenhefts?|(?:\\p{L}*)anforderung(?:en|sseiten?)?|(?:\\p{L}*)kriteri(?:um|en)|user stor(?:y|ies|ys)|funktion(?:en)?|feature(?:s)?|(?:\\p{L}*)entwurf|entwürfe|design(?:s)?|(?:\\p{L}*)beschreibung(?:en)?|(?:\\p{L}*)dokument(?:e|s|ation|ationen)?|kapitel|abschnitte?|testfälle?|testfall|arbeitspakete?|aufgaben?|tickets?|regel(?:n)?|anwendungsfälle?|anwendungsfall|glossar|architektur|fehlerbericht(?:e)?|auftrag'),
  inAnswer: words('(?:\\p{L}*)zusammenfassung(?:en)?|(?:e-?)?mails?|nachricht(?:en)?|tabellen?|listen?|antwort(?:en)?|sätzen?|satz|überblick|übersicht|übersetzung(?:en)?|sql|abfragen?|skript(?:e)?|summe'),
  asPage: words('(?:übersicht|überblick)s?-?seiten?|als (?:\\p{L}+ ){0,2}(?:\\p{L}*seite|dokument|\\p{L}*spezifikation)|(?:in|auf) (?:eine[rmn]?)(?: \\p{L}+){0,2} (?:\\p{L}*seite|dokument|\\p{L}*spezifikation)'),
  not: words('(?:schreib\\p{L}*|änder\\p{L}*|erstell\\p{L}*|leg\\p{L}*|mach\\p{L}*)(?: \\p{L}+){0,3} (?:nichts?|kein\\p{L}*)|(?:nichts?|ohne)(?: \\p{L}+){0,4} (?:zu )?(?:schreiben|ändern|erstellen|anlegen)'),
};

const FR: Asking = {
  asksToKnow: words("qu(?:oi|i|e|el|elle|els|elles)|qu'\\p{L}+|quand|où|pourquoi|comment|combien|est-ce|est-il|sont|est|y a-t-il|a-t-on|peut-on|puis-je|dois-je|faut-il|lequel|laquelle"),
  asksYou: words("(?:peux|pourrais|veux)[- ]tu|(?:pouvez|pourriez|voulez)[- ]vous|tu peux|vous pouvez|(?:j'aimerais|je voudrais|je veux) que (?:tu|vous)|s'il (?:te|vous) plaît|merci de"),
  writes: words('écri(?:s|re|vez|ve|ves)|rédige(?:r|z)?|spécifie(?:r|z)?|documente(?:r|z)?|formule(?:r|z)?|réécri(?:s|re|vez)|élabore(?:r|z)?'),
  makes: words("crée(?:r|z)?|ajoute(?:r|z)?|complète(?:r|z)?|compléte[rz]|décri(?:s|re|vez)|détaille(?:r|z)?|définis(?:sez|se)?|définir|prépare(?:r|z)?|génère|générez|générer|propose(?:r|z)?|fais|faites|faire|étends|étendre|approfondi(?:s|r|ssez)|donne(?:-moi|z-moi)|continue(?:r|z)?"),
  wishes: words("(?:j'ai|nous avons|on a) besoin d(?:e|')\\p{L}*|(?:je|nous) (?:voudrais|voulons|veux)|j'aimerais|il (?:nous )?(?:faut|manque)"),
  pages: words("pages?|specs?|(?:d'|l')?exigences?|spécifications?|cahier des charges|critères?|user stor(?:y|ies)|récits? utilisateurs?|fonctionnalités?|conception|design|documents?|documentation|chapitres?|sections?|cas de test|cas d'utilisation|tâches?|tickets?|règles?|glossaire|architecture|rapport de bug"),
  inAnswer: words('résumés?|e-?mails?|courriels?|messages?|tableaux?|listes?|réponses?|phrases?|aperçu|traductions?|sql|requêtes?|scripts?|somme'),
  asPage: words("pages? d(?:e |')(?:aperçu|présentation|ensemble|vue d'ensemble)|(?:sous forme de|comme|en) (?:une )?(?:page|document|spécification)|dans (?:une? )(?:\\p{L}+ ){0,2}(?:page|document|spécification)"),
  not: words("n(?:e |')(?:\\p{L}+ )?(?:écri\\p{L}*|rédig\\p{L}*|chang\\p{L}*|modifi\\p{L}*|cré\\p{L}*)|sans (?:rien )?(?:écrire|changer|modifier|créer)"),
};
const LANGUAGES = [EN, DE, FR];

/** Verbs of writing of the other languages that our people write in, as they ask for something. Those without spaces between words need no border. */
const OTHERS_WRITE = [
  words(
    // Spanish, Portuguese, Italian
    'escrib(?:e|a|ir|es)|redact(?:a|e|ar)|elabora|especific(?:a|ar)|escrev(?:a|e|er)|redij[ae]|redigir|especifique|scriv(?:i|a|ere)|redigi|specifica|' +
      // Dutch, Polish, Russian, Turkish
      'schrijf|opstellen|napisz(?:cie)?|napisać|opracuj|напиши(?:те)?|написать|составь(?:те)?|опиши(?:те)?|yaz(?:ın|ar mısın)?|oluştur|hazırla|' +
      // Arabic, Hindi
      'اكتب|اكتبي|لكتابة|लिखो|लिखें|लिखिए|लिख दो',
  ),
  /書いて|書き起こして|作成して|まとめて仕様|撰写|编写|編寫|写一|写出|寫一|起草|작성해|써 ?(?:줘|주세요)/u,
];
/** And how they ask to know something: a sentence that begins so, or that ends with a question mark and does not say "can you". */
const OTHERS_KNOW = words('(?:¿ ?)?(?:qué|cuál(?:es)?|quién|cuándo|dónde|por qué|cómo|o que|qual|quais|quem|quando|onde|por que|como|che cosa|cosa|quale|quali|chi|dove|perché|come|wat|welke|wie|waar|waarom|hoe|co|jaki(?:e|ch)?|kto|gdzie|kiedy|dlaczego|jak|что|кто|какой|какие|где|когда|почему|как|ne|kim|hangi|nerede|neden|nasıl|ما|من|متى|أين|لماذا|كيف|क्या|कौन|कहाँ|कब|क्यों|कैसे)');

/** Greetings and small words that a sentence begins with, before what it says. */
const OPENING = /^(?:(?:hi|hello|hey|hallo|bonjour|salut|ok(?:ay)?|so|and|then|now|next|also|well|great|thanks|thank you|und|dann|jetzt|nun|also|gut|danke|et|puis|alors|maintenant|merci|again|nochmal)(?:\s+(?:there|claude|agent|zusammen))?[\s,!–-]+)+/iu;
/** `"…"`, `„…“`, `«…»` and `code`: somebody else's words. */
const SOMEBODY_ELSES = /```[\s\S]*?(?:```|$)|`[^`\n]*`|"[^"\n]*"|“[^“”\n]*”|„[^„“”\n]*[“”]|«[^«»\n]*»|\[([^[\]\n]*)\]\([^()\n]*\)/gu;

const sentencesOf = (text: string): string[] =>
  text
    .normalize('NFC')
    .replace(/[’ʼ]/gu, "'")
    // the words of a link stay: they name a page
    .replace(SOMEBODY_ELSES, (_, link?: string) => ` ${link ?? 'x'} `)
    .split(/(?<=[.!?。！？])\s*|[\n;]+|:\s+/u)
    .map((s) => s.replace(/^[\s\-*•\d.)]+/u, '').replace(OPENING, '').trim())
    .filter((s) => s !== '');

/** The place of a word in a sentence, or -1. */
const at = (sentence: string, word: RegExp): number => sentence.search(word);

function asks(sentence: string, language: Asking): boolean {
  const { asksToKnow, asksYou, writes, makes, wishes, pages, inAnswer, asPage, tells, not } = language;
  const isPage = asPage.test(sentence);
  if (not.test(sentence) || (!isPage && tells?.test(sentence))) return false;
  // "How would you write it?" asks to know, though it says "would you"
  const knows = at(sentence, asksToKnow) === 0;
  const you = asksYou.test(sentence) && (!knows || at(sentence, asksYou) === 0);
  // "When a payment fails, write it down": what comes after the comma is asked for
  const [begin, ...rest] = sentence.split(/,\s*/u);
  if (!you && knows) return !sentence.endsWith('?') && rest.length > 0 && begin !== undefined && asks(rest.join(', '), language);
  const write = at(sentence, writes);
  const make = at(sentence, makes);
  const page = at(sentence, pages);
  const answer = at(sentence, inAnswer);
  // "Write a summary of the specification" stays in the answer; "a page with a table of the limits" does not
  if (!isPage && answer >= 0 && (page < 0 || answer < page)) return false;
  if (write >= 0 && (you || isOrder(sentence, write))) return true;
  if (page < 0 && !isPage) return false;
  return (make >= 0 && (you || isOrder(sentence, make))) || (at(sentence, wishes) === 0 && !sentence.endsWith('?'));
}

/** What stands before the verb of an order: nothing, or a few words such as "for the shop,". Not the one who does it: "the page describes …", "we wrote …". */
const isOrder = (sentence: string, verb: number): boolean => {
  const before = sentence.slice(0, verb).trim();
  return before === '' || /(?:,|:|\b(?:and|then|to|und|dann|et|puis|de|d')|\d\)?)$/iu.test(before);
};

/** Whether a message asks for something of the specification to be written. */
export function asksToWrite(text: string): boolean {
  return sentencesOf(text).some(
    (sentence) =>
      LANGUAGES.some((language) => asks(sentence, language)) || (OTHERS_WRITE.some((write) => write.test(sentence)) && at(sentence, OTHERS_KNOW) !== 0 && !LANGUAGES.some((l) => at(sentence, l.asksToKnow) === 0 || l.not.test(sentence))),
  );
}

/** "Go on", "weiter bitte", "continue": nothing more than that the work before it goes on. */
const GO_ON = /^(?:please |bitte )?(?:go (?:on|ahead)|(?:please )?continue|carry on|keep going|resume|finish (?:it|this|the (?:page|spec|rest|work))|write the rest|mach(?:e|en sie)? (?:bitte )?weiter|(?:bitte )?weiter(?:machen|schreiben)?|schreib(?:e)? (?:bitte )?weiter|fortsetzen|continue[rz]?|poursui(?:s|vez)|vas-y|allez-y|sigue|continúa|continua|vai avanti|ga door|kontynuuj|продолжай(?:те)?|devam et|続けて(?:ください)?|继续|繼續|계속(?:해(?: ?줘)?)?)(?:[ ,]+(?:please|bitte|s'il (?:te|vous) plaît|from (?:here|there)|with (?:it|this|that|the rest)|writing|now|then|jetzt|damit|von hier|avec ça|then please))*[\s.!。]*$/iu;
export const asksToGoOn = (text: string): boolean => GO_ON.test(text.normalize('NFC').replace(/[’ʼ]/gu, "'").trim());

/** A line of a list begins with its verb in English and ends with it in German: here it may stand anywhere, also as "writing" and "wrote". */
const PLANNED = words('(?:re)?writ(?:e|es|ing)|draft(?:s|ing)?|propos(?:e|es|ing)|suggest(?:s|ing)?|specify(?:ing)?|(?:vor|auf|be)?schreib(?:e|en)|formulier(?:e|en)|verfass(?:e|en)|entwerfen|erstell(?:e|en)|anlegen|ergänz(?:e|en)|vorschlagen|écrire|rédiger|proposer|ajouter|créer|décrire|creat(?:e|ing)|add(?:ing)?|fill(?:ing)? in');

const lineOf = (line: string): string => line.normalize('NFC').replace(/[’ʼ]/gu, "'");

/** Whether a line of the agent's own list says that it writes, whatever it writes: "Write them", "Rest schreiben". */
export function saysItWrites(line: string): boolean {
  const said = lineOf(line);
  return PLANNED.test(said) || OTHERS_WRITE.some((write) => write.test(said));
}

/** Whether the agent's own list of what it is going to do (its to-do list) says that it writes pages, and not only its answer. */
export function plansToWrite(lines: readonly string[]): boolean {
  return lines.some((line) => {
    const said = lineOf(line);
    // no word for a page is known in these languages: the verb is enough
    if (OTHERS_WRITE.some((write) => write.test(said))) return true;
    if (!PLANNED.test(said)) return false;
    const page = Math.min(...LANGUAGES.map((l) => at(said, l.pages)).filter((n) => n >= 0));
    const answer = Math.min(...LANGUAGES.map((l) => at(said, l.inAnswer)).filter((n) => n >= 0));
    return page !== Infinity && page < answer;
  });
}
