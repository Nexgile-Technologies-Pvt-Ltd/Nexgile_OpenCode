/** How a program starts a run over gRPC, in four languages. These lines stand in the examples of `sdks/grpc` too, which run in CI: a test compares them, without their spaces and the breaks of their lines. */
export const GRPC_LANGUAGES = ['go', 'java', 'csharp', 'python'] as const
export type GrpcLanguage = (typeof GRPC_LANGUAGES)[number]
export const isGrpcLanguage = (text: string | null): text is GrpcLanguage => (GRPC_LANGUAGES as readonly (string | null)[]).includes(text)
export const GRPC_LANGUAGE_NAMES: Readonly<Record<GrpcLanguage, string>> = { go: 'Go', java: 'Java', csharp: 'C#', python: 'Python' }

/** The three values as they are written in the language: a text in its marks, or the name of a variable. */
export interface StartWith {
  area: string
  workflow: string
  key: string
}
const EXAMPLES: Readonly<Record<GrpcLanguage, (start: StartWith) => string>> = {
  go: ({ area, workflow, key }) => `key := ${key}
start := &runtimev1.StartRequest{
    Area: ${area}, Workflow: ${workflow},
    Key: &key, Input: input,
}
started, err := runs.Start(erp, start)`,
  java: ({ area, workflow, key }) => `var start = StartRequest.newBuilder()
    .setArea(${area}).setWorkflow(${workflow})
    .setKey(${key}).setInput(input)
    .build();
var started = runs
    .withDeadlineAfter(30, TimeUnit.SECONDS)
    .start(start);`,
  csharp: ({ area, workflow, key }) => `var start = new StartRequest {
    Area = ${area}, Workflow = ${workflow},
    Key = ${key}, Input = input
};
var started = await runs.StartAsync(
    start, erp, DateTime.UtcNow.AddSeconds(30));`,
  python: ({ area, workflow, key }) => `start = api.StartRequest(
    area=${area}, workflow=${workflow},
    key=${key}, input=input,
)
started = runs.Start(start, metadata=erp, timeout=30)`,
}
export const grpcStart = (language: GrpcLanguage, start: StartWith): string => EXAMPLES[language](start)
/** The same for the page: the area that is open, a workflow and a name for the work. */
export const grpcExample = (language: GrpcLanguage, area: string): string => grpcStart(language, { area: JSON.stringify(area), workflow: '"refund"', key: '"letter-104"' })
