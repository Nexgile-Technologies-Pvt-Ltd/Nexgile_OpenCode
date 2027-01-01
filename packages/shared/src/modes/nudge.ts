// In a file of its own: what shows a chat knows this message by its words, and must not load every mode for that
/** Sent once to a sub-task whose turn ended without `attempt_completion`. */
export const ATTEMPT_COMPLETION_NUDGE =
  'You are a sub-task another chat delegated to, and you have not handed your result back yet. ' +
  'If the task is done, call attempt_completion with its result now, then end your reply. ' +
  'If you cannot finish it, call attempt_completion with what you did and what stopped you.';
