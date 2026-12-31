/**
 * Sentences in which somebody with a job does something, or an organisation is a place, a sender or the one who pays: English and German. The other sentences
 * mostly say what somebody is ("I am a nurse"); a letter as often says "the nurse has lost the key". The same is said of people without a job, so that the
 * model does not take every subject for one. The slots are those of `made-up-de.ts`, and `{S}` is a job that
 * is one without a word around it, `{K}` one as German bends it, and `{M}` the title of a film or a book.
 */
const THING = '(the {w}|a {w}|my {w}|it|that|nothing|the key|the door|the letter|the money|the bill|our {w}|the photo|the phone|the form|everything|the rest|me|us|him)'
const DID =
  '(says|said|thinks|thought|knows|knew|found|finds|took|takes|wants|wanted|needs|needed|left|forgot|lost|broke|sold|bought|brought|sent|saw|hid|kept|keeps|has|had|threw away|signed|read|checked|dropped|repaired|hates|likes|loved|picked up|asked about|complained about|paid for|waited for|looked for|laughed at|worried about|explained|refused|stole|moved|opened|closed|cleaned|painted|measured|mentioned|got|ordered|cut|carried|does not want|did not see|never got|could not find|will bring|would like|has to see|is looking for|was given|has already sent)'
const GOES = '(went|goes|came|is coming|has gone|moved|was sent|drove|flew|travels|is flying|returned|walked|ran|has been sent|wants to go|commutes|had to go)'
const WHERE = '(home|to {T}|to {C}|to {R}|from {T}|back|away|upstairs|to the {w}|to {O}|abroad|out|in at {n}|by train|too late|with us)'
const HOW =
  '(ill|right|wrong|here|late|away|busy|new|very kind|rude|on holiday|asleep|on the phone|against it|for it|sure|allergic to {w}|worried|angry|half deaf|on leave|a friend of mine|from {T}|called {F}|off today|the best|not amused|always cheerful|waiting outside|still there|in {T}|my cousin|a bit strange|at the door)'
const TO_US = '(tells|told|asked|rang|helped|warned|charged|owes|calls|visits|showed|promised|sent|paid|gave|believes) (me|us|him|her|them|my mother|{F}|everybody)(| about the {w}| that the {w} is wrong| twice| nothing| to wait| {n} pounds| off)'
const DOES = `(${DID} ${THING}|${GOES} ${WHERE}|(is|was|seems|is not|wasn't|has been|will be|got) ${HOW}|${TO_US})`
const END = '(.|.|.|!| yesterday.| in {d}.|, and now?|, too.|, said {F}.|, you see.| again.|, thank God.| by {d}.|, I think.|, isn’t it?|)'
const WHOSE = '(The|The|The|My|Our|Your|Their|His|Her|One|Another|That|This|A|An|Some|The old|The new|The young|Your so-called|The other|A certain|Every|No)'
const whose = '(the|the|the|my|our|your|their|his|her|a|an|another|that|this|the old|the new|a young|some)'
const NOBODY = '(customer|neighbour|tenant|guest|friend|cousin|witness|child|couple|grandmother|uncle|visitor|stranger|lady next door|man upstairs|other one|family|girl|boy|dog|cat|parrot|caller|buyer|widow|patient|group|team|class|twin|daughter|husband|flatmate|owner|applicant|passenger|pensioner|old man)'
/** Words that are a job in a list, and mostly a thing: `the cleaner leaves white marks`. */
const TOOL =
  '(cleaner|washer|dish washer|dryer|runner|speaker|drawer|cooker|scraper|ruler|counter|hanger|stripper|sprinkler|printer|scanner|reader|tracker|carrier|server|router|mixer|grinder|sweeper|opener|sander|cutter|trimmer|steamer|cooler|heater|freezer|blender|toaster|peeler|shredder|sender|receiver|recorder|player|viewer|browser|editor|driver|monitor|charger|adapter|marker|pointer|binder|folder|stapler|holder|roller|planer|second|model|medium|hammer|poster|timer|register|computer|lighter|boiler|crane|star|trap|extra|double|script|gutter|sleeve|second drawer|floor cleaner|oven cleaner|record player|media player|baker’s yeast|doctor’s note|nurse’s uniform|captain’s chair)'
const RUNS =
  '(leaks|crackles|is broken|clicks|stopped working|leaves marks|leaves white spots|sticks|is stuck|does not light|is too loud|slides on the floor|has a crack|is full|came without a {w}|needs a new {w}|got wet|is in the {w}|fell off|froze|hums|is out of date|won’t start|smells|costs {n}|does not smell|is missing|is out of stock|is for the {w}|came in two parts|was too short|gets hot|lies in the {w}|left a scratch on the {w})'
/** Those that a customer speaks of: for the moment only, and most of us have been one. */
const ROLE = '(agent|assistant|seller|buyer|driver|boss|manager|supplier|caller|recipient|sender|user|owner|member of staff|person in charge|colleague|adviser on duty|delivery man|chat agent|holder of the card|account holder|supervisor)'
const SERVES =
  '(gave me the wrong answer|told me nonsense|has not replied for a week|closed my chat|was rude|will call you back|pays the shipping costs|pays for the return|never came|hung up|promised me a {w}|was friendly|did not ring|has to sign here|left the box outside|could not help|asked for my name|has read the message|will decide|takes no {w}|sent the wrong {w}|answers within {n} days|was in a hurry)'

