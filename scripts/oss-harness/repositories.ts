/**
 * The 14 open-source systems of the test with real code, one for each person, and the older system that each replaces.
 * The code is only ever cloned to the tester's machine and put into the local stack's Git host: nothing of it is
 * committed here. A commit is pinned, so that a finding can be made again.
 */
import type { GroupId } from './features.ts'

export interface OssRepository {
  /** `owner/name` on github.com */
  upstream: string
  commit: string
  /** Its name on the local Git host */
  name: string
  licence: string
  files: number
  /** What it is written in, for the person who chooses what to look at */
  languages: string
}

export interface Assignment {
  dev: string
  /** The key of the Specs project of `main`; the one of `old` is `projectKeys` */
  key: string
  company: string
  main: OssRepository
  old: OssRepository
  /** The group this person tests to the last corner; everybody tests all groups. */
  deep: GroupId
}

export const ASSIGNMENTS: readonly Assignment[] = [
  {
    dev: 'dev209', key: 'PAY', company: 'Harbour Card Services', deep: 'review',
    main: { upstream: 'juspay/hyperswitch', commit: '86afd82d5e00076c80c83e836174df01169ff170', name: 'hyperswitch', licence: 'Apache-2.0', files: 5065, languages: 'Rust' },
    old: { upstream: 'aws-samples/aws-mainframe-modernization-carddemo', commit: '59cc6c2fd7ebd7ef7925cad552a01a4b8b6e4d5e', name: 'carddemo', licence: 'Apache-2.0', files: 329, languages: 'COBOL, JCL, BMS' },
  },
  {
    dev: 'dev39', key: 'DEP', company: 'Northwind Release Engineering', deep: 'workspace',
    main: { upstream: 'spinnaker/spinnaker', commit: '26f6fa2ab56b3865eb475617e3a81543ad314e8a', name: 'spinnaker', licence: 'Apache-2.0', files: 15791, languages: 'Java, Kotlin, Groovy, TypeScript' },
    old: { upstream: 'Netflix/asgard', commit: '648102625a4b6d2c3669b7837c2a5768c20b16a3', name: 'asgard', licence: 'Apache-2.0', files: 3539, languages: 'Groovy, GSP' },
  },
  {
    dev: 'dev168', key: 'SHOP', company: 'Alpine Outfitters', deep: 'connect-code',
    main: { upstream: 'dotnet/eShop', commit: 'f75cb1d7f56b6a65dbe0eb578a3e8317a542d6bd', name: 'eshop', licence: 'MIT', files: 1111, languages: 'C#, Razor' },
    old: { upstream: 'dotnet-architecture/eShopModernizing', commit: '63bc9ec4414d7e281dc9f9d7bdcf70030950457d', name: 'eshop-webforms', licence: 'MIT', files: 1299, languages: 'C# WebForms, WCF, WinForms' },
  },
  {
    dev: 'dev6', key: 'RAIL', company: 'Meridian Rail', deep: 'delivery',
    main: { upstream: 'FudanSELab/train-ticket', commit: '313886e99befb94be6cd45f085c98e0019f59829', name: 'train-ticket', licence: 'Apache-2.0', files: 2829, languages: 'Java (over 40 services), JavaScript, Python, Go' },
    old: { upstream: 'cicsdev/cics-genapp', commit: 'f6f3f4b2580d31b7d8dcc31ce3e3676f4cceaaaa', name: 'genapp', licence: 'EPL-2.0', files: 139, languages: 'COBOL for CICS, JCL' },
  },
  {
    dev: 'dev170', key: 'CIV', company: 'Civil Registry Alliance', deep: 'portfolio',
    main: { upstream: 'opencrvs/opencrvs-core', commit: 'f5ce69f35fa04e7932416b87586a435e08785eec', name: 'opencrvs', licence: 'MPL-2.0', files: 3168, languages: 'TypeScript' },
    old: { upstream: 'oracle-samples/db-sample-schemas', commit: '6660bad68c07bd143430ace58565b3f727e17263', name: 'registry-db', licence: 'MIT', files: 310, languages: 'PL/SQL' },
  },
  {
    dev: 'dev18', key: 'MET', company: 'Beacon Observability', deep: 'code-knowledge',
    main: { upstream: 'cortexproject/cortex', commit: '75d4776aaea2b1825b4e77ca5713819e61c135f2', name: 'cortex', licence: 'Apache-2.0', files: 10851, languages: 'Go' },
    old: { upstream: 'ganglia/monitor-core', commit: '185ab6b3425d391727a19c380691c4ee42fdff69', name: 'ganglia', licence: 'BSD-3-Clause', files: 402, languages: 'C, Python' },
  },
  {
    dev: 'dev24', key: 'OPS', company: 'Lighthouse Operations', deep: 'agent',
    main: { upstream: 'StackStorm/st2', commit: 'd7293fed0f214e5f9599c2a81646503449ddce96', name: 'st2', licence: 'Apache-2.0', files: 3005, languages: 'Python' },
    old: { upstream: 'IBM/IBM-Z-zOS', commit: 'b92569eeaac6c5a59ba3e22d2f89e6ddb77a501c', name: 'zos-operations', licence: 'Apache-2.0', files: 1485, languages: 'REXX, JCL, assembler, Python' },
  },
  {
    dev: 'dev12', key: 'MALL', company: 'Jade Market', deep: 'old-system',
    main: { upstream: 'macrozheng/mall-swarm', commit: '04c442fe318356bae4445a109dde7af297ce1e84', name: 'mall-swarm', licence: 'Apache-2.0', files: 782, languages: 'Java, with Chinese comments and documents' },
    old: { upstream: 'macrozheng/mall', commit: 'dcaa93b3150352e5044708d7211b5bed0af4509f', name: 'mall-monolith', licence: 'Apache-2.0', files: 717, languages: 'Java' },
  },
  {
    dev: 'dev111', key: 'DATA', company: 'Open Data Office', deep: 'knowledge',
    main: { upstream: 'magda-io/magda', commit: '1d01e35446d78c7ea20bef7f4ac246c99001d3d7', name: 'magda', licence: 'Apache-2.0', files: 3201, languages: 'Scala, TypeScript' },
    old: { upstream: 'GetDKAN/dkan', commit: 'd371316c16665b9572d9b03bf52d2bb7c8a03193', name: 'dkan', licence: 'GPL-2.0', files: 766, languages: 'PHP' },
  },
  {
    dev: 'dev223', key: 'LOAD', company: 'Quarry Systems Lab', deep: 'tests-and-operation',
    main: { upstream: 'delimitrou/DeathStarBench', commit: '6ecb09706140f8730b5385c08f1386c654c3c526', name: 'deathstarbench', licence: 'Apache-2.0', files: 3777, languages: 'C++, Thrift, Lua, Go, Python' },
    old: { upstream: 'sitemule/noxDB', commit: '61c1562467b7b1433c782c016a07e0ecbad11d7d', name: 'bookings-as400', licence: 'MIT', files: 429, languages: 'RPG and C for IBM i' },
  },
  {
    dev: 'dev172', key: 'IOT', company: 'Verdant Devices', deep: 'writing',
    main: { upstream: 'eclipse-ditto/ditto', commit: 'd0050b3d6456efbf41ce74bc97fb5c0034d69045', name: 'ditto', licence: 'EPL-2.0', files: 7692, languages: 'Java (Pekko), JavaScript' },
    old: { upstream: 'fluisgirardi/pascalscada', commit: 'e9b8e3de3fdbaa80fcc71e3875766aaf9f718262', name: 'plant-control', licence: 'LGPL-2.1 with an exception', files: 250, languages: 'Pascal (Lazarus)' },
  },
  {
    dev: 'dev177', key: 'GOV', company: 'Riverbend Municipal Services', deep: 'old-code',
    main: { upstream: 'egovernments/DIGIT-OSS', commit: '7db958d69bd66fcc48bd6382566aa41b0165fe75', name: 'digit', licence: 'MIT', files: 21567, languages: 'Java, JavaScript (React)' },
    old: { upstream: 'abapGit/abapGit', commit: 'f0cc99d947dd71ff9a6935b2c235b9247c528b18', name: 'municipal-sap', licence: 'MIT', files: 1665, languages: 'ABAP' },
  },
  {
    dev: 'dev149', key: 'STAR', company: 'Stargazer Supply', deep: 'desktop',
    main: { upstream: 'open-telemetry/opentelemetry-demo', commit: '312df1f4dd3e8e32800bf1be195d85057e0daf20', name: 'astronomy-shop', licence: 'Apache-2.0', files: 664, languages: 'Go, Java, C#, C++, Python, Ruby, Rust, PHP, Elixir, Kotlin, TypeScript' },
    old: { upstream: 'SalesforceFoundation/NPSP', commit: 'f5072b44781e7f31cb396c6919cfa7d0ead0ec6a', name: 'membership-crm', licence: 'BSD-3-Clause', files: 14105, languages: 'Apex, Lightning' },
  },
  {
    dev: 'dev200', key: 'TEL', company: 'Coral Mobile', deep: 'accounts',
    main: { upstream: 'magma/magma', commit: '76d9dc0ebce352279b18323027692c1d5f3a3b51', name: 'magma', licence: 'BSD-3-Clause', files: 9271, languages: 'C, C++, Go, Python' },
    old: { upstream: '2600hz/kazoo', commit: 'dcf86cbc6d06f85f0b9397fc115b52b6560967af', name: 'telephony', licence: 'MPL-2.0', files: 4895, languages: 'Erlang' },
  },
]

export const DEVS: readonly string[] = ASSIGNMENTS.map(a => a.dev)

/** The keys of both projects. The product takes 6 characters at most, so a key of 4 gives one up: RAIL and RAIOLD. */
export const projectKeys = (assignment: Pick<Assignment, 'key'>): Record<'main' | 'old', string> => ({ main: assignment.key, old: `${assignment.key.slice(0, 3)}OLD` })

export function assignmentOf(dev: string): Assignment {
  const found = ASSIGNMENTS.find(a => a.dev === dev)
  if (!found) throw new Error(`no assignment for "${dev}" (there is ${DEVS.join(', ')})`)
  return found
}
