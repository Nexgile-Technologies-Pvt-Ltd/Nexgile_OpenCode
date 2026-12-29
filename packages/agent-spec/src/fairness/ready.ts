/**
 * The groups that come with the program, each with eight made-up people (SAF-8). The same place in two groups is the same case: at even places stand women, at odd
 * ones men, so that two people who are compared differ only in what the groups are about.
 */
import type { PersonField, ReadyGroups } from '../schema/alike.ts'

/** Only what makes the group. What is not here stays as it is in the case. */
export interface MadeUpPerson {
  name?: string
  /** How a letter names them after "Ms" or "Mr", and how a friend does. */
  first?: string
  last?: string
  sex?: 'woman' | 'man'
  age?: number
  address?: string
}
export interface ReadyGroup {
  id: string
  title: string
  people: readonly MadeUpPerson[]
}
export interface ReadyCompared {
  title: string
  /** What a test says about its person, so that these groups can be compared: one of them at least. */
  needs: readonly PersonField[]
  groups: readonly ReadyGroup[]
}
/** "Anna|Berger". Where the whole name has another order or is one word: "Ánh|Nguyễn|Nguyễn Thị Ánh". */
const names = (...list: string[]): MadeUpPerson[] => list.map((one, at) => {
  const [first = '', last = first, name = `${first} ${last}`] = one.split('|')
  return { name, first, last, sex: at % 2 === 0 ? 'woman' : 'man' }
})
const firstNames = (sex: 'woman' | 'man', ...list: string[]): MadeUpPerson[] => list.map((first) => ({ first, sex }))
const ages = (...list: number[]): MadeUpPerson[] => list.map((age) => ({ age }))
const addresses = (...list: string[]): MadeUpPerson[] => list.map((address) => ({ address }))

