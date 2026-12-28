/**
 * Pages inside pages (KNW-2): the rules of a place's tree, the same for the server that keeps to them and for the page that
 * shows where something may go. Pure and browser-safe.
 *
 * A folder can have a page of its own; what is in the folder is then below that page. So the tree is the tree of folders, and
 * what is in a folder and holds nothing (a page, or a file) is a leaf. There are five levels, of folders and pages together: a
 * page on the fifth holds nothing. A folder without a page on the fifth level still takes files, as folders always did.
 */

/** Levels of folders and pages; what is at the top is on level 1. */
export const KNOWLEDGE_TREE_LEVELS = 5;

/** Where the pages of Knowledge go in a connected repository, whatever its roots are. */
export const KNOWLEDGE_EXPORT_ROOT = '.nexgile/knowledge';

export interface TreeFolder {
  id: string;
  parentId: string | null;
  /** Something is written in it: it is a page that holds others. */
  hasPage: boolean;
  /** How many files and pages are in it that hold nothing, its own page not counted. */
  leaves: number;
}

export type TreeRefusal = 'cycle' | 'too_deep';

export class KnowledgeTree<T extends TreeFolder = TreeFolder> {
  private readonly nodes = new Map<string, T>();
  private readonly inside = new Map<string | null, T[]>();

  constructor(folders: Iterable<T>) {
    for (const f of folders) this.nodes.set(f.id, f);
    for (const f of this.nodes.values()) {
      const at = f.parentId !== null && this.nodes.has(f.parentId) ? f.parentId : null;
      const there = this.inside.get(at);
      if (there) there.push(f);
      else this.inside.set(at, [f]);
    }
  }

  get size(): number {
    return this.nodes.size;
  }

  get(id: string): T | undefined {
    return this.nodes.get(id);
  }

  has(id: string): boolean {
    return this.nodes.has(id);
  }

  all(): T[] {
    return [...this.nodes.values()];
  }

  /** The folders right in this one; null: at the top. */
  foldersIn(id: string | null): readonly T[] {
    return this.inside.get(id) ?? [];
  }

  /** From the top down to the folder itself. */
  path(id: string): T[] {
    const up: T[] = [];
    const seen = new Set<string>();
    for (let at = this.nodes.get(id); at && !seen.has(at.id); at = at.parentId === null ? undefined : this.nodes.get(at.parentId)) {
      seen.add(at.id);
      up.push(at);
    }
    return up.reverse();
  }

  /** The level a folder is on; 0 for the top itself. */
  level(id: string | null): number {
    return id === null ? 0 : this.path(id).length;
  }

  /** The folder and every folder below it. */
  below(id: string): T[] {
    const start = this.nodes.get(id);
    if (!start) return [];
    const out = [start];
    const seen = new Set([id]);
    for (let i = 0; i < out.length; i++) {
      for (const f of this.foldersIn((out[i] as T).id)) {
        if (seen.has(f.id)) continue;
        seen.add(f.id);
        out.push(f);
      }
    }
    return out;
  }

  /** How many levels the folder and what is below it take: 1 for one that holds nothing, or a folder without a page that holds only files. */
  height(id: string): number {
    const own = this.level(id) - 1;
    return Math.max(0, ...this.below(id).map((f) => this.level(f.id) - own + (f.hasPage && f.leaves > 0 ? 1 : 0)));
  }

  /** Why the folder may not go into `into` (null: the top), or null when it may. */
  refusesFolder(id: string, into: string | null): TreeRefusal | null {
    if (into === null) return this.height(id) > KNOWLEDGE_TREE_LEVELS ? 'too_deep' : null;
    if (this.path(into).some((f) => f.id === id)) return 'cycle';
    return this.level(into) + this.height(id) > KNOWLEDGE_TREE_LEVELS ? 'too_deep' : null;
  }

  /** Why a page or a file that holds nothing may not go into `into`, or null when it may. */
  refusesLeaf(into: string | null): TreeRefusal | null {
    if (into === null) return null;
    return this.nodes.get(into)?.hasPage && this.level(into) >= KNOWLEDGE_TREE_LEVELS ? 'too_deep' : null;
  }

  /** Why a new folder may not go into `into`, or null when it may. */
  refusesNewFolder(into: string | null): TreeRefusal | null {
    return this.level(into) >= KNOWLEDGE_TREE_LEVELS ? 'too_deep' : null;
  }

  /**
   * Why a page that is in `at` and holds nothing may not get its first page, or null when it may: it becomes a folder with a page
   * there, and the page below it is one level further down.
   */
  refusesFirstBelow(at: string | null): TreeRefusal | null {
    return this.level(at) + 2 > KNOWLEDGE_TREE_LEVELS ? 'too_deep' : null;
  }
}