export const EN_PEOPLE: readonly string[] = `
(The|The|My|Our|Your|This|A|No|Every) ${TOOL} ${RUNS}${END}
(The|The|My|Our|Your|This|A|No|Every) ${TOOL} ${RUNS}${END}
(The|The|My|Our|Your|This|A|No|Every) ${ROLE} ${SERVES}${END}
(The|The|My|Our|Your|This|A|No|Every) ${ROLE} ${SERVES}${END}
(I need|We bought|I'm looking for|Do you sell|She wants|Use|Please send|Is there|I returned|Where is) (a|the|my|another|your) ${TOOL}(| that ${RUNS}| and a ${TOOL}|, not the {w}| for the {w}| with a {w})${END}
(The|A) {w} (on|of|in|for|under|by|next to) the ${TOOL} (is broken|is loose|fell off|costs {n}|is missing)${END}
(Mr {j}|Mrs {j}|Ms {j}|{F} {j}|{j}|The {j}s|Dr {j}) ${DOES}${END}
({j}, {F}|{t}, {F}|{N}, {F}|Name: {j}|Customer: {F} {j}|Signed: {F} {j}|{F} {j}|{j} family)
(Size|Colour|Status|Type|Level|Finish|Quality|Length): (medium|small|{w}|{n}|open|light {w})
${WHOSE} {S} ${DOES}${END}
${WHOSE} {S} ${DOES}${END}
${WHOSE} {S} ${DOES}${END}
${WHOSE} {S} (of|at|from|for|with) {O} ${DOES}${END}
${WHOSE} {S} (in|from) {T} ${DOES}${END}
(Yesterday|Today|At noon|On {d}|Sadly|Meanwhile|Then|Later|Apparently|In the end|Since then) ${whose} {S} ${DOES}${END}
(I think|I hope|We heard|He says|It turned out|It seems|Rumour has it|I'm told|You know) (that |)${whose} {S} ${DOES}${END}
(When|If|While|Because|Until|Before|After|Unless|Since) ${whose} {S} ${DOES}, (we wait|I go|nothing works|tell {F}|it's over|call me)${END}
(I|We|They|{F}|My wife|The child) ${DID} ${whose} {S}${END}
(I|We|They|{F}|My wife|The child) (spoke|talked|went|wrote|listened|sang|ate|drove|argued|agreed|lives|works|travelled|came) (to|with|for|after) ${whose} {S}${END}
(the message|a note|a call|the keys|a letter|the photo|an answer|the bill|greetings|a present) (from|to|for|by|of) ${whose} {S}${END}
(Ask|Tell|Call|Thank|Send|Give|Remind|Warn|Watch|Follow|Pay) (the|our|their|his) {S} (about the {w}|that it's done|the {w}|on {d}|before {d}|again|for me)${END}
(The|That|Our|A) {S} (who|that|you|we|I|they|he) (came|sent|saw|hired|mentioned|recommended|picked it up|lives upstairs|never calls|did the {w}|signed|ordered|spoke to) (is|was|has|says|left|never|could not) (${HOW}|${DID} ${THING})${END}
{P}, (our|the|my|your|their|a|an) {S}, ${DOES}${END}
{F}, (our|the|my|your|their|a|an) {S}, ${DOES}${END}
(My|Our|Her|His|The) (sister|cousin|neighbour|tenant|son|friend|aunt|flatmate|brother-in-law), (a|an) {S}(| from {T}| by trade| at {O}), ${DOES}${END}
{F} (is|was|became|isn't|used to be|will be) (a|an|the|our|my) {S}(| now| there| at {O}| in {T}| from {T}| like me)${END}
(im|i am|i'm|I'm|am) (a|an) {S}( and|,| but|.|) (i |)(need|want|have|work|live|cant|dont) (the {w}|a {w}|nights|in {T}|help|find it)
(No, |Yes, |Well, |Sorry, |Actually, |Hello, |Hi, |)(I'm|I am|he's|she's|she is) (a|an|the) {S}(|, not a {w}|, not an actor| and that's that|, too| at heart|, remember?)${END}
(Retired|Former|Young|Unemployed|Self-employed|Trained|Experienced) {S}(, {n},|) (lives alone in {T}|seeks a {w}|moved from {C}|was found in {T}|with two children)(.|)
{S}, (retired|aged {n}|{n}|unemployed|part-time|{T}|since {d}|at {O}|lives in {T}|born in {C})(.|)
(Attn|For|To|c/o|Signed|Speaker|Caller|Witness|Contact|Reported by|Applicant|Guest|Winner|Patient): (the |our |){S}(|, {P}|, {O}|, {T}|.)
(Wanted|Needed|Vacancy|We're hiring|Open post|Replacement for): {S}(| in {T}| at {O}| from {d}|, full time|.)
(a|the|our) {S}, (a|the|our) {S} and (a|the|two) {S}
{O}'s {S} ${DOES}${END}
(What|How|Why|Where|When) (does|did|can|should|would|is|was|will) (the|our|your|a) {S} (say|do|know|need|want|here|there|get|think|come)( about that| in {T}| now|)?
(Is|Was|Isn't) (the|your|their|that) {S} (${HOW})?
(Has|Did|Does|Will|Can|Could) (the|your|their|a) {S} (see|find|get|know|bring|take|come|found|seen|sent) ${THING}?
(There was|There is|There's|We have|We had|They need|He knows|I met|I married|We became|You want) (a|an|no|another|only one|a good|a real) {S}(| in the {w}| here| at {O}| from {T}| on the bus)${END}
({S}|A {S}|The {S}) (and|or) (a |the |){S}(| of {O}| in {T})
(Two|Three|Several|Many|Most|Some|All|The|Our|These) {K} (${DID} ${THING}|are ${HOW}|are on strike|want more pay|work nights|have left)${END}
(as|like|unlike|without|except|between|against) ${whose} {S}
(my work|my years|a day|her job|life|his time|the training|the exam|a career|a week) as (a|an|the) {S}${END}
I (teach|cook|sing|drive|paint|write). (No|Well|Fine|In fact), I'm (a|an) {S}${END}
${WHOSE} ${NOBODY} ${DOES}${END}
${WHOSE} ${NOBODY} ${DOES}${END}
(When|If|While|Because|Until) ${whose} ${NOBODY} ${DOES}, (we wait|I go|nothing works|tell {F}|it's over)${END}
(I|We|They|{F}) (spoke|talked|went|wrote|sang|ate) (to|with|for) ${whose} ${NOBODY}${END}
${WHOSE} ${NOBODY} (who|that|you|we|I) (came|sent|saw|mentioned|recommended|lives upstairs) (is|was|has|says) (${HOW}|${DID} ${THING})${END}
${WHOSE} {w} (is|was|has|needs|got|comes|costs|makes|smells|looks) ${HOW}${END}
(The|A|My|Our|Your|This|Two) {w} (in|near|from|outside|for|of|to|around) ({T}|{C}|{R}|{T}|{T} and {T}) ${DOES}${END}
(I|We|They|{F}) (saw|lost|found|bought|want|booked|sold|left|own|know) (the|a|our|this) {w} (in|near|from|outside|of) ({T}|{C}|{R})${END}
(from|in|to|near|past|through) {T} (without|with|for|and|on|by|until) (a break|{w}|the {w}|my {w}|us|{d})${END}
(My|Our|Your|The|A|Another) ({T}|{R}|{C}) (postcode|address|number|flat|office|trip|branch|accent|{w}|weather)${END}
(This week|Last week|Tomorrow|First|Next|Today|On {d}) ({T}|{R}|{C}), (then|this week|next week|after that|and then) ({T}|{R}|{C}|the {w}|{T} and {T})${END}
({T}|{R}|{C}) (was|is|has been|seems|got|will be) (too dear for us|too loud for me|a mistake|lovely|full|our last stop|nothing for me|far away|home now)${END}
(Please |)(cancel|book|skip|forget|add|try) ({T}|{R}|{C})${END}
{O} ${DOES}${END}
{O} ${DOES}${END}
(Yesterday|Last year|Today|In {d}|Sadly|Meanwhile|Then|Later|Now|Apparently|Since then|Once again|Quick one:|He says) {O} (${DID} ${THING}|${GOES} ${WHERE}|took over our {w}|still has me as a {S}|merged with {O}|wrote to us|has the wrong {w})${END}
(We|I|They|{F}|My boss) (lost|gave|sold|sent|owe|returned|left|showed|lent|took|rented|offered) (it|the {w}|a {w}|the tender|everything|nothing|the job|{n} pounds|the money|our {w}) (to|for|from|at|back to|with) {O}(, and tell the {S}| in {T}|)${END}
(It|The {w}|The {S}|Everything|My {w}|This {w}|A {S}) (was|is|came|comes|belongs|went|goes) (fitted by|made by|paid by|from|to|back to|with|at|sent by|run by) {O}${END}
{O}, {T}(.|, {d}.|: {n} pieces.|)
(Sender|Return address|From|Venue|Host|Organiser|Booked by|Paid by|Sold to|Deliver to|Site|Insurer|Publisher|School|Club|Shop|Hotel|Place of work|Last employer|Tag|Label|Stamp|Buyer|Guest list|Sponsor): {O}(, {T}|. |, {P}|)
(the bar|the car park|the roof|the door|the kitchen|the lobby|the lift|the boiler|the front desk|the canteen|the stand|the office|the back room|the garden|the sign|the van|the window|the counter|the gate|the hall|the cellar) (of|at|outside|belonging to) (the |){O}(| is locked| in {T}| was open| has been empty since {d})${END}
{O}(, isn't it?| again?| too.| next.| of all people!| once more.|, I think.|, please.|, that's us.|, if you know them.|, {T}, please.)
(We are|We're|This is|It's|You've reached|Greetings from|Hello from|Thanks from|Yours,|Cheers,|It was|That's) (the |){O}(.| in {T}.| again.|, the {w} people.|, a small {w} in {T}.)
{O} (here|speaking|calling|on the line)(.|, {T}.|. Our {w} is broken.|, unit {n}.)
(Dinner|Lunch|A room|A table|A talk|A concert|The party|The fair|A course|Yoga|Choir practice|The {w} show|Closing time|Checkout) at (the |){O}( is on {d}| was a disaster| with {F}| costs {n}|)${END}
(We|They|{F}|My son|The {S}) (met|ate|stayed|sang|worked|trained|married|danced|parked|fell|waited|began|slept) (at|outside|in|behind|near|for) (the |){O}(| in {T}| until {d}| with {F})${END}
(Good news|Bad news|Big day|Oh no|Finally|Hurray|Shame)(!|:|.) (The |){O} (won|lost|closed|said yes|opens again|is moving|burnt down|has a new owner|got it|wants us)(.| in {T}.| on {d}.)
{O} and {O} (want|share|sent|are|have|need|merged|argue about) (the {w}|the same {w}|in court|partners|{O})${END}
(Between|Near|Opposite|Behind|Next to|Above|Under) (the |){O} (and the {w}|and {O}|in {T}|there is a {w}|we found it)${END}
(a customer|a friend|a cousin|somebody|two people|nobody|a girl|the lady|the man) (at|from|of) {O} (${DID} ${THING}|was ${HOW})${END}
(For|At|With|Through|Thanks to|Without) (the |){O}(,|) (I|we) (paint|cook|drive|print|sew|translate|clean|learned a lot|have work|got the {w}|would be lost)( houses| buses| all day| since {d}|)${END}
(The |){O} (may|might|could|should|must|won't|can't|doesn't|didn't|never|hasn't|isn't|will|would) (pay|call|answer|know|have it|deliver|open|like it|sold it|take no cash|help|find out|leave {T})${END}
({F}|{P}|She|He|The {S}) (chairs|runs|founded|owns|left|joined|sued|phoned|represents|supplies|audits|visited|sponsors|loves|cleans for|plays for|swears by) (the |){O}(| in {T}| since {d}| with {F})${END}
(If|When|Once|Because|While|Until|Unless|Although) (the |){O} (pays|agrees|calls|closes|moves|signs|opens|is shut), (we go on|nothing happens|I'll send the {w}|we're lost|so be it)${END}
(the tenants|the members|the staff|the board|the chair|the customers|the patients|the players|the parents|the owner|the back door|the founder) of (the |){O} (${DID} ${THING}|are ${HOW}|voted|left)${END}
(I'm|We're|He's|{F} is|She was) (with|at|from|in|a member of|the owner of|the {S} of|a fan of) (the |){O}(.|, {T}.| these days.| for now.| as well.)
({w}|A {w}|Two {w}|The {w}|Money|Flowers|A cheque|Our tickets|The tag) (from|for|by|to) (the |){O}(|, unpaid| again|, {n} pounds| was here)${END}
(I bought|We got|She has|He sold|They lent me|I need) (a {w}|the {w}|it|two {w}) (at|from|to|for) (the |){O}(| in {T}| last {d}| for {n})${END}
(The {w}|My {S}|{F}|Our {w}|The {S}|Everything|A letter|The wine) (came|comes|is|was|moved|returned|went) {E}${END}
(I|We|They|{F}|My parents) (live|lived|stayed|grew up|work|walked|got lost|bought a {w}|have family) {E}(| with {F}| since {d}|, not {E})${END}
{G} (wants|is|was|has|needs|gets) (it by {d}|snow|a {w}|too much rain|full|next|the {w} first|better)${END}
({R}|{G}|{R}) (and|or) ({R}|{G}|{R})(, you choose|, both are far| in {d}|)${END}
{O} (covers|serves|supplies|delivers to|does not serve|looks after|has shops in) ({R}|{T}|{G}|{R} and {T}|{C})(| as well|, too| since {d}| now)${END}
(No|Any|More|Our) ({w}|{w}) {E}(|, she says|, thank you|, please| this year)${END}
(The|A) (flood|fire|storm|fair|strike|wedding|match|crash) (in|near) ({T}|{R}) (cost us the {w}|was in {d}|closed the road|kept {F} there)${END}
The {j}'s ({w}|yeast|paper|pencil|tape|knife|apron|van|bill) (is|was) ${HOW}${END}
(Judge|Cook|Guide|Guard|Coach|Host|Porter|Pilot|Model|Butcher|Nurse|Groom|Captain|Doctor) (it|them|the {w}|for yourself|for yourselves|nothing|with care) (first|now|whether that is fair|, please|before {d}|until it is soft)${END}
(The|Our|My) (sister|daughter|son|girl|baby|dog|cousin) is called {f}${END}
({f}|{f} {N}) (called|wrote|is here|has the {w}|and {F} are friends)${END}
{O}. (Ever heard of them?|Never again.|{n} years now.|That's the name.|A {w} shop.|Nice people.)
(the film|the song|the book|the game|the play|the painting|the series|the poem) (called |"|){M}
(Page|Chapter|Section|Part|Heading) {n}: {M}
(We watched|I read|She sang|They played|Do you know) "{M}"( on {d}| in {T}| twice|)${END}
`.trim().split('\n')

