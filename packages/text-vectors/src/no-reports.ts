/**
 * The library that runs our small models (`onnxruntime-node`) tells its maker about each start and each model that it opens, with an id of this computer, unless this stands in the environment
 * with which its program starts; what the program sets itself comes too late, because Bun does not hand it on to a library. Whoever starts a program that loads it gives it this:
 * `scripts/__tests__/no-reports.test.ts` looks for them.
 */
export const NO_REPORTS = { ORT_DISABLE_TELEMETRY: '1' } as const
