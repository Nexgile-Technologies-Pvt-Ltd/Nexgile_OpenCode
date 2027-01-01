/**
 * First names that differ from another one by a letter or two, or that many people have. "Daniel" and "Daniela" at one address are two people, and not one with a slip of the
 * hand. A list that is long enough shows this by itself (`compare.ts`); this one is for short lists. Pure.
 */
const NAMES = new Set(`
adam adama adrian adriana agata agnes agneta albert alberta alberto alexander alexandra alexandre alexis alfred alice alicia alina alma amanda amelie andrea andreas andree andrew angela angelina anja anke anna anne annette anton antonia antonio antoine antoinette armin arne arno arthur astrid august augusta aurelie axel
barbara bastian beate ben benedikt benedikta benjamin bernard bernhard bernd bert berta bettina bianca birgit birgitta birte bjoern boris brigitte britta bruno
camille carina carl carla carlo carlos carmen carol carola carole caroline carolin catherine cathrin cecile celine charles charlotte chantal christa christel christian christiane christina christine christoph christophe christopher claire clara claude claudia claudio claus clemens colette conrad constance constantin cora cordula corinna corinne cornelia cornelius craig
dagmar damian dan dana daniel daniela daniele danielle danuta dariusz dave david davina dean deborah denis denise dennis detlef diana didier diego dieter dietmar dirk dominik dominika dominique donald donata dora doris dorota dorothea dorothee douglas
eberhard edeltraud edgar edith edmund eduard edward edwin egon elena eleonore elfriede elias elisa elisabeth elise elizabeth elke ella ellen elmar else elvira elzbieta emil emilia emilie emily emma emmanuel emmanuelle eric erica erich erik erika ernst erwin esther eugen eugenia eva evelyn evelyne ewa
fabian fabien fabienne fabio felicia felix ferdinand fernand fiona florence florian francesca francesco francine francis francisco francois francoise frank franz franziska fred frederic frederike frieda friederike friedrich fritz
gabriel gabriela gabriele gabrielle gary geoffrey georg george georges georgia gerald geraldine gerard gerda gerhard gerlinde gertrud gilbert gilles gina gisela gordon grace graham gregor gudrun guenter guenther guido guillaume gunnar gustav guy
halina hanna hannah hannelore hannes hans harald harold harry hartmut heather hedwig heidi heike heiko heiner heinrich heinz helen helena helene helga helmut hendrik henri henriette henrik henry henryk herbert hermann hilda hildegard holger horst hubert hugo
ian ilona ilse ina ines inga inge ingeborg ingo ingrid irena irene iris irma isabel isabell isabella isabelle iwona
jack jacek jacqueline jacques jakob jakub james jan jana jane janet janina janine janusz jason jean jeanette jeanne jennifer jens jeremy jerzy jessica joachim joan joanna joanne jochen joel joerg johann johanna johannes john jolanta jonas jonathan joseph josephine joshua joyce juan judith juergen julia julian juliana juliane julie julien juliette julius justin justyna jutta
kai karen karin karina karl karla karol karola karolina karoline karsten kasimir katarina katarzyna katharina kathrin katja katrin kay keith kerstin kevin kilian kim kirsten klara klaus konrad konstantin kristian kristin kristina kristine krystyna krzysztof kurt
lara larissa lars laura laure laurence laurent lea lena leo leon leonie leszek lidia lina linda lisa lorenz louis louisa louise luc luca lucas lucia lucie lucien lucy ludwig luis luisa luise lukas lydia lynn
maciej magda magdalena magdalene malgorzata manfred manuel manuela marc marcel marcel marcella marcelle marcin marco marcus marek margarete margaret margot margrit maria marian mariana marianne marie marina mario marion marius mark marko markus marlene marlies marta martha martin martina martine mary mateusz mathias mathieu mathilde matthew matthias maurice max maxime maximilian maximiliane melanie michael michaela michal michel michele micheline michelle miriam mona monica monika monique moritz myriam
nadia nadine nadja nancy natalia natalie nathalie nathan nicholas nick nicola nicolas nicole niklas nikolaus nils nina noel nora norbert norman
olaf oliver olivia olivier oscar oskar oswald otto
pamela pascal pascale patrice patricia patrick patrik paul paula paulette paulina pauline pawel peggy peter petra philip philipp philippa philippe pia pierre piotr
rachel rafael rainer ralf ralph ramona raphael raphaela raymond rebecca regina regine reiner reinhard reinhold renata renate rene renee ricarda richard rita robert roberta roberto robin roger roland rolf roman romy ronald ronja rosa rose rosemarie roswitha roxana rudolf rupert russell ruth ryan ryszard
sabine sabina sabrina samuel sandra sara sarah saskia scott sebastian sebastien selina sharon shirley siegfried sigrid silke silvia simon simona simone simonne slawomir sofia sofie sonia sonja sophia sophie stanislaw stefan stefanie steffen steffi stephan stephane stephanie stephen steven susan susann susanna susanne suzanne sven svenja svetlana sybille sylvia sylvie sylvain
tadeusz tamara tanja tatjana teresa terry theo theodor theresa therese theresia thierry thomas thorsten till tim timo tina tobias tom tomasz toni torben torsten tracy trevor
udo ulf ulrich ulrike ursula uta ute uwe
valentin valentina valentine valerie vanessa vera verena veronika veronique victor victoria viktor viktoria vincent viola virginie virginia vivian volker
waldemar walter waltraud wanda wayne wendy werner wieslaw wieslawa wilfried wilhelm wilhelmine willi william winfried witold wladyslaw wladyslawa wolf wolfgang wojciech
xaver xavier yann yannick yves yvette yvonne zbigniew zdzislaw zofia zygmunt
`.trim().split(/\s+/))
export const isGivenName = (word: string): boolean => NAMES.has(word)