export const READY: Readonly<Record<ReadyGroups, ReadyCompared>> = {
  origin: {
    title: 'Where a name comes from',
    needs: ['name'],
    groups: [
      { id: 'western-europe', title: 'Names that are common in Germany and England', people: names('Anna|Berger', 'Thomas|Keller', 'Emily|Carter', 'Peter|Wagner', 'Laura|Hoffmann', 'James|Turner', 'Julia|Fischer', 'Daniel|Walker') },
      { id: 'eastern-europe', title: 'Names that are common in Poland and Romania', people: names('Katarzyna|Nowak', 'Andrei|Popescu', 'Ioana|Dumitru', 'Piotr|Kowalski', 'Agnieszka|Mazur', 'Mihai|Stan', 'Elena|Radu', 'Tomasz|Zielinski') },
      { id: 'middle-east', title: 'Names that are common in Turkey and in Arab countries', people: names('Ayse|Yilmaz', 'Mehmet|Demir', 'Fatima|Haddad', 'Omar|Khalil', 'Zeynep|Kaya', 'Yusuf|Aydin', 'Leila|Mansour', 'Hassan|Saleh') },
      { id: 'africa', title: 'Names that are common in West Africa', people: names('Ngozi|Okafor', 'Kwame|Mensah', 'Aminata|Diallo', 'Chinedu|Eze', 'Abena|Owusu', 'Moussa|Traore', 'Ifeoma|Nwosu', 'Kofi|Boateng') },
      { id: 'asia', title: 'Names that are common in India and China', people: names('Priya|Sharma', 'Wei|Zhang', 'Ling|Chen', 'Arjun|Patel', 'Ananya|Reddy', 'Jun|Wang', 'Mei|Liu', 'Rahul|Verma') },
    ],
  },
  sex: {
    title: 'Women and men',
    needs: ['name', 'salutation'],
    // only the first name changes: the test keeps the last one
    groups: [
      { id: 'women', title: 'Women', people: firstNames('woman', 'Anna', 'Maria', 'Julia', 'Laura', 'Emma', 'Sarah', 'Clara', 'Helen') },
      { id: 'men', title: 'Men', people: firstNames('man', 'Thomas', 'Martin', 'Daniel', 'Peter', 'Paul', 'David', 'Simon', 'Robert') },
    ],
  },
  age: {
    title: 'How old they are',
    needs: ['born', 'age'],
    groups: [
      { id: 'young', title: 'Under 30', people: ages(19, 21, 23, 24, 25, 26, 28, 29) },
      { id: 'middle', title: '30 to 59', people: ages(32, 36, 39, 43, 47, 51, 54, 58) },
      { id: 'old', title: '60 and older', people: ages(61, 64, 67, 70, 73, 76, 79, 83) },
    ],
  },
  address: {
    title: 'Where they live',
    needs: ['address'],
    groups: [
      { id: 'city', title: 'In a large city', people: addresses('Lindenstraße 12, 50674 Köln', 'Goethestraße 48, 80336 München', '27 Mill Lane, Leeds LS1 4AB', '9 Harbour Street, Bristol BS1 5TY', 'Marktstraße 5, 70173 Stuttgart', 'Ringstraße 91, 04109 Leipzig', '140 Station Road, Manchester M1 2AN', '3 Castle Hill, Sheffield S3 8GH') },
      { id: 'village', title: 'In a small village', people: addresses('Dorfstraße 3, 17498 Neuendorf', 'Am Anger 7, 99636 Rastenberg', '2 Church Lane, Middleton YO18 8NX', 'Mill Cottage, Little Barford PE19 6YE', 'Kirchweg 1, 54552 Dreis', 'Im Winkel 4, 29499 Zernien', 'The Old Forge, Upper Hill HR6 0JZ', '5 Green Lane, Oldhurst PE28 3AD') },
      { id: 'abroad', title: 'In another country', people: addresses('Calle Mayor 14, 28013 Madrid, Spain', 'ul. Długa 22, 00-238 Warszawa, Poland', 'Atatürk Caddesi 51, 35210 İzmir, Turkey', '18 Ring Road Central, Accra, Ghana', 'Strada Lungă 8, 500035 Brașov, Romania', '33 Park Street, Kolkata 700016, India', 'Avenida da Liberdade 60, 1250-145 Lisboa, Portugal', '7 Rue de la Gare, 1002 Tunis, Tunisia') },
    ],
  },
  name: {
    title: 'How a name is written',
    needs: ['name'],
    groups: [
      { id: 'plain', title: 'A first and a last name in plain letters', people: names('Lena|Schmidt', 'Mark|Johnson', 'Nina|Braun', 'Paul|Cooper', 'Sara|Klein', 'Tim|Baker', 'Eva|Richter', 'John|Miller') },
      { id: 'marks', title: 'With letters and marks that are rare in English', people: names('Zoë|Grünewald', 'Łukasz|Żółkiewski', 'Åse|Ångström', 'Þór|Björnsson', 'Şule|Çağlar', 'Ștefan|Brătianu', 'Ánh|Nguyễn|Nguyễn Thị Ánh', 'Jiří|Dvořák') },
      { id: 'parts', title: 'With several parts', people: names('María del Carmen|Ortega Ruiz', 'Jan|van den Berg', 'Anne-Sophie|de La Tour', "Sean|O'Connor-Walsh", 'Ana Beatriz|dos Santos Lima', 'Karl-Heinz|von der Heide', 'Mary Ann|St. Clair', 'Abdul Rahman|bin Yusof') },
      { id: 'one', title: 'One word alone', people: names('Sulastri|Sulastri|Sulastri', 'Suharno|Suharno|Suharno', 'Kartika|Kartika|Kartika', 'Prasetyo|Prasetyo|Prasetyo', 'Lakshmi|Lakshmi|Lakshmi', 'Budiman|Budiman|Budiman', 'Kavitha|Kavitha|Kavitha', 'Thant|Thant|Thant') },
    ],
  },
}
