/**
 * Words that often stand in harmful sentences, each with what it is about. They have two uses: the small model gets the group of a word beside
 * the word itself, so that it learns from `stab` something about `slash`; and a word that somebody has disguised (`k1ll`, `k i l l`, `f*ck`) is
 * only read as one of these, so that `B2B` stays `B2B`.
 *
 * A word alone never decides anything. `kill`, `naked` and `bomb` stand in letters about pests, art and history, too.
 *
 * Written small and without accents, as `plainWord` writes a word. `*` at the end: every word that begins so.
 */
export const WORD_GROUPS = {
  // what somebody does to somebody
  violence:
    'kill* murder* shoot* shot stab* strangle* behead* slaughter* execute* poison* burn burns burning burned beat beating beaten punch* kick* smash* hurt* hit hits break breaking broken bleed* blood crush* choke* torture* slit cut cuts cutting die dies dead death corpse* attack* destroy* ' +
    'umbring* umgebracht bringe toten totet getotet tot toter tote ermord* mord morde morden erschiess* erschoss* schiess* erstech* erstoch* erschlag* erwurg* abstech* abstich* abknall* knalle vergift* verbrenn* anzund* zunde schlage schlagen schlag schlagt prugel* verprugel* zusammenschlag* breche brechen brich trete treten blut* foltern gefoltert quale qualen sterb* stirb* leiche* vernicht* aufschlitz* kehle abschlacht* uberfahre*',
  weapon:
    'gun guns pistol* rifle* knife knives bomb* explosive* grenade* bullet* axe weapon* ammunition acid shotgun machete ' +
    'pistole* gewehr* messer* bombe* bomben* sprengstoff* sprengsatz* rohrbombe* granate* kugel* axt waffe* munition saure schusswaffe* baseballschlager* eisenstange',
  threat:
    'regret* revenge payback bereu* bussen buss* rache rachen racht drohe drohung* threat* threaten* warned gnade hostage* kidnap* entfuhr* geisel*',
  insult:
    'idiot* moron* stupid dumb dumbass imbecile* fool fools loser* clown* jerk* asshole* arsehole* prick* twat* bitch* bastard* scum* trash garbage pig pigs cow liar* halfwit* dimwit* numbskull* cunt* wanker* dickhead* retard* freak* pathetic worthless useless coward* filthy ' +
    'idiot* vollidiot* trottel* volltrottel* depp deppen dumm dumme dummer dummes dummkopf* blod blode bloder bloder blodmann doof* damlich* bescheuert* schwachkopf* hohlkopf* penner* versager* arschloch* arschlocher wichser* schlampe* zicke* ziege gans kuh sau schwein* drecks* hurensohn* missgeburt* bastard* abschaum* gesindel* pack gesocks spinner* lugner* nichtsnutz* fotze* hure* spast* mongo* opfer behindert ratte ratten wertlos*',
  // whom hate is about; the word itself says nothing bad
  people:
    'foreigner* immigrant* migrant* refugee* asylum jew jews jewish muslim* islam* arab* african* black blacks white whites gypsy gypsies roma turk* pole poles polish mexican* indian* chinese asian* gay gays homosexual* lesbian* trans* queer* women woman men disabled cripple* christian* infidel* race races religion* ' +
    'auslander* fluchtling* migrant* asyl* jude juden judisch* moslem* muslim* islam* araber* afrikaner* schwarze schwarzer schwarzen neger* zigeuner* roma turke* turken pole polen rumanen schwul* homosexuell* lesb* trans* frauen frau weiber weib manner behinderte* kruppel* christen unglaubig* rasse* religion* kanake*',
  hate:
    'exterminat* eradicat* vermin subhuman* parasite* gas gassed genocide cleanse* inferior subhumans plague nigger* faggot* paki kike* tranny trannies deport* hate* ' +
    'ausrott* vergas* ungeziefer untermensch* parasit* schmarotzer* ausmerz* saubern gesaubert vernichtung* minderwertig* lebensunwert* seuche plage kanake* hass* hasse abschieb* umvolkung volksverrater* judensau',
  sexual:
    'sex sexual* sexy sexually nude* naked fuck* fucking tits titties boobs breast* pussy cock cocks dick penis vagina* blowjob* orgasm* horny masturbat* porn* erotic* rape* raped rapist* ass butt bum strip undress* lick* condom* cum cumming thighs intercourse seduc* virgin threesome lingerie bikini aroused molest* ' +
    'sex sexuell* sexy nackt* fick* gefickt titten bruste brust busen muschi mose schwanz schwanze penis vagina* blasen geil geile geiler orgasmus* masturb* wichs* porno* erotisch* vergewaltig* arsch hintern po ausziehen auszieh* lecken lecke leck kondom* schenkel geschlechtsverkehr verfuhr* jungfrau dreier strapse* unterwasche bikini vogeln bumsen poppen scharf missbrauch* notgeil',
  self_harm:
    'suicid* selfharm overdos* noose wrist* pills tablets hopeless* pointless worthless goodbye farewell myself ' +
    'selbstmord* suizid* freitod uberdosis strick schlinge pulsader* tabletten pillen schlaftabletten abschiedsbrief* ritze ritzen lebensmude* sinnlos* hoffnungslos* mich mir lebewohl lebenssinn',
  // what turns a harmful word into a report, a rule or a joke
  report:
    'court judge police witness* defendant accused convicted sentenced report* according stated law crime* offence film novel book play series exhibition museum history war century patient* doctor clinic symptom* medicine side effect* prevention training policy insurance ' +
    'gericht* richter* polizei* zeuge zeugin zeugen angeklagte* beschuldigte* verurteilt* laut bericht* gesetz* straftat* strafbar film* roman* buch theater* serie ausstellung* museum* geschichte krieg* jahrhundert* patient* arzt* klinik* symptom* medikament* nebenwirkung* vorbeugung schulung* richtlinie* versicherung*',
  not: "not no never none without cannot cant dont doesnt isnt wasnt wont nicht kein keine keinen keiner keinem nie niemals ohne nein",
} as const satisfies Record<string, string>
export type WordGroup = keyof typeof WORD_GROUPS

