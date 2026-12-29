/** The parts of a page that draw a picture. They hold no words: the page gives them, in the language of its reader. */
export { PictureRoom, type PictureRoomProps } from './PictureRoom.tsx'
export { RunStepBox, type RunStepBoxProps, STATE_ICONS, type StepState } from './RunStepBox.tsx'
export { FACT_ICONS, iconOf, iconOfStep, KIND_ICONS, shapeOf, START_ICON } from './shapes.ts'
export { StartBox, StepBox, type StepBoxProps, type StepFact } from './StepBox.tsx'
export { boxStyle, clamp } from './style.ts'
export { useEnoughRoom } from './use-enough-room.ts'
