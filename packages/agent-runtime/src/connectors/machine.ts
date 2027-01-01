/** What a setting says of the machine that it leads to. */

/** An address of version 6, as it is written in a setting: without brackets, because only an address of the web needs them. */
const NEW_KIND = String.raw`(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F.]*(?:%[\w.-]+)?`
/** A name or an address. A name with its port (`db.example.com:5432`) would be looked up with all its signs, and no machine has such a name. */
export const MACHINE = new RegExp(String.raw`^(?:[^\s/@?#:[\]]+|${NEW_KIND})$`)
/** The same where the name stands in a text for a driver, in which other signs begin the next part. */
export const PLAIN_MACHINE = new RegExp(String.raw`^(?:[\w.-]+|${NEW_KIND})$`)
