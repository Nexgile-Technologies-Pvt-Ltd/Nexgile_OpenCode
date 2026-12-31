/**
 * Build tools for a workspace whose image has none of them (`company-network.ts --tools`): Java, Maven and the .NET SDK, from their makers, each with
 * the checksum that its maker published. They are fetched once into a folder, and the made-up company serves them at `/tools/<name>`.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'

interface Tool {
  from: string
  sum: readonly ['sha256' | 'sha512', string]
}
export const TOOLS = {
  /** https://api.adoptium.net/v3/assets/latest/21/hotspot */
  'java.tar.gz': { from: 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_x64_linux_hotspot_21.0.13.1_2.tar.gz', sum: ['sha256', '18f44fab9065217f3ba61d0eef8a7b5f3c3713aa7293001b0d4ac10ede3850f0'] },
  /** https://maven.apache.org/download.cgi */
  'maven.tar.gz': { from: 'https://archive.apache.org/dist/maven/maven-3/3.9.16/binaries/apache-maven-3.9.16-bin.tar.gz', sum: ['sha512', '831a8591fe20c8243b1dbe7d71e3244f31d1665b0804b2e825e38cbbe5ce0cafb8338851f90780735568773e0a6cd07bbec107cda0b896b008b861075358b6f6'] },
  /** https://builds.dotnet.microsoft.com/dotnet/release-metadata/10.0/releases.json */
  'dotnet.tar.gz': { from: 'https://builds.dotnet.microsoft.com/dotnet/Sdk/10.0.405/dotnet-sdk-10.0.405-linux-x64.tar.gz', sum: ['sha512', '04194d97c08e371b9a91fa0617ad23dc6b228d3f7c776201c01af1433d569f95f3f30c88c6617c3bbc70f54eb8b4c4333a8b02bdb3ec80fb684dce54e2a37da5'] },
} as const satisfies Record<string, Tool>

/** Those that are not in the folder yet. */
export async function fetchTools(folder: string): Promise<void> {
  mkdirSync(folder, { recursive: true })
  await Promise.all(
    Object.entries(TOOLS).map(async ([name, { from, sum }]: [string, Tool]) => {
      const path = join(folder, name)
      if (existsSync(path)) return
      const answer = await fetch(from)
      if (!answer.ok || !answer.body) throw new Error(`${from} answered ${answer.status}`)
      const hash = createHash(sum[0])
      const part = `${path}.${process.pid}`
      const file = await open(part, 'w')
      try {
        for await (const bytes of answer.body) {
          hash.update(bytes)
          await file.write(bytes)
        }
      } finally {
        await file.close()
      }
      if (hash.digest('hex') !== sum[1]) throw new Error(`${from} is not the file whose checksum its maker published`)
      renameSync(part, path)
    }),
  )
}
