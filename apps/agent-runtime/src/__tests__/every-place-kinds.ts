/**
 * What `every-place.integration.ts` writes on each way in the rounds about the kinds that an organisation chooses itself (GRD-7): one value of each
 * kind, and none of them twice, so that a value in a row says on which way and in which round it got there. All of it is made up but the towns.
 */
const list = (words: string): string[] => words.split(',')

const KINDS = {
  town: list('Salzburg,Innsbruck,Winterthur,Regensburg,Utrecht,Antwerp,Toulouse,Valencia,Bristol,Aarhus,Tampere,Rotterdam,Brno,Debrecen,Ljubljana,Wuppertal,Chemnitz,Osnabrück,Sheffield,Norwich,Swansea,Aberdeen,Limerick,Nottingham,Plymouth,Coventry,Leicester,Oldenburg,Bielefeld,Magdeburg,Rostock,Lübeck,Augsburg,Heidelberg,Göttingen,Eindhoven,Gothenburg,Malmö,Bergen,Trondheim,Oulu,Porto,Seville,Bilbao,Marseille,Bordeaux,Grenoble,Verona,Trieste,Kraków'),
  job: list('plumber,nurse,welder,architect,optician,florist,carpenter,baker,dentist,surveyor,translator,librarian,electrician,midwife,roofer,butcher,tailor,beekeeper,pharmacist,paramedic,tiler,gardener,joiner,photographer,accountant,hairdresser,plasterer,bricklayer,caretaker,blacksmith,physiotherapist,forester,shoemaker,goldsmith,upholsterer,glazier,chef,dressmaker,bus driver,cashier,cleaner,fisherman,farmer,piano teacher,notary,firefighter,receptionist,mechanic,sculptor,violinist'),
  organisation: list('Hallmere,Quillfeather,Brackwater,Thornfield,Oakhurst,Marlowe,Pemberly,Kestrelton,Ashgrove,Winterbourne,Larkspur,Fernhill,Greystone,Copperfield,Silverdale,Rosewood,Stonebridge,Highmoor,Elmswood,Redcliffe,Harrowgate,Millbrook,Dunmore,Eastleigh,Fairhaven,Birchwood,Cloverdale,Dovecote,Emberley,Foxglove,Goldcrest,Hazelmere,Ivybridge,Juniper,Kingsmead,Lindenau,Meadowbank,Nettlebed,Orchardson,Primrose,Quarrydale,Ravensworth,Saltmarsh,Thistledown,Underhill,Violetta,Willowbrook,Yewdale,Applecross,Bluebell')
    .map((name, index) => `${name} ${['Lamps', 'Bakery', 'Logistics', 'Holdings', 'Textiles'][index % 5]} Ltd`),
}
export type MadeUpKind = keyof typeof KINDS | 'date' | 'link' | 'email'
/** One value of each kind for one way. After fifty ways the towns, the jobs and the organisations begin again. `email` is a kind of before: the new ones go the same way as it does. */
export const valuesOfKinds = (index: number): Record<MadeUpKind, string> => ({
  town: KINDS.town[index % 50]!, job: KINDS.job[index % 50]!, organisation: KINDS.organisation[index % 50]!,
  date: `${(index % 28) + 1} March ${1920 + index}`, link: `https://portal.example.com/cases/${7_300 + index}?customer=${index}`, email: `desk-${7_300 + index}@lamps.test`,
})
/** The same values as somebody would write them. */
export const saidWith = ({ town, job, organisation, date, link, email }: Record<MadeUpKind, string>): string =>
  `a letter to ${organisation} in ${town}, where I work as ${/^[aeiou]/.test(job) ? 'an' : 'a'} ${job}, of ${date}, from ${email}, see ${link}`
