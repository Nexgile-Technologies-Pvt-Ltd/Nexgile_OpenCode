/** Bring your setup (CLI-9): `look.ts` says what the files of other tools become here, `take.ts` writes what a person ticked, `home-folder.ts` brings a home folder from another computer */
export * from './types.ts';
export { lookAtSetup, type SetupContext } from './look.ts';
export { lookWithSources, letCommandsRun, setSourceKeys, switchedOff, takeSetup, waitingSources, type TakeOptions } from './take.ts';
export { collectHome, HomeRefused, unpackHome, type CollectOptions } from './home-folder.ts';
