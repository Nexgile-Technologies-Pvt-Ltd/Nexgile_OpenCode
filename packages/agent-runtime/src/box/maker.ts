/** What makes the containers: a Docker Engine or a Kubernetes cluster. The keeper of the boxes needs no more of it than this. */
import type { BoxLimits, BoxWay } from '../contracts/index.ts'
import { nameOfError } from '../error-name.ts'

/** Why no box can be made here, in words for whoever installed it. */
export class NoBox extends Error {
  override readonly name = 'NoBox'
}

/** Boxes can be made here, and there is no place for another one now. */
export class NoRoom extends Error {
  override readonly name = 'NoRoom'
}

/** For the log: our own sentence, and of every other error its code or its kind alone. */
export const whyNoBox = (error: unknown): string => (error instanceof NoBox || error instanceof NoRoom ? error.message : nameOfError(error))

export interface OpenBox {
  /** Of the container, for the log. */
  readonly name: string
  /** What the first program of the box says. It ends when the box does, and rejects with `NoBox` when it could not become one. */
  readonly output: AsyncIterable<Uint8Array>
  /** It has a network, which only a rule outside of it closes. Then it gets nothing before it has said that the network is closed. */
  readonly hasNetwork?: boolean
  /** Resolves when the box has taken it. It never rejects: what a dead box did not take is seen at its output. */
  write(bytes: Uint8Array): Promise<void>
  /**
   * Ends it, whatever it does, and takes away everything of it. `outOfMemory`: the machine had ended it for its memory. `isLost`: it went away in
   * the middle of a program, and somebody waits to hear why.
   */
  remove(isLost?: boolean): Promise<{ outOfMemory: boolean }>
}

export interface BoxMaker {
  readonly way: BoxWay
  /** Whether a box can be made at all. Rejects with `NoBox`. */
  check(signal: AbortSignal): Promise<void>
  /** A new box, whose first program has begun. Rejects with `NoBox` when there cannot be one. `made`: what is different from the other boxes of this maker. */
  make(signal: AbortSignal, made?: MadeFor): Promise<OpenBox>
  /** Takes away the boxes that an earlier program left behind when it was killed. */
  clear(signal: AbortSignal): Promise<number>
}

/** One of `images`, and never more than the maker gives. */
export type MadeFor = Pick<MakerOptions, 'image' | 'limits' | 'processors'>

export interface MakerOptions {
  /** By its digest, unless somebody builds it here. */
  image: string
  /** Others from which it makes boxes when it is told to. They have to be there, too. */
  images?: readonly string[]
  /** The boxes of this service carry it, so that one of two services on a machine never takes away those of the other. */
  installation: string
  /** What a box has at most. A call may have less, which the first program of the box looks after. */
  limits: BoxLimits
  /** Of a processor. */
  processors: number
  /** For what programs put aside while they work, in bytes. A browser puts more aside than others. */
  temporary?: number
  /** A program that is written to the folder starts, and programs may share memory: a workbench installs what it needs. */
  startsFiles?: true
}

/** Of the box itself, beside its program: the first program, and what the kernel of gVisor needs. */
export const OWN_MEMORY = 128 * 1024 * 1024
/** For what programs put aside while they work, beside their folder. */
export const TEMPORARY = 64 * 1024 * 1024
/** The first program of a box, and a few that it needs for a moment. */
export const OWN_PROCESSES = 16
/** What the kernel of gVisor itself needs on the machine. The processes of the program are counted inside. */
export const GVISOR_THREADS = 1_000
/** Nobody else on the machine has it. */
export const BOX_USER = 65_531

/** For the memory that the programs of a workbench share, such as the workers of a test run. */
export const SHARED = 64 * 1024 * 1024

/** What the folders hold counts as memory, too. */
export const memoryOf = ({ limits: { memory, disk }, temporary = TEMPORARY, startsFiles }: Pick<MakerOptions, 'limits' | 'temporary' | 'startsFiles'>): number => memory + disk + temporary + (startsFiles ? SHARED : 0) + OWN_MEMORY