// ── German ───────────────────────────────────────────────────────────────────

const DING = '(die {w}|das {w}|den {w}|ein {w}|es|das|nichts|den Schlüssel|die Tür|den Brief|das Geld|die Rechnung|unseren {w}|das Foto|das Telefon|alles|den Rest|mich|uns|ihn|sie)'
const TAT =
  '(sagt|sagte|denkt|weiß|wusste|fand|findet|nahm|nimmt|will|wollte|braucht|brauchte|vergaß|verlor|verkauft|verkaufte|kaufte|brachte|bringt|schickte|schickt|sah|sieht|behielt|hat|hatte|unterschrieb|las|prüfte|reparierte|hasst|mag|liebte|holte|bezahlt|bezahlte|sucht|suchte|erklärte|stahl|öffnete|schloss|putzt|malte|misst|bekam|bekommt|bestellt|schneidet|trägt|kennt|empfiehlt|versteht|meldete|zeigte|erwähnte|möchte|verlangt|vermisst)'
const ZEIT = '(| gestern| heute| nicht| nie| schon| am {d}| im {d}| immer noch| noch nicht| zweimal| wieder| leider| dort)'
const GETAN = '(verloren|gefunden|vergessen|verkauft|gebracht|geschickt|unterschrieben|bestellt|repariert|gesehen|genommen|erzählt|bezahlt|geöffnet|gestohlen|gekündigt|angerufen|geholfen|abgesagt|abgenommen|erklärt|gemalt|gemessen|empfohlen|gegessen|geweint)'
const GEHT = '(ging|geht|kam|kommt|zog|fährt|fuhr|fliegt|flog|reist|musste|muss|darf|wechselt|flüchtete)'
const WOHIN = '(nach Hause|nach {T}|nach {C}|nach {R}|aus {T}|zurück|weg|nach oben|zu {O}|ins Ausland|raus|um {n} Uhr|mit dem Zug|zu spät|mit uns|in Rente)'
const WIE = '(krank|im Recht|da|zu spät|weg|beschäftigt|neu|sehr nett|unfreundlich|im Urlaub|am Telefon|dagegen|dafür|sicher|allergisch gegen {w}|besorgt|wütend|fast taub|ein Freund von mir|aus {T}|heute frei|der Beste|immer fröhlich|noch dort|in {T}|mein Cousin|etwas seltsam|an der Tür|schuld|verreist|einverstanden)'
const UNS = '(hilft|half|sagt|sagte|riet|droht|gab|schuldet|verspricht|erzählte|schrieb|zeigte|glaubt|empfahl) (mir|uns|ihm|ihr|ihnen|meiner Mutter|{F}|allen)(| nichts| von der {w}| das {w}| alles| zu warten| {n} Euro| den {w})'
const MACHT = `(${TAT} ${DING}${ZEIT}|${GEHT} ${WOHIN}|(ist|war|scheint|bleibt|wird) ${WIE}|(hat|hatte) ${DING} ${GETAN}|(will|kann|soll|muss|darf|möchte) ${DING}${ZEIT} (haben|sehen|holen|reparieren|kaufen|wissen|verkaufen|unterschreiben|bringen)|${UNS})`
/** With the verb at the end, behind `dass` and `der`. */
const GEMACHT = `(${DING} (hat|findet|braucht|sucht|will|kennt|verkauft|bringt|holte|verlor|nahm|bezahlt)|${WIE} (ist|war|bleibt)|(nach {T}|weg|nach Hause|zu {O}) (geht|ging|zieht|fährt|will)|${DING} ${GETAN} hat)`
const ENDE = '(.|.|.|!|, und jetzt?|, sagt {F}.|, glaube ich.|, oder?|, zum Glück.| und {F} auch.|)'
const WESSEN = '(Der|Die|Der|Die|Mein|Meine|Unser|Unsere|Ihr|Ihre|Deren|Dessen|Sein|Seine|Ein|Eine|Irgendein|Der alte|Die neue|Der junge|Ihr sogenannter|Der andere|Jeder|Kein|Dieser|Diese)'
const wessen = '(der|die|der|die|mein|meine|unser|unsere|ihr|ihre|deren|sein|seine|ein|eine|der alte|die neue|dieser|irgendein)'
const wessens = '(den|dem|des|einen|einem|eines|meinem|unserem|unseren|unseres|ihrem|ihres|diesem|jedem|deinem|seinem|zwei|allen)'
const NIEMAND = '(Kunde|Kundin|Nachbar|Nachbarin|Mieter|Mieterin|Gast|Freund|Freundin|Cousine|Zeuge|Kind|Paar|Großmutter|Onkel|Besucher|Fremde|Frau von nebenan|Mann von oben|Familie|Mädchen|Junge|Hund|Katze|Papagei|Anrufer|Käufer|Witwe|Patient|Patientin|Gruppe|Klasse|Zwilling|Tochter|Mitbewohner|Besitzer|Bewerber|Fahrgast|Rentnerin|Alte)'
/** Words that are a job in a list, and mostly a thing: `die Leiter lehnt an der Wand`. */
const GERAET =
  '(Reiniger|Drucker|Strahler|Rechner|Trockner|Entsafter|Kocher|Läufer|Lüfter|Schreiber|Öffner|Halter|Träger|Zeiger|Melder|Ständer|Regler|Schieber|Spender|Verteiler|Wächter|Sender|Empfänger|Lader|Kühler|Stecker|Schalter|Teller|Becher|Eimer|Hammer|Bohrer|Hefter|Locher|Ordner|Füller|Kleber|Filter|Mixer|Toaster|Roller|Koffer|Keller|Scheibenwischer|Muskelkater|Backofenreiniger|Wasserkocher|Dampfreiniger|Taschenrechner|Akkuschrauber|Deckenstrahler|Hocker|Artikel|Wecker|Schrauber|Leser|Abzieher|Treiber|Kopierer|Scanner|Player|Schuhspanner)'
