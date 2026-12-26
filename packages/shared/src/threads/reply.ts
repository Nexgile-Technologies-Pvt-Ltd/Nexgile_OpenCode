/**
 * What the coordinator's reply says to the person, without the ids that only the coordinator and the app use: its wake
 * names each entry of the chat (`msg_…`) and each thread (`thr_…`) by id, and a model repeats them now and then
 * ("I sent it to the thread (thr_1f2e…)"). The person sees no id anywhere, so it says nothing to them.
 */

const ID = '(?:msg|thr)_[0-9a-f]{12}'
/** An id as a model writes it: alone, in a code mark or in bold. */
const WRITTEN = `(?:entry\\s*=?|id\\s*[:=]?)?\\s*["\`*]{0,3}${ID}["\`*]{0,3}`
const IN_BRACKETS = new RegExp(`[ \\t]*[(\\[]\\s*${WRITTEN}(?:\\s*(?:,|;|and|&)\\s*${WRITTEN})*\\s*[)\\]](?!\\()`, 'g')
const THREAD = /`?(thr_[0-9a-f]{12})`?/g
/** A fenced block or a code mark with more than an id in it is quoted text, which stays as it is. */
const QUOTED = /(```[\s\S]*?(?:```|$)|`[^`\n]*\s[^`\n]*`)/

/** `titles`: the project's threads by id. An id outside brackets becomes the thread's title in “ ”, as its prompt asks. */
export function replyForPerson(text: string, titles: ReadonlyMap<string, string>): string {
  return text.split(QUOTED).map((part, index) => {
    if (index % 2 === 1) return part
    return part.replace(IN_BRACKETS, '').replace(THREAD, (whole, id: string) => {
      const title = titles.get(id)
      return title ? `“${title}”` : whole
    })
  }).join('')
}
