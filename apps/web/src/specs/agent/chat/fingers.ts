/** Whether this is a screen for fingers: there the keyboard comes up, over half of the chat, as soon as a field has the focus. */
export const hasFingers = (): boolean => window.matchMedia?.('(pointer: coarse)').matches === true