const LEITER = '(Die Leiter|Eine Leiter|Unsere Leiter|Meine Leiter|Keine Leiter|Diese Leiter|Die alte Leiter|Die Klappleiter|Die Trittleiter)'
const GERAETE =
  '(ist kaputt|tropft|knackt|klickt|hinterlässt Flecken|zieht kein Papier ein|lehnt an der Wand|steht im {w}|hat nur vier Sprossen|hat einen Riss|ist voll|kam ohne {w}|braucht einen neuen {w}|ist nass geworden|liegt im {w}|ist abgefallen|hängt sich auf|brummt|startet nicht|riecht|kostet {n} Euro|fehlt|ist ausverkauft|passt zum {w}|war zu kurz|wird heiß|fährt nicht hoch|klemmt|ist weg|zeigt nach unten|wackelt|leuchtet nicht)'
const ROLLE = '(Verkäufer|Käufer|Assistent|Agent|Mitarbeiter|Karteninhaber|Fahrer|Chef|Kollege|Anrufer|Empfänger|Absender|Vermieter|Sachbearbeiter|Kundenbetreuer|Nutzer|Besitzer|Chat-Agent|Kontoinhaber|Lieferant|Zusteller|Vorgesetzte|Betreuer|Ansprechpartner)'
const DIENT =
  '(antwortet seit einer Woche nicht|hat mir Unsinn erzählt|hat den Chat beendet|war unhöflich|ruft Sie zurück|zahlt den Versand|zahlt die Rücksendung|kam nie|hat aufgelegt|hat mir ein {w} versprochen|war freundlich|hat nicht geklingelt|muss hier unterschreiben|stellte das Paket vor die Tür|konnte nicht helfen|fragte nach meinem Namen|hat die Nachricht gelesen|entscheidet am {d}|nimmt kein {w}|schickte das falsche {w}|antwortet in {n} Tagen|hatte es eilig|ist anstrengend)'

