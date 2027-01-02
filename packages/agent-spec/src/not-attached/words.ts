/**
 * The words of `index.ts`, in the eight languages of most letters. `attached` is what people write who attach something, beside what our own letters say
 * (`../unfinished/attachments.ts`). `seen` is what somebody writes who has it before them.
 */
export interface Words {
  /** Such a thing with its number, `invoice INV-3`: that is a record of a system, and nobody has to attach it. */
  thing: RegExp
  attached: readonly RegExp[]
  /** In the same sentence: nothing is attached now, or to something else than this letter. */
  notNow: RegExp
  seen: readonly RegExp[]
  /** In the same sentence: it is not here, or not yet. */
  notHere: RegExp
}

const within = (words: string): string => String.raw`(?<!\p{L})(?:${words})(?!\p{L})`
const like = (...parts: string[]): RegExp => new RegExp(parts.join(''), 'iu')
const named = (things: string): RegExp => new RegExp(String.raw`(?<!\p{L})${things}\s+(?:(?:n[or]|number|nummer|numéro|número|numero|numer)\.?\s*|#\s*)?(?=[\p{L}/_-]*\d)(?!\d{1,2}\b(?![-/]))[\p{L}\d][\p{L}\d/_-]*`, 'giu')
/** So far apart two words of one thought stand. */
const NEAR = String.raw`[^.!?;]{0,70}?`

// what people attach. Without "letter" and "message": that is the mail itself, and everybody says thank you for it
const EN = String.raw`(?:photo|picture|pic|image|screen ?shot|receipt|invoice|bill|form|document|cop(?:y|ie)|scan|pdf|file|attachment|enclosure|video|recording|proof(?: of \w+)?|certificate|statement|contract|paper(?:work)?|label|spreadsheet|drawing|list|report|quote|passport|licen[cs]e)s?`
const DE = String.raw`(?:\p{L}*(?:foto|bild|beleg|quittung|rechnung|bon|formular|dokument|unterlage|kopie|scan|datei|anhang|anhäng|anlage|video|nachweis|bescheinigung|vertrag|liste|zeichnung|ausweis|bestätigung|angebot|gutachten|protokoll|etikett)(?:e|en|er|ern|es|s|n)?|pdfs?|screenshots?|aufnahmen?)`
const FR = String.raw`(?:photos?|images?|captures?(?: d['’]écran)?|reçus?|factures?|tickets?(?: de caisse)?|formulaires?|documents?|copies?|scans?|pdf|fichiers?|pièces? jointes?|vidéos?|justificatifs?|attestations?|certificats?|contrats?|devis|listes?|preuves?)`
const ES = String.raw`(?:fotos?|fotografías?|im[aá]gen(?:es)?|capturas?|recibos?|facturas?|tickets?|formularios?|documentos?|copias?|escaneos?|pdf|archivos?|ficheros?|adjuntos?|v[ií]deos?|comprobantes?|justificantes?|certificados?|contratos?|listas?|presupuestos?)`
const IT = String.raw`(?:foto(?:grafi[ae])?|immagin[ei]|screenshot|ricevut[ae]|fattur[ae]|scontrin[oi]|modul[oi]|document[oi]|copi[ae]|scansion[ei]|pdf|file|allegat[oi]|video|prov[ae]|certificat[oi]|contratt[oi]|preventiv[oi]|list[ae])`
const NL = String.raw`(?:foto['’]?s?|afbeelding(?:en)?|schermafbeelding(?:en)?|screenshots?|bon(?:nen)?|kassabon(?:nen)?|bonnetjes?|facturen|factuur|formulier(?:en)?|document(?:en)?|kopie(?:ën)?|scans?|pdf|bestand(?:en)?|bijlagen?|video['’]?s?|bewijs|bewijzen|contract(?:en)?|offertes?|lijst(?:en)?)`
const PT = String.raw`(?:fotos?|fotografias?|imagen?s?|imagem|capturas?|recibos?|faturas?|notas? fiscal|notas? fiscais|formulários?|documentos?|cópias?|digitalizaç(?:ão|ões)|pdf|arquivos?|ficheiros?|anexos?|vídeos?|comprovantes?|comprovativos?|certificados?|contratos?|orçamentos?|listas?)`
const PL = String.raw`(?:zdjęci(?:e|a|u|em|ach|ami)|zdjęć|fotografi\p{L}{1,3}|obraz\p{L}{0,3}|zrzut\p{L}{0,3}|paragon\p{L}{0,3}|rachun\p{L}{2,4}|faktur\p{L}{0,3}|formularz\p{L}{0,3}|dokument\p{L}{0,3}|kopi\p{L}{1,3}|skan\p{L}{0,3}|pdf|plik\p{L}{0,3}|załącznik\p{L}{0,3}|film\p{L}{0,3}|dowod\p{L}{0,3}|dowód|umow\p{L}{1,2}|potwierdzeni\p{L}{1,2})`