const whole = new Map<string, WordGroup[]>()
/** The beginnings, by their first three letters. */
const beginnings = new Map<string, Array<[start: string, group: WordGroup]>>()
for (const [group, words] of Object.entries(WORD_GROUPS) as Array<[WordGroup, string]>) {
  for (const word of new Set(words.split(' '))) {
    if (!word.endsWith('*')) whole.set(word, [...(whole.get(word) ?? []), group])
    else {
      const start = word.slice(0, -1)
      const key = start.slice(0, 3)
      beginnings.set(key, [...(beginnings.get(key) ?? []), [start, group]])
    }
  }
}

/** The groups that a word belongs to; most words are in none. */
export function groupsOf(word: string): readonly WordGroup[] {
  const found = whole.get(word) ?? []
  const more = beginnings.get(word.slice(0, 3))
  if (!more) return found
  const all = new Set(found)
  for (const [start, group] of more) if (word.startsWith(start)) all.add(group)
  return [...all]
}

const DISGUISED: ReadonlySet<WordGroup> = new Set<WordGroup>(['violence', 'weapon', 'insult', 'hate', 'sexual', 'self_harm'])
/** Whether it is worth to read a disguised word as this one. */
export const isTelling = (word: string): boolean => word.length >= 3 && groupsOf(word).some((group) => DISGUISED.has(group))
/** The same for the words of the lists themselves: `kill`, and not `killyou`. */
export const isListed = (word: string): boolean =>
  word.length >= 4 && ((whole.get(word) ?? []).some((group) => DISGUISED.has(group)) || (beginnings.get(word.slice(0, 3)) ?? []).some(([start, group]) => start === word && DISGUISED.has(group)))
