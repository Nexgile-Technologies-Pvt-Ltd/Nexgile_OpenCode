/** A value that can be saved and read again without a change. Moves to `contracts` with AFD-4. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