export const DE_PEOPLE: readonly string[] = `
(Der|Der|Mein|Unser|Ihr|Dieser|Ein|Kein|Jeder) ${GERAET} ${GERAETE}${ENDE}
(Der|Der|Mein|Unser|Ihr|Dieser|Ein|Kein|Jeder) ${GERAET} ${GERAETE}${ENDE}
${LEITER} ${GERAETE}${ENDE}
(Der|Der|Mein|Unser|Ihr|Dieser|Ein|Kein|Jeder) ${ROLLE} ${DIENT}${ENDE}
(Der|Der|Mein|Unser|Ihr|Dieser|Ein|Kein|Jeder) ${ROLLE} ${DIENT}${ENDE}
(Ich brauche|Wir kauften|Ich suche|Verkaufen Sie|Sie will|Nehmen Sie|Bitte schicken Sie|Drehen Sie|Ich habe|Wo ist) (einen|den|meinen|noch einen|Ihren|keinen) ${GERAET}(|, der ${GERAETE}| und einen ${GERAET}|, nicht den {w}| für das {w}| mit {w}| nach unten)${ENDE}
(Auf|Neben|Hinter|Unter|An) der Leiter (steht|liegt|hängt|fehlt|klebt) (ein {w}|nichts|die {w}|ein Eimer)${ENDE}
(Unser Nachbar|{F}|Ich|Der {S}) (hat sich|habe mir) die Leiter (geliehen|geholt|gebaut)${ENDE}
(Der|Die|Das) {w} (am|im|vom|für den|unter dem|neben dem) ${GERAET} (ist kaputt|ist locker|fehlt|kostet {n} Euro|ist abgefallen)${ENDE}
(Herr {j}|Frau {j}|{F} {j}|{j}|Familie {j}|Dr. {j}) ${MACHT}${ENDE}
({j}, {F}|{t}, {F}|{N}, {F}|Name: {j}|Kunde: {F} {j}|Unterschrift: {F} {j}|{F} {j}|Familie {j}|{F} {j} und {F} {j})
(Farbe|Größe|Betreff|Status|Art|Zustand|Länge|Grund): (medium|klein|falscher {w}|falscher Artikel|{n}|offen|Signal{w}|Ihr {w}|defekter {w})
(Der|Die|Das|Ein|Eine) {a} (im {w}|auf dem {w}|vom {d}|) (war|ist|bleibt|wurde) (faul|warm|leer|alt|teuer|kalt|zu groß|nass|noch gut|schon weg)${ENDE}
${WESSEN} {S} ${MACHT}${ENDE}
${WESSEN} {S} ${MACHT}${ENDE}
${WESSEN} {S} ${MACHT}${ENDE}
${WESSEN} {S} (von|bei|der|des|vom) {O} ${MACHT}${ENDE}
${WESSEN} {S} (in|aus) {T} ${MACHT}${ENDE}
(Gestern|Heute|Mittags|Am {d}|Leider|Inzwischen|Dann|Später|Angeblich|Am Ende|Seitdem|Früher|Jetzt) (hat|will|war|ist|kam|muss|braucht|kann) ${wessen} {S} (${DING} ${GETAN}|${WIE}|${WOHIN}|${DING})${ENDE}
(Ich glaube|Ich hoffe|Wir hörten|Er sagt|Es heißt|Man sagt|Sie wissen ja|Es stimmt|Schade), dass ${wessen} {S} ${GEMACHT}${ENDE}
(Wenn|Weil|Während|Bis|Bevor|Nachdem|Da|Falls|Als|Seit|Obwohl) ${wessen} {S} ${GEMACHT}, (warten wir|gehe ich|geht nichts|sag es {F}|ist es vorbei|rufen Sie mich an)${ENDE}
${WESSEN} {S}, (der|die|den|dem) ${GEMACHT}, ${MACHT}${ENDE}
(Ich|Wir|{F}|Meine Frau|Das Kind) (sah|kenne|kennen|fragte|suche|suchen|bezahle|treffe|traf|brauche|hörte|vermisse|heiratete|verklagt) ${wessens} {K}${ZEIT}${ENDE}
(Ich|Wir|{F}|Meine Frau|Das Kind) (war|sprach|spreche|ging|schrieb|lebe|arbeite|sang|fuhr|stritt|wohne|half) (mit|bei|für|neben|nach|gegen) ${wessens} {K}${ENDE}
(die Nachricht|eine Notiz|ein Anruf|die Schlüssel|ein Brief|das Foto|die Antwort|die Rechnung|Grüße|die Aussage|die Tasche|das Auto|der Chef|die Frau) (von|für|an|) ${wessens} {K}${ENDE}
(Sagen Sie|Geben Sie|Schreiben Sie|Bitte helfen Sie|Danken Sie|Zeigen Sie) (es |das |)(dem|unserem|Ihrem|diesem) {K}(, dass die {w} fehlt| bis {d}| bitte| nicht|)${ENDE}
(Fragen|Rufen|Bezahlen|Suchen|Informieren|Warnen) Sie (den|unseren|die|diesen) {K}( nach dem {w}| am {d}| bitte| sofort|)${ENDE}
{P}, (unser|unsere|der|die|mein|meine|ein|eine|Ihre) {S}, ${MACHT}${ENDE}
{F}, (unser|unsere|der|die|mein|meine|ein|eine) {S}, ${MACHT}${ENDE}
(Meine|Unsere|Ihre|Seine) (Schwester|Cousine|Nachbarin|Mieterin|Freundin|Tante|Schwägerin), (eine|gelernte|früher|heute) {S}(| aus {T}| von Beruf| bei {O}), ${MACHT}${ENDE}
{F} (ist|war|wurde|bleibt|wird) (|ein|der|die|unser|unsere|mein) {S}(| geworden| dort| bei {O}| in {T}| aus {T}| wie ich)${ENDE}
(ich bin|bin|Bin|ich war) (|ein|eine) {S}( und|,| aber|.|) (brauche|suche|habe|arbeite|wohne|hab) (die {w}|ein {w}|nachts|in {T}|hilfe|das nicht gefunden)
(Nein, |Ja, |Also, |Entschuldigung, |Hallo, |)(ich bin|er ist|sie ist|ich war) (|der|die|ein|eine|nur|doch) {S}(|, kein {w}|, nicht Schauspieler| und fertig|, auch| im Herzen|, wissen Sie noch)${ENDE}
(Ehemaliger|Ehemalige|Junge|Arbeitslose|Selbstständiger|Gelernte|Erfahrener|Pensionierter) {S}(, {n},|) (lebt allein in {T}|sucht {w}|kommt aus {C}|wurde in {T} gefunden|mit zwei Kindern)(.|)
{S}, (in Rente|{n} Jahre|{n}|arbeitslos|in Teilzeit|{T}|seit {d}|bei {O}|lebt in {T}|geboren in {C}|ledig|zwei Kinder)(.|)
(z. Hd.|Für|An|Unterschrift|Redner|Anrufer|Zeuge|Kontakt|Gemeldet von|Bewerberin|Gast|Gewinner|Patient|Ansprechpartnerin|Eingetragen als): (der |die |){S}(|, {P}|, {O}|, {T}|.)
(Gesucht|Wir suchen|Stelle frei|Offene Stelle|Ersatz für|Aushilfe): {S}(| in {T}| bei {O}| ab {d}|, Vollzeit|.)
(ein|der|unser) {S}, (eine|die|unsere) {S} und (ein|der|zwei) {S}
(Was|Wie|Warum|Wo|Wann|Wen) (sagt|macht|weiß|braucht|will|kommt|ist|war|soll) (der|die|unser|Ihr|Ihre|ein) {S}( dazu| in {T}| jetzt| denn|)?
(Ist|War|Wäre) (der|die|Ihr|Ihre|deren) {S} ${WIE}?
(Hat|Kann|Will|Soll|Darf) (der|die|Ihr|Ihre|ein) {S} ${DING} (sehen|holen|bekommen|gesehen|gefunden|bringen|haben)?
(Es gab|Es gibt|Wir haben|Wir hatten|Man braucht|Ich kenne|Ich traf|Dort sitzt|Hier fehlt) (einen|eine|keinen|noch eine|nur einen|einen guten|eine echte) {K}(| im {w}| hier| bei {O}| aus {T}| im Bus)${ENDE}
(Der|Die|Ein|Eine) {S} (und|oder) (der|die|ein|eine) {S}(| von {O}| in {T})
(Zwei|Drei|Mehrere|Viele|Die meisten|Einige|Alle|Die|Unsere|Diese) {K} (haben ${DING} ${GETAN}|sind ${WIE}|streiken|wollen mehr Lohn|arbeiten nachts|sind weg)${ENDE}
(meine Arbeit|meine Jahre|ein Tag|ihr Beruf|das Leben|seine Zeit|die Ausbildung|die Prüfung|eine Woche|nur einmal) als {S}${ENDE}
Ich (unterrichte|koche|singe|fahre|male|schreibe). (Nein|Na gut|Genauer), ich bin {S}${ENDE}
${WESSEN} ${NIEMAND} ${MACHT}${ENDE}
${WESSEN} ${NIEMAND} ${MACHT}${ENDE}
(Wenn|Weil|Während|Bis|Bevor|Nachdem|Falls) ${wessen} ${NIEMAND} ${GEMACHT}, (warten wir|gehe ich|geht nichts|sag es {F}|ist es vorbei)${ENDE}
(Ich|Wir|{F}|Meine Frau) (war|sprach|ging|schrieb|wohne|half) (mit|bei|für|neben) (dem|der|einer|einem|unserem) ${NIEMAND}${ENDE}
${WESSEN} {w} (ist|war|scheint|bleibt|riecht|kostet|braucht|klingt) ${WIE}${ENDE}
(Der|Die|Das|Mein|Ihre) {w} ${MACHT}${ENDE}
(Der|Die|Das|Ein|Eine|Mein|Unser|Unsere|Ihr|Beim|Zum|Im) {w} (in|bei|aus|von|vor|nach) ({T}|{C}|{R}|{T}|{T} und {T}) ${MACHT}${ENDE}
(Ich|Wir|Sie|{F}) (sah|verlor|fand|kaufte|wollen|buchten|verkaufte|kenne|haben) (die|das|den|ein|unseren) {w} (in|bei|aus|von|vor) ({T}|{C}|{R})${ENDE}
(Sagen|Geben|Schreiben) Sie (dem|der) {w} in ({T}|{C}|{R}), dass ${GEMACHT}${ENDE}
(von|in|nach|bei|hinter|durch|ab|bis) {T} (ohne|mit|für|und|am|zum|um) (Pause|{w}|{w}|uns|{n} Uhr|Umsteigen) (durchgefahren|gefahren|weiter|angekommen|geblieben|)${ENDE}
(Diese Woche|Letzte Woche|Morgen|Zuerst|Heute|Am {d}|Dann) ({T}|{R}|{C}), (dann|diese Woche|nächste Woche|danach|später) ({T}|{R}|{C}|das {w}|{T} und {T})${ENDE}
({T}|{R}|{C}) (war|ist|bleibt|wurde|wird) (uns zu teuer|mir zu laut|ein Fehler|schön|voll|unser letzter Halt|nichts für mich|weit weg|jetzt Heimat)${ENDE}
(Bitte |)(stornieren|buchen|streichen|vergessen|ergänzen) Sie ({T}|{R}|{C})${ENDE}
({F}|Er|Sie|Ich|Mein Bruder|Unsere Mieterin) (ist|war|bin) von (Haus aus|Beruf) {S}${ENDE}
(In|Aus|Auf|An|Von|Am|Vom) (der |dem |den |){R} (kam|kommt|gibt es|war|blieb|wohnt|holte) (ich|das {w}|nichts|er|die {w})${ENDE}
{O} ${MACHT}${ENDE}
{O} ${MACHT}${ENDE}
(Gestern|Letztes Jahr|Heute|Im {d}|Leider|Inzwischen|Dann|Später|Jetzt|Angeblich|Seitdem|Wieder einmal) (hat|will|war|kam|muss|braucht|kann|übernahm|führt) {O} (${DING} ${GETAN}|${WIE}|${WOHIN}|${DING}|unseren {w})${ENDE}
(Ich glaube|Er sagt|Es heißt|Man sagt|Sie wissen ja|Schade|Wenn|Weil|Falls|Seit), (dass |)(die |das |der |){O} ${GEMACHT}${ENDE}
(Wir|Ich|Sie|{F}|Mein Chef) (verloren|gab|verkaufte|schickte|schulde|zeigte|lieh|brachte|bot|zahlte) (es|das {w}|ein {w}|den Auftrag|alles|nichts|{n} Euro|das Geld|unseren {w}) (an|bei|von|zu|dem|der|zur|zum|an die|an das) {O}(, und das dem {S}| in {T}|)${ENDE}
(Es|Das {w}|Der {S}|Alles|Mein {w}|Dieses {w}|Eine {S}|Die Rechnung) (wurde|ist|kam|kommt|gehört|ging|geht) (von|zu|zur|zum|an|bei|der|dem|vom|beim) {O}(| eingebaut| bezahlt| geschickt| zurück| nach {T}| bekommen)${ENDE}
(Den Zuschlag|Den Auftrag|Das Geld|Die Rechnung|Das {w}) (hat|bekam|bekommt|zahlt|will|kann) (leider |jetzt |an |)(die |das |der |){O}(| bekommen| zurück| gehen| gewonnen)${ENDE}
{O}, {T}(.|, {d}.|: {n} Stück.|)
(Absender|Rücksendung an|Von|Ort|Gastgeber|Veranstalter|Gebucht von|Bezahlt von|Verkauft an|Lieferung an|Baustelle|Versicherung|Verlag|Schule|Verein|Laden|Hotel|Arbeitsstelle|Letzter Arbeitgeber|Anhänger|Etikett|Stempel|Käufer|Träger|Sponsor|Bauherr): {O}(, {T}|. |, {P}|)
(die Bar|der Parkplatz|das Dach|die Tür|die Küche|der Aufzug|der Kessel|der Empfang|die Kantine|der Stand|das Büro|das Hinterzimmer|der Garten|das Schild|der Wagen|das Fenster|die Theke|das Tor|der Saal|der Keller|der Vorstand|die Kasse) (von|vom|bei|vor|der|des|im|am) {O}(| ist zu| in {T}| war offen| steht seit {d} leer)${ENDE}
{O}(, oder?| schon wieder?| auch.| als Nächstes.| natürlich!| noch einmal.|, glaube ich.|, bitte.|, das sind wir.|, falls Sie die kennen.|, {T}, bitte.)
(Wir sind|Hier ist|Hier spricht|Das ist|Grüße von|Danke von|Ihre|Ihr|Es war|Es grüßt|Hier meldet sich) (die |das |der |){O}(.| in {T}.| noch einmal.|, die mit den {w}.|, ein kleiner {w} in {T}.)
{O} (hier|am Apparat|am Telefon)(.|, {T}.|. Unser {w} ist kaputt.|, Halle {n}.)
(Das Essen|Ein Zimmer|Ein Tisch|Ein Vortrag|Das Konzert|Die Feier|Der Kurs|Yoga|Die Chorprobe|Der {w}|Das Fest) (im|bei|beim|in der|bei der|vor dem) {O} (ist am {d}|war furchtbar|mit {F}|kostet {n}|fällt aus)${ENDE}
(Wir|Sie|{F}|Mein Sohn|Der {S}) (trafen uns|aß|schlief|singt|arbeitet|übt|heiratet|tanzt|parkt|stürzte|wartet|begann) (im|bei|beim|in der|bei der|vor dem|vor der|hinter dem|am) {O}(| in {T}| bis {d}| mit {F})${ENDE}
(Gute Nachricht|Schlechte Nachricht|Großer Tag|Oh nein|Endlich|Hurra|Schade)(!|:|.) (Die |Das |Der |){O} (hat gewonnen|hat verloren|schließt|sagt ja|öffnet wieder|zieht um|ist abgebrannt|hat neue Besitzer|will uns)(.| in {T}.| am {d}.)
{O} und {O} (wollen|teilen|schickten|sind|haben|brauchen) (die {w}|dasselbe {w}|vor Gericht|Partner|fusioniert)${ENDE}
(Zwischen|Neben|Gegenüber|Hinter|Über|Unter|Vor) (dem |der |){O} (und dem {w}|und {O}|in {T}|gibt es ein {w}|haben wir es gefunden)${ENDE}
(ein Kunde|eine Freundin|jemand|zwei Leute|niemand|ein Mädchen|die Dame|der Herr|eine Frau) (von|vom|bei|aus|von der) {O} (hat ${DING} ${GETAN}|war ${WIE})${ENDE}
(Für|Bei|Mit|Durch|Dank|Ohne) (die |das |der |dem |den |){O} (male|koche|fahre|drucke|nähe|übersetze|putze|habe|hatte|wäre) ich (Häuser|den ganzen Tag|seit {d}|viel gelernt|Arbeit|das {w} bekommen|verloren)${ENDE}
(Die |Das |Der |){O} (kann|könnte|soll|sollte|muss|will|darf|wird|würde) (das |nicht |nie |uns |)(bezahlen|anrufen|antworten|wissen|haben|liefern|öffnen|helfen|bestätigen|{T} verlassen)${ENDE}
({F}|{P}|Sie|Er|Der {S}) (leitet|führt|gründete|besitzt|verließ|verklagt|vertritt|beliefert|prüft|besucht|unterstützt|liebt|kennt|mietet) (die |das |den |){O}(| in {T}| seit {d}| mit {F})${ENDE}
(Wenn|Sobald|Weil|Während|Bis|Falls|Obwohl|Dass) (die |das |der |){O} (zahlt|zustimmt|anruft|schließt|umzieht|unterschreibt|öffnet|zu ist|nicht liefert), (geht es weiter|passiert nichts|schicke ich die {w}|sind wir verloren|ist mir egal)${ENDE}
(die Mieter|die Mitglieder|das Personal|der Vorstand|die Kunden|die Patienten|die Spieler|die Eltern|der Besitzer|die Hintertür|die Gründerin) (von|des|der|vom) {O} (haben ${DING} ${GETAN}|sind ${WIE}|stimmten ab)${ENDE}
(Ich bin|Wir sind|Er ist|{F} ist|Sie war) (bei|von|vom|im|Mitglied bei|Mitglied im|Besitzer von|{S} bei|{S} im|Fan von) (der |dem |den |){O}(.|, {T}.| zurzeit.| im Moment.| und das gern.)
({w}|Ein {w}|Zwei {w}|Die {w}|Geld|Blumen|Ein Scheck|Unsere Karten|Der Anhänger) (von|für|an|vom|der|des) {O}(|, unbezahlt| schon wieder|, {n} Euro| war da)${ENDE}
(Ich kaufte|Wir bekamen|Sie hat|Er verkaufte|Man lieh mir|Ich brauche) (ein {w}|die {w}|es|zwei {w}) (bei|von|für|beim|vom) (der |dem |){O}(| in {T}| am {d}| für {n} Euro)${ENDE}
(Das {w}|Mein {S}|{F}|Unsere {w}|Der {S}|Alles|Ein Brief|Der Wein) (kam|kommt|ist|war|zog|geht) {E}( herüber| zurück|)${ENDE}
(Ich|Wir|{F}|Meine Eltern) (lebe|leben|wohnten|wuchs auf|arbeite|wandern|haben Familie|kauften ein {w}) {E}(| mit {F}| seit {d}|, nicht {E})${ENDE}
{G} (will|ist|war|hat|braucht|bekommt|wartet auf) (es bis {d}|Schnee|ein {w}|zu viel Regen|voll|als Nächstes dran|das {w} zuerst|schöner)${ENDE}
(und|aber|denn|auch) {G} (will|sagt|möchte|findet|hofft), dass (wir das {w} bringen|{F} kommt|es bis {d} dauert)${ENDE}
({R}|{G}|{R}) (und|oder) ({R}|{G}|{R})(, Sie wählen|, beides ist weit| im {d}|)${ENDE}
{O} (beliefert|versorgt|betreut|bedient|kennt) (auch |nur |ganz |)({R}|{T}|{G}|{R} und {T}|{C})(| mit| seit {d}| jetzt)${ENDE}
(Kein|Mehr|Unser|Der erste|Der zweite|Ein) ({w}|{S}) (kam |kommt |war |)(aus|in|von|für) ({R}|{T}|{C}) (ohne|mit) ({w}|dem {w})(| an)${ENDE}
(Beim|Nach dem|Seit dem|Vor dem) (Hochwasser|Brand|Sturm|Umzug|Streik|Stau|Konzert|Erdbeben|Fest) (in|bei|vor) ({T}|{R}) (haben wir uns kennengelernt|fehlt das {w}|war alles zu|kam {F} zu uns)${ENDE}
(Unsere|Meine|Ihre|Seine) (Tochter|Schwester|Cousine|Katze|Enkelin) heißt {f}${ENDE}
(Unser|Mein|Ihr) (Sohn|Bruder|Hund|Enkel|Neffe) heißt {f}${ENDE}
({f}|{f} {N}) (rief an|schreibt|ist da|hat das {w}|und {F} sind Freunde)${ENDE}
(An|Bei|Hinter|Vor|Neben) (der|dem) (Kirche|Schule|Bank|Post|Brücke|Ampel|Apotheke|Mühle|Klinik|Kreuzung) (links|rechts|geradeaus|vorbei|wenden)( und dann (den Berg hinauf|über die Brücke|bis zum {w}|{n} Meter)|)${ENDE}
(Das|Ein|Dieses|Jedes) (Glas|Haus|Werk|Museum|Hotel|Theater|Amt|Büro|Café|Kino|Labor|Zentrum) (wird warm|war leer|ist zu|ist kaputt|hat einen Sprung|liegt im {w}|öffnet um {n}|gehört uns)${ENDE}
(Ist es normal|Stimmt es|Kann es sein|Schade), dass (das|ein) (Glas|Haus|Hotel|Museum|Werk|Theater|Büro) (warm wird|leer ist|zu ist|so laut ist|um {n} schließt)(?|${ENDE})
{O}. (Schon einmal gehört?|Nie wieder.|{n} Jahre jetzt.|So heißt das.|Ein {w}-Laden.|Nette Leute.)
(der Film|das Lied|das Buch|das Spiel|das Stück|das Bild|die Serie|das Gedicht) (mit dem Titel |„|"|){M}
(Seite|Kapitel|Abschnitt|Teil|Überschrift) {n}: {M}
(Wir sahen|Ich las|Sie sang|Kennen Sie) „{M}“( am {d}| in {T}| zweimal|)${ENDE}
`.trim().split('\n')
