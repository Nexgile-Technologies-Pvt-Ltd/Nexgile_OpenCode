/**
 * The small libraries for programs that start runs (OPN-5, docs/agents/program-libraries.md), as Studio and the Console show them: a run and its
 * result in each language. `sdks/clients/<language>/examples` holds the same as programs that are run against a real Runtime, and
 * `scripts/__tests__/agent-clients.test.ts` compares.
 */
export * from './guard.ts'
export * from './releases.ts'

export const PROGRAM_LIBRARIES = ['python', 'typescript', 'java', 'csharp'] as const
export type ProgramLibrary = (typeof PROGRAM_LIBRARIES)[number]
export const isProgramLibrary = (name: string | null): name is ProgramLibrary => (PROGRAM_LIBRARIES as readonly (string | null)[]).includes(name)

/** Names of languages are the same in each language of a page. */
export const PROGRAM_LIBRARY_NAMES: Readonly<Record<ProgramLibrary, string>> = { python: 'Python', typescript: 'TypeScript', java: 'Java', csharp: 'C#' }

export const PROGRAM_LIBRARIES_GUIDE = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md'
/** Its part for a network without internet, and for as long as no public registry has them. */
export const PROGRAM_LIBRARIES_FILES = `${PROGRAM_LIBRARIES_GUIDE}#without-internet`
/** What each of them reads from the environment of the program. */
export const PROGRAM_LIBRARY_VALUES = { address: 'NEXGILE_RUNTIME', key: 'NEXGILE_ACCESS_KEY' } as const

/** `area`: the id of an area, which holds small letters, digits and `-` and so ends no text of a program. */
export const programExample = (library: ProgramLibrary, area = 'finance'): string => EXAMPLES[library](area)

/** How a program has something remembered that agents of the area read later (docs/agents/memory.md, "What programs know"). */
export const memoryExample = (library: ProgramLibrary, area = 'finance'): string => MEMORY_EXAMPLES[library](area)
/**
 * The same in Python without what stands before it, for a page with little room. `kinds`: those that the area has, since it refuses an entry of
 * another one. Without them, or where it has the usual ones, the example is an agreement.
 */
export function memoryCall(kinds: readonly string[] = []): string {
  const other = kinds.includes('agreement') ? undefined : kinds[0]
  return `finance.memory.put(
    owner={"customer": "cus-1001"},
    kind=${JSON.stringify(other ?? 'agreement')},
    text="${other === undefined ? '30 days to pay' : 'What your program knows'}",
    key="crm-8817",
    source="CRM")`
}

const MEMORY_EXAMPLES: Readonly<Record<ProgramLibrary, (area: string) => string>> = {
  python: (area) => `from nexgile_runtime import Runtime

finance = Runtime().area("${area}")
sent = ${memoryCall()}
print(sent["is"])
`,
  typescript: (area) => `import { Runtime } from '@nexgile/runtime'

const finance = new Runtime().area('${area}')
const sent = await finance.memory.put({
  owner: { customer: 'cus-1001' },
  kind: 'agreement',
  text: '30 days to pay',
  key: 'crm-8817',
  source: 'CRM' })
console.log(sent.is)
`,
  java: (area) => `import com.nexgile.runtime.NexgileRuntime;
import com.nexgile.runtime.Remembered;

var finance = new NexgileRuntime().area("${area}");
var sent = finance.memory().put(Remembered.about("customer", "cus-1001")
    .kind("agreement")
    .text("30 days to pay")
    .key("crm-8817")
    .source("CRM"));
System.out.println(sent.is());
`,
  csharp: (area) => `using Nexgile.Runtime;

var finance = new NexgileRuntime().Area("${area}");
var sent = await finance.Memory.PutAsync(new Remembered {
    Owner = new { customer = "cus-1001" },
    Kind = "agreement",
    Text = "30 days to pay",
    Key = "crm-8817",
    Source = "CRM" });
Console.WriteLine(sent.Is);
`,
}

const EXAMPLES: Readonly<Record<ProgramLibrary, (area: string) => string>> = {
  python: (area) => `from nexgile_runtime import Runtime

finance = Runtime().area("${area}")
run = finance.start("refund",
    {"letterId": "letter-104"},
    key="letter-104")
for event in run.events():
    print(event.name)
print(run.result().output)
`,
  typescript: (area) => `import { Runtime } from '@nexgile/runtime'

const finance = new Runtime().area('${area}')
const run = await finance.start('refund',
  { letterId: 'letter-104' },
  { key: 'letter-104' })
for await (const event of run.events())
  console.log(event.name)
console.log((await run.result()).output)
`,
  java: (area) => `import com.nexgile.runtime.NexgileRuntime;
import java.util.Map;

var finance = new NexgileRuntime().area("${area}");
var run = finance.start("refund",
    Map.of("letterId", "letter-104"),
    "letter-104");
run.events().forEach(event ->
    System.out.println(event.name()));
System.out.println(run.result().output());
`,
  csharp: (area) => `using Nexgile.Runtime;

var finance = new NexgileRuntime().Area("${area}");
var run = await finance.StartAsync("refund",
    new { letterId = "letter-104" },
    key: "letter-104");
await foreach (var happened in run.EventsAsync())
    Console.WriteLine(happened.Name);
Console.WriteLine((await run.ResultAsync()).Output);
`,
}
