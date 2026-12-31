/** The scripts of this folder run in a visitor's browser; the server only sends their text (`with { type: 'text' }`). */
declare module '*/browser/bar.js' {
  const text: string
  export default text
}
declare module '*/browser/comment.js' {
  const text: string
  export default text
}
