/**
 * Workflow recipes bundled with the app: ready-made task.yaml files under the app's
 * `resources/workflow-recipes/` folder. "Use recipe" in the Workflows view copies one into the
 * workspace's `tasks/<id>/task.yaml`, where it is an ordinary workflow (editable, runnable with
 * /workflow-run).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from '../utils/guarded-fs.ts';
import { join } from 'path';
import { getBundledAssetsDir } from '../utils/paths.ts';
import { atomicWriteFileSync } from '../utils/files.ts';
import type { TaskSpec } from './schema.ts';
import { parseTaskYaml, taskDir, taskYamlPath } from './storage.ts';

export const WORKFLOW_RECIPES_ASSET_DIR = 'workflow-recipes';

export interface WorkflowRecipe {
  id: string;
  spec: TaskSpec;
  /** The recipe file as shipped (comments kept), written verbatim on install. */
  yaml: string;
  file: string;
}

/** The folder holding the bundled recipes, or undefined when the app ships none (e.g. a bare server). */
export function getBundledRecipesDir(): string | undefined {
  return getBundledAssetsDir(WORKFLOW_RECIPES_ASSET_DIR);
}

/** Load every valid recipe of a folder (default: the bundled one), sorted by id. Invalid files are skipped. */
export function listWorkflowRecipes(dir: string | undefined = getBundledRecipesDir()): WorkflowRecipe[] {
  if (!dir || !existsSync(dir)) return [];
  const recipes: WorkflowRecipe[] = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml')).sort()) {
    const file = join(dir, name);
    const yaml = readFileSync(file, 'utf-8');
    const parsed = parseTaskYaml(yaml);
    if (!parsed.valid || !parsed.spec) continue;
    recipes.push({ id: parsed.spec.id, spec: parsed.spec, yaml, file });
  }
  return recipes.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Copy a recipe into the workspace as `tasks/<id>/task.yaml`. Refuses to overwrite an existing
 * workflow with the same id (unless `overwrite`). Returns the installed spec.
 */
export function installWorkflowRecipe(
  workspaceRoot: string,
  recipeId: string,
  opts: { dir?: string; overwrite?: boolean } = {},
): TaskSpec {
  const recipe = listWorkflowRecipes(opts.dir ?? getBundledRecipesDir()).find((r) => r.id === recipeId);
  if (!recipe) throw new Error(`Unknown workflow recipe "${recipeId}"`);
  const target = taskYamlPath(workspaceRoot, recipe.id);
  if (existsSync(target) && !opts.overwrite) {
    throw new Error(`A workflow named "${recipe.id}" already exists in this workspace`);
  }
  mkdirSync(taskDir(workspaceRoot, recipe.id), { recursive: true });
  atomicWriteFileSync(target, recipe.yaml);
  return recipe.spec;
}