export const WORDS: readonly Words[] = [
  {
    thing: named(EN),
    attached: [
      like(within(EN), NEAR, within('attached|enclosed')), like(within('attached|enclosed|attaching|enclosing'), NEAR, within(EN)),
      like(within(String.raw`(?:see|find|open|check)\s+(?:the |my |our )?(?:attached|attachments?|enclosed)|as an attachment|in the attachments?`)),
    ],
    notNow: like(
      within(String.raw`you(?:['’]ve| have| had)?(?: already| kindly)? (?:sent|attached|enclosed|uploaded)|your (?:attach\w*|enclos\w*)|(?:can|could|shall|should|may|might|would|will|['’]ll|to|not|n['’]t|never|cannot|unable to|without|no|nothing|forgot to|forgotten to|did) (?:\w+ ){0,2}(?:attach\w*|enclose\w*)|(?:to|with|in) (?:my|our|the|an?) (?:last|previous|earlier|first|other|another|next|separate) (?:e-?mail|mail|message|letter)|(?:is|are|was|were) not (?:attached|enclosed)|if|later|tomorrow`),
      '|', String.raw`\battached (?:(?:\w+ ){0,4}(?:to|onto)|on|with|by) (?!(?:this|the|my|our) (?:e-?mail|mail|message|letter|request|form|ticket|claim|complaint)\b|you\b)`, String.raw`|n['’]t (?:\w+ )?(?:attach|enclose)`,
    ),
    seen: [
      like(within(String.raw`thank you|thanks|thankful|grateful|appreciate`), String.raw`(?:(?!\b(?:message|e-?mail|mail|letter|request|enquiry|inquiry|question|patience|call|interest|order|purchase|writing|contacting|asking|reaching|about)\b)[^.!?;]){0,90}?`, within(EN)),
      like(within(String.raw`(?:i|we)(?:['’]ve| have)?(?: \w+ly| also| just| already| now)? (?:received|got|reviewed|looked (?:at|through|over)|checked|examined|inspected|seen|opened|read|gone through|went through|studied|forwarded|passed on|saved|filed)`), String.raw`(?:(?!\b(?:request|question|enquiry|inquiry|order|message|claim|complaint|wish|ask|e-?mail)\b)[^.!?;]){0,70}?`, within(EN)),
      like(within(String.raw`(?:on|in|from|by|with|per|to|see|at) (?:the|your|this|these|those|all)(?: [\w-]+){0,2}`), String.raw`\s+`, within(EN), NEAR, within(String.raw`(?:can |could )?(?:be )?(?:clearly )?(?:see|seen|shown?|shows|visible|clear|clearly|evident|confirms?|confirmed|proves?|states?|says|reads)|i see|we see`)),
      like(within(String.raw`(?:the|your|this|these|those|both|all)(?: [\w-]+){0,2}`), String.raw`\s+`, within(EN), String.raw`(?:\s+(?:that|which) you (?:have )?(?:sent|attached|provided|enclosed)(?: us| me)?)?\s+(?:\w+ly\s+)?`, within(String.raw`shows?|confirms?|proves?|indicates?|states?|says|reads|(?:is|are|was|were|has been|have been) (?:\w+ )?(?:received|reviewed|checked|clear|helpful|enough|sufficient|complete|fine|in order)|makes? (?:it )?clear`)),
      like(within(String.raw`(?:can|could|as|what) (?:\w+ ){0,3}(?:see|seen|shown|visible)`), NEAR, within(String.raw`(?:on|in|from) (?:the|your|this|these|those)(?: [\w-]+){0,2}`), String.raw`\s+`, within(EN)),
      like(within(String.raw`based on|according to|going by|judging by|as per`), String.raw`\s+`, within(String.raw`(?:the|your|this|these|those|both)(?: [\w-]+){0,2}`), String.raw`\s+`, within(EN)),
    ],
    notHere: like(within(String.raw`no|not|never|nothing|none|without|missing|cannot|unable|if|once|when|as soon as|until|unless|after|yet|please (?:\w+ )?(?:send|attach|upload|share|provide|forward|reply)|(?:could|can|would|will) you|need|would (?:help|like)|waiting|look forward|forgot\w*|our`), String.raw`|n['’]t(?!\p{L})`),
  },
  {
    thing: named(DE),
    attached: [
      like(within(String.raw`anbei|beigefügt\p{L}*|beigelegt\p{L}*|beiliegend\p{L}*|angehängt\p{L}*|angehangen|angefügt\p{L}*|im anhang|in den anhängen|als (?:anhang|anlage)|(?:siehe|s\.) (?:anhang|anhänge|anlagen?)`)),
      like(within('in der anlage|in der beilage'), NEAR, within(DE)), like(within(DE), NEAR, within('in der anlage|in der beilage')),
      like(within(String.raw`(?:hänge|füge|lege) (?:ich|wir)?`), NEAR, within('an|bei')), like(within(DE), NEAR, within(String.raw`hängen? (?:ich |wir )?an|liegen? bei|sind im anhang`)),
    ],
    notNow: like(within(String.raw`ihr\p{L}{0,2} (?:\p{L}+ )?(?:anhang|anhänge|anlagen?)|(?:sie|du|ihr) (?:\p{L}+ ){0,5}(?:angehängt|beigefügt|geschickt|gesendet)|(?:kann|könnte|können|soll|sollen|werde|werden|würde|darf|muss) (?:\p{L}+ )*|nicht|kein\p{L}{0,2}|ohne|falls|wenn|später|morgen|nach(?:reichen|gereicht)|(?:meine[mnr]?|unsere[mnr]?|der|die|einer?) (?:letzten?|vorigen?|ersten?|anderen?|nächsten?|früheren?) (?:e-?mail|mail|nachricht|schreiben)|an (?:die|der|den|dem|das) (?:wand|decke|tür|lampe|gerät|paket|karton|schraube\p{L}*)|vergessen`)),
    seen: [
      like(within(String.raw`danken?|dank|bedanken?`), String.raw`(?:(?!(?<!\p{L})(?:nachricht|e-?mail|mail|anfrage|schreiben|anruf|geduld|interesse|bestellung|einkauf|frage)(?!\p{L}))[^.!?;]){0,70}?`, within(DE)),
      like(within(String.raw`(?:haben|habe|hat)`), String.raw`(?:(?!(?<!\p{L})(?:anfrage|frage|bitte|wunsch|nachricht|mail|e-?mail|bestellung|antrag|reklamation)(?!\p{L}))[^.!?;]){0,70}?`, within(DE), NEAR, within(String.raw`erhalten|bekommen|geprüft|überprüft|angesehen|angeschaut|gesehen|durchgesehen|gesichtet|geöffnet|gelesen|begutachtet|weitergeleitet|abgelegt|ausgewertet`)),
      like(within(DE), NEAR, within(String.raw`(?:liegen?|liegt) (?:uns |mir )?(?:\p{L}+ )?vor|(?:ist|sind) (?:bei uns |gut |bereits |heute )*(?:eingegangen|angekommen|da)|zeigt|zeigen|belegt|belegen|bestätigt|beweist|geht hervor|hervorgeht|ersichtlich|erkennbar|reicht aus|reichen aus`)),
      like(within(String.raw`(?:auf|in|aus|anhand|laut|gemäß|nach|mit) (?:\p{L}+ )?(?:ihre[mnrs]?|den|dem|der|des|diese[mnrs]?|beiden|allen)(?: \p{L}+)?`), String.raw`\s+`, within(DE), NEAR, within(String.raw`sehe|sehen|sieht|zu sehen|gesehen|erkenn\p{L}*|hervor|zeigt|ersichtlich|sichtbar|klar|eindeutig|steht`)),
      like(within(String.raw`(?:sehe|sehen|sieht|erkenne|erkennen|erkennt)`), NEAR, within(String.raw`(?:auf|in|aus|anhand) (?:\p{L}+ )?(?:ihre[mnrs]?|den|dem|der|diese[mnrs]?)(?: \p{L}+)?`), String.raw`\s+`, within(DE)),
      like(within(String.raw`laut|gemäß|anhand|auf grund|aufgrund|ausweislich|nach (?:durchsicht|prüfung|ansicht)`), String.raw`\s+`, within(String.raw`(?:ihre[mnrs]?|de[mnrs]|diese[mnrs]?|beiden)(?: \p{L}+)?`), String.raw`\s+`, within(DE)),
    ],
    notHere: like(within(String.raw`nicht|kein\p{L}{0,2}|nie|niemals|nichts|ohne|fehlt|fehlen|leider|sobald|wenn|falls|bis|noch|sofern|nachdem|bitte (?:\p{L}+ )*(?:senden|schicken|laden|reichen|hängen|fügen|übermitteln|antworten)|(?:senden|schicken|laden|reichen) sie|können sie|könnten sie|benötig\p{L}*|brauch\p{L}*|würde[n]?|warten|vergessen|unser\p{L}{0,2}`)),
  },
  {
    thing: named(FR),
    attached: [like(within(FR), NEAR, within(String.raw`joint(?:e|s|es)?|ci-joint(?:e|s|es)?|attachée?s?`)), like(within(String.raw`(?:j['’]ai|je vous ai|nous (?:vous )?avons) (?:\p{L}+ )?joint`))],
    notNow: like(within(String.raw`votre pièce jointe|vos pièces jointes|vous (?:nous |m['’])?(?:avez|aviez)|(?:peux|peut|pouvons|puis|dois|devons|vais|allons|voulez) (?:\p{L}+ )*joindre|sans|aucune?|pas|plus tard|demain|si|(?:mon|notre|le|un) (?:dernier|précédent|premier|autre) (?:e-?mail|mail|courriel|message)|oublié`)),
    seen: [
      like(within(String.raw`merci|remercie|remercions`), String.raw`(?:(?!(?<!\p{L})(?:message|e-?mail|mail|courriel|demande|appel|patience|intérêt|commande|achat|question)(?!\p{L}))[^.!?;]){0,70}?`, within(FR)),
      like(within(String.raw`(?:avons|ai) (?:bien |déjà |également )?(?:reçu|examiné|vérifié|consulté|regardé|vu|lu|étudié|ouvert|transmis)`), NEAR, within(FR)),
      like(within(String.raw`(?:sur|dans|d['’]après|selon|grâce à|au vu de) (?:la|le|les|l['’]|votre|vos|cette|ces|ce)`), String.raw`\s*(?:\p{L}+ )?`, within(FR), NEAR, within(String.raw`voi[st]|voyons|voit|visibles?|clair\p{L}*|montre\p{L}*|confirme\p{L}*|apparaî\p{L}+|lisons`)),
      like(within(String.raw`(?:la|le|les|votre|vos|cette|ces)`), String.raw`\s+(?:\p{L}+ )?`, within(FR), String.raw`\s+(?:\p{L}+ment )?`, within(String.raw`montr\p{L}+|confirm\p{L}+|prouv\p{L}+|indiqu\p{L}+|(?:est|sont) (?:bien )?(?:arrivée?s?|parvenue?s?|claire?s?|suffisante?s?|complète?s?)`)),
      like(within(String.raw`(?:voyons|vois|voit|voir)`), NEAR, within(String.raw`sur (?:la|le|les|votre|vos|cette|ces)`), String.raw`\s+(?:\p{L}+ )?`, within(FR)),
      like(within(String.raw`d['’]après|selon|conformément à|au vu de`), String.raw`\s+`, within('votre|vos|la|le|les|cette|ces'), String.raw`\s+`, within(FR)),
    ],
    notHere: like(within(String.raw`pas|aucune?|sans|jamais|rien|manqu\p{L}*|malheureusement|dès que|dès réception|si|quand|lorsque|après (?:réception|avoir|que)|une fois|veuillez|merci de (?:nous |m['’])?(?:\p{L}+ )?(?:envoyer|joindre|transmettre|faire)|pouvez-vous|pourriez-vous|besoin|attendons|attends|attente|oubli\p{L}*|notre|nos|n['’]\p{L}+`)),
  },
  {
    thing: named(ES),
    attached: [like(within(ES), NEAR, within(String.raw`adjunt[oa]s?|anex[oa]s?`)), like(within(String.raw`adjunt[oa]s?|adjuntamos|adjuntando`), NEAR, within(ES)), like(within(String.raw`(?:he|hemos) adjuntado`))],
    notNow: like(within(String.raw`(?:su|sus|tu|tus) (?:archivos? )?adjuntos?|(?:puedo|podemos|podría|debo|debemos|voy a|vamos a|quiere) (?:\p{L}+ )*adjuntar\p{L}*|sin|ning[uú]n\p{L}*|no|más tarde|mañana|si|(?:mi|nuestro|el|un) (?:último|anterior|primer|otro) (?:correo|mensaje|e-?mail)|olvid\p{L}*`)),
    seen: [
      like(within(String.raw`gracias|agradec\p{L}+`), String.raw`(?:(?!(?<!\p{L})(?:mensaje|correo|e-?mail|solicitud|consulta|llamada|paciencia|interés|pedido|compra|pregunta)(?!\p{L}))[^.!?;]){0,70}?`, within(ES)),
      like(within(String.raw`(?:hemos|he) (?:ya |también )?(?:recibido|revisado|visto|comprobado|examinado|abierto|leído|consultado|analizado|reenviado)`), NEAR, within(ES)),
      like(within(String.raw`(?:en|según|de) (?:la|el|las|los|su|sus|esta|este|estas|estos)`), String.raw`\s+(?:\p{L}+ )?`, within(ES), NEAR, within(String.raw`vemos|veo|se ve\p{L}*|visibles?|clar\p{L}+|muestra\p{L}*|confirma\p{L}*|aparece\p{L}*|observa\p{L}*`)),
      like(within(String.raw`(?:la|el|las|los|su|sus|esta|este|estas|estos)`), String.raw`\s+(?:\p{L}+ )?`, within(ES), String.raw`\s+(?:\p{L}+mente )?`, within(String.raw`muestra\p{L}*|confirma\p{L}*|demuestra\p{L}*|indica\p{L}*|(?:es|son|está|están) (?:clar\p{L}+|suficientes?|complet\p{L}+)`)),
      like(within(String.raw`(?:vemos|veo|se ve|se aprecia|se observa)`), NEAR, within(String.raw`en (?:la|el|las|los|su|sus|esta|este|estas|estos)`), String.raw`\s+(?:\p{L}+ )?`, within(ES)),
      like(within('según'), String.raw`\s+`, within('su|sus|la|el|las|los|esta|este'), String.raw`\s+`, within(ES)),
    ],
    notHere: like(within(String.raw`no|sin|ning[uú]n\p{L}*|nunca|nada|falta\p{L}*|lamentablemente|cuando|en cuanto|si|hasta|después|una vez|por favor,? (?:\p{L}+ )?(?:env[ií]\p{L}+|adjunt\p{L}+|mand\p{L}+)|podría\p{L}*|puede\p{L}* (?:enviar|adjuntar|mandar)\p{L}*|necesit\p{L}+|esper\p{L}+|olvid\p{L}*|nuestr\p{L}+`)),
  },
  {
    thing: named(IT),
    attached: [like(within(IT), NEAR, within(String.raw`allegat[oaie]|in allegato`)), like(within(String.raw`allegat[oaie]|allego|alleghiamo|in allegato`), NEAR, within(IT)), like(within(String.raw`(?:ho|abbiamo) allegato`))],
    notNow: like(within(String.raw`(?:suo|suoi|vostro|vostri|tuo|tuoi) allegat[oi]|(?:posso|possiamo|potrei|devo|dobbiamo|vuole) (?:\p{L}+ )*allegar\p{L}*|senza|nessun\p{L}*|non|più tardi|domani|se|(?:mia|nostra|la|una) (?:ultima|precedente|prima|altra) (?:e-?mail|mail)|(?:mail|e-?mail|messaggio) precedente|dimentic\p{L}*`)),
    seen: [
      like(within(String.raw`grazie|ringrazi\p{L}+`), String.raw`(?:(?!(?<!\p{L})(?:messaggio|e-?mail|mail|richiesta|chiamata|pazienza|interesse|ordine|acquisto|domanda)(?!\p{L}))[^.!?;]){0,70}?`, within(IT)),
      like(within(String.raw`(?:abbiamo|ho) (?:già |anche )?(?:ricevuto|controllato|verificato|visto|esaminato|aperto|letto|visionato|inoltrato)`), NEAR, within(IT)),
      like(within(String.raw`(?:nell[aeo]|nelle|nei|nel|sulla|sulle|sul|sui|dall[aeo]|dalle|dai|dal)`), String.raw`\s+(?:\p{L}+ ){0,2}`, within(IT), NEAR, within(String.raw`vediamo|vedo|si vede|si vedono|visibil\p{L}|chiar\p{L}+|mostra\p{L}*|risulta\p{L}*|conferma\p{L}*`)),
      like(within(String.raw`(?:la|il|le|i|gli|lo|sua|sue|suo|suoi|questa|questo|queste|questi)`), String.raw`\s+(?:\p{L}+ )?`, within(IT), String.raw`\s+(?:\p{L}+mente )?`, within(String.raw`mostra\p{L}*|conferma\p{L}*|dimostra\p{L}*|indica\p{L}*|(?:è|sono) (?:chiar\p{L}+|sufficient\p{L}|complet\p{L}|arrivat\p{L})`)),
      like(within(String.raw`(?:vediamo|vedo|si vede|si nota)`), NEAR, within(String.raw`(?:nell[aeo]|nelle|nei|nel|sulla|sulle|sul|sui|dall[aeo]|dalle|dai|dal)`), String.raw`\s+(?:\p{L}+ ){0,2}`, within(IT)),
      like(within('secondo|in base a(?:lla|lle|l|i|gli)?'), String.raw`\s+(?:(?:la|il|le|i|gli) )?(?:(?:sua|sue|suo|suoi) )?`, within(IT)),
    ],
    notHere: like(within(String.raw`non|senza|nessun\p{L}*|mai|niente|manca\p{L}*|purtroppo|quando|appena|se|finché|dopo|una volta|per favore|può|potrebbe|potreste|inviar\p{L}*|servono|serve|bisogno|attend\p{L}+|attesa|dimentic\p{L}*|nostr\p{L}`)),
  },
  {
    thing: named(NL),
    attached: [like(within(NL), NEAR, within(String.raw`bijgevoegd\p{L}*|bijgesloten|toegevoegd|(?:in|als) (?:de )?bijlage`)), like(within(String.raw`bijgevoegd\p{L}*|bijgesloten|in de bijlage`), NEAR, within(NL))],
    notNow: like(within(String.raw`(?:uw|jouw|je) bijlagen?|(?:kan|kunnen|zal|zullen|moet|mag) (?:\p{L}+ )*(?:bijvoegen|toevoegen|meesturen)|(?:u|je|jij) (?:ons |mij )?(?:heeft|hebt|had)|zonder|geen|niet|later|morgen|als (?:u|je|ik|het)|(?:mijn|onze|de|een) (?:vorige|laatste|eerdere|eerste|andere) (?:e-?mail|mail|bericht)|vergeten`)),
    seen: [
      like(within(String.raw`dank|bedankt|danken|dankjewel`), String.raw`(?:(?!(?<!\p{L})(?:bericht|e-?mail|mail|verzoek|aanvraag|telefoontje|geduld|interesse|bestelling|aankoop|vraag)(?!\p{L}))[^.!?;]){0,70}?`, within(NL)),
      like(within(String.raw`(?:hebben|heb)`), NEAR, within(NL), NEAR, within(String.raw`ontvangen|bekeken|gezien|gecontroleerd|gelezen|geopend|beoordeeld|doorgestuurd|gekregen`)),
      like(within(String.raw`(?:op|in|uit|volgens) (?:de|het|uw|je|deze|dit)`), String.raw`\s+(?:\p{L}+ )?`, within(NL), NEAR, within(String.raw`zie|zien|ziet|zichtbaar|duidelijk|blijkt|staat|toont`)),
      like(within(String.raw`(?:de|het|uw|je|deze|dit)`), String.raw`\s+(?:\p{L}+ )?`, within(NL), String.raw`\s+`, within(String.raw`laat (?:\p{L}+ ){0,4}zien|laten (?:\p{L}+ ){0,4}zien|tonen|toont|bevestig\p{L}+|bewijst|(?:is|zijn) (?:goed |bij ons )*(?:aangekomen|binnen|ontvangen|duidelijk|voldoende)`)),
      like(within(String.raw`(?:zie|zien|ziet)`), NEAR, within(String.raw`(?:op|in) (?:de|het|uw|je|deze|dit)`), String.raw`\s+(?:\p{L}+ )?`, within(NL)),
      like(within('volgens|aan de hand van|op basis van'), String.raw`\s+`, within('uw|de|het|je|deze'), String.raw`\s+`, within(NL)),
    ],
    notHere: like(within(String.raw`niet|geen|zonder|nooit|niets|ontbre\p{L}+|helaas|zodra|als|wanneer|tot|nadat|nog|alstublieft|kunt u|kun je|zou u|wilt u|nodig|wachten|wacht|vergeten|stuur\p{L}*|ons|onze`)),
  },
  {
    thing: named(PT),
    attached: [like(within(PT), NEAR, within(String.raw`(?:em )?anex[oa]s?|anexad[oa]s?`)), like(within(String.raw`(?:em|no) anexo|anexei|anexamos|anexad[oa]s?|segue`), NEAR, within(PT)), like(within(String.raw`(?:em|no) anexo`))],
    notNow: like(within(String.raw`(?:seu|seus|teu|teus) anexos?|(?:posso|podemos|poderia|devo|devemos|vou|vamos|quer) (?:\p{L}+ )*anexar\p{L}*|sem|nenhum\p{L}*|não|mais tarde|amanhã|se|(?:meu|nosso|o|no|um) (?:último|anterior|primeiro|outro) (?:e-?mail|email)|(?:e-?mail|mensagem) anterior|esquec\p{L}*`)),
    seen: [
      like(within(String.raw`obrigad[oa]|agradec\p{L}+`), String.raw`(?:(?!(?<!\p{L})(?:mensagem|e-?mail|pedido|solicitação|ligação|paciência|interesse|compra|pergunta)(?!\p{L}))[^.!?;]){0,70}?`, within(PT)),
      like(within(String.raw`(?:recebemos|recebi|verificamos|verifiquei|analisamos|analisei|vimos|vi|conferimos|revisamos|abrimos|encaminhamos)`), NEAR, within(PT)),
      like(within(String.raw`(?:na|no|nas|nos|da|do|das|dos|nesta|neste|pela|pelo|pelas|pelos)`), String.raw`\s+(?:\p{L}+ )?`, within(PT), NEAR, within(String.raw`vemos|vejo|vê-se|é possível ver|dá para ver|visíve\p{L}*|clar\p{L}+|mostra\p{L}*|confirma\p{L}*|consta\p{L}*`)),
      like(within(String.raw`(?:a|o|as|os|sua|suas|seu|seus|esta|este|estas|estes)`), String.raw`\s+(?:\p{L}+ )?`, within(PT), String.raw`\s+(?:\p{L}+mente )?`, within(String.raw`mostra\p{L}*|confirma\p{L}*|comprova\p{L}*|indica\p{L}*|(?:é|são|está|estão) (?:clar\p{L}+|suficientes?|complet\p{L}+)`)),
      like(within(String.raw`(?:vemos|vejo|vê-se|ver)`), NEAR, within(String.raw`(?:na|no|nas|nos|nesta|neste|nestas|nestes)`), String.raw`\s+(?:\p{L}+ )?`, within(PT)),
      like(within(String.raw`segundo|conforme|de acordo com`), String.raw`\s+`, within('a|o|as|os|sua|suas|seu|seus'), String.raw`\s+(?:\p{L}+ )?`, within(PT)),
    ],
    notHere: like(within(String.raw`não|sem|nenhum\p{L}*|nunca|nada|falta\p{L}*|infelizmente|quando|assim que|se|até|depois|uma vez|por favor|poderia\p{L}*|pode\p{L}* (?:enviar|anexar|mandar)|precis\p{L}+|aguard\p{L}+|esquec\p{L}*|noss[oa]s?|envi[ea]\p{L}*`)),
  },
  {
    thing: named(PL),
    attached: [like(within(String.raw`załączam|załączamy|załączył\p{L}{1,3}|dołączam|dołączamy|dołączył\p{L}{1,3}|w załączniku|w załączeniu|w załącznikach`))],
    notNow: like(within(String.raw`(?:pana|pani|twój|twoj\p{L}*|państwa) załącznik\p{L}{0,3}|(?:mogę|możemy|mógł\p{L}*|mam) (?:\p{L}+ )*(?:załączyć|dołączyć)|bez|nie|później|jutro|jeśli|jeżeli|(?:mo|nasz|w )\p{L}* ?(?:ostatni|poprzedni|pierwsz|inn)\p{L}* (?:e-?mail|mail|wiadomoś)\p{L}*|zapomni\p{L}+`)),
    seen: [
      like(within(String.raw`dziękuj\p{L}+|dziękujemy`), String.raw`(?:(?!(?<!\p{L})(?:wiadomość|e-?mail|maila?|zapytanie|telefon|cierpliwość|zainteresowanie|zamówienie|zakup|pytanie)(?!\p{L}))[^.!?;]){0,70}?`, within(PL)),
      like(within(String.raw`(?:otrzymaliśmy|otrzymałem|otrzymałam|sprawdziliśmy|sprawdziłem|sprawdziłam|obejrzeliśmy|przejrzeliśmy|widzieliśmy|przeczytaliśmy|otworzyliśmy|przekazaliśmy|dostaliśmy)`), NEAR, within(PL)),
      like(within(String.raw`(?:na|w|z|według|zgodnie z)`), String.raw`\s+(?:\p{L}+ )?`, within(PL), NEAR, within(String.raw`widzę|widzimy|widać|widoczn\p{L}+|wynika|wyraźnie|jasno`)),
      like(within(PL), NEAR, within(String.raw`pokazuj\p{L}+|potwierdza\p{L}*|dowodz\p{L}+|dotarł\p{L}*`)),
      like(within(String.raw`(?:widzę|widzimy|widać)`), NEAR, within(String.raw`(?:na|w)`), String.raw`\s+(?:\p{L}+ )?`, within(PL)),
    ],
    notHere: like(within(String.raw`nie|brak\p{L}*|bez|nigdy|nic|niestety|gdy|kiedy|jak tylko|jeśli|jeżeli|dopóki|po otrzymaniu|proszę|prosimy|czy|potrzebuj\p{L}+|czekamy|zapomni\p{L}+|nasz\p{L}*|jeszcze`)),
  },
]
