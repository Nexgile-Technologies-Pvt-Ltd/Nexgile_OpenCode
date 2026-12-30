/** Settings of an area that administrators change in the Console (BAS-2, #1981): docs/agents/area-settings.md is the page about them. */
export { actorOfChange, MOST_SETTING_BYTES, type SettingAnswer, type SettingChange, settingDigest, type SettingNow, type SettingRefusal, SettingsDesk, type SettingsDeskOptions } from './desk.ts'
export { differencesOf, MOST_DIFFERENCES, type SettingDifference } from './differences.ts'
export { inFile, isInstead, isOfFileAlone, keyedKind, type KeyedKind, kindOf, limitOf, type NamedKind, oneKind, type OneKind, type SettingKind, type SettingApplied, type SettingDoubt, type SettingKinds, type SettingProblem, type SettingReading, type SettingUsers, type ValueOf, withChange, withoutChange } from './kinds.ts'
export { LiveSettings, type LiveSettingsOptions, type NotHolding, type SettingsLog, type StoredSetting } from './live.ts'
export { checkSeal, sealSetting } from './seal.ts'
export { takeSettingAway } from './taken.ts'
export { type ChangesToRead, type PartSince, PartsSince } from './since.ts'
