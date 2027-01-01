/** The settings of a connection of the kind `sftp`: a server that takes and gives files over SSH. The password or the private key is no part of them. */
import { z } from 'zod'
import { MACHINE } from '../machine.ts'
import { problemIn } from '../settings.ts'

const line = (max: number) => z.string().min(1).max(max).regex(/^[^\p{Cc}]*$/u, 'Write one line.')
/** As `ssh-keygen -l` prints it. */
const HOST_KEY = /^SHA256:[A-Za-z0-9+/]{43}$/

export const SftpSettingsSchema = z.strictObject({
  host: line(255).regex(MACHINE, 'Write only the name or the address of the machine, without "sftp://" and without a port.').describe('The name or the address of the machine, such as sftp.example.com.'),
  port: z.int().min(1).max(65_535).meta({ usual: 22 }).optional(),
  user: line(128),
  /** Without it, anybody who answers in the place of the server would get the password and the files. */
  host_key: line(200)
    .regex(HOST_KEY, 'Write the fingerprint of the key of the server, as "ssh-keygen -l" prints it: "SHA256:" and 43 signs. Whoever runs the server knows it.')
    .describe('The fingerprint of the key with which the server proves who it is. It begins with SHA256:. Whoever runs the server knows it.'),
  /** While the server changes its key. */
  next_host_key: line(200).regex(HOST_KEY, 'Write the fingerprint as "ssh-keygen -l" prints it: "SHA256:" and 43 signs.').optional(),
  sign_in: z.enum(['password', 'key']).meta({ usual: 'password' }).optional(),
  /** All calls stay below it. One that does not begin with "/" is below the folder in which the account begins. */
  folder: line(1000)
    .refine((path) => !path.split('/').includes('..'), 'Leave out "..".')
    .describe('The folder below which all files stay, such as /claims. One without "/" in front begins where the account begins.'),
  /** Without it, files are only listed and fetched. */
  may_write: z.boolean().optional(),
  /** Calls at the same time. The others wait. */
  at_once: z.int().min(1).max(50).meta({ usual: 4 }).optional(),
})
export type SftpSettings = z.infer<typeof SftpSettingsSchema>

/** What a person has to repair in the settings, or null. */
export const sftpSettingsProblem = (settings: unknown): string | null => problemIn(SftpSettingsSchema, settings)
