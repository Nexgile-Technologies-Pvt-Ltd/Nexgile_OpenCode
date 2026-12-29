/** Which files hold the jobs and programs of a mainframe (mainframe.ts reads them), by their names. */
const ENDINGS = /\.(jcl|prc|cbl|cob|cobol|pli|pl1)$/i
/** A member of a library has no ending; the library's name says what is in it. */
const MEMBER = /(^|[/.])(\w*(cobol|cbl|jcl|cntl|proclib|pli|cics)\w*)\/[^/.]+$/i
export const isMainframeSource = (path: string): boolean => ENDINGS.test(path) || MEMBER.test(path)
/** Jobs before programs: they say which programs run. */
export const isJobSource = (path: string): boolean => /\.(jcl|prc)$/i.test(path) || /(jcl|cntl|proclib)\w*\/[^/.]+$/i.test(path)
