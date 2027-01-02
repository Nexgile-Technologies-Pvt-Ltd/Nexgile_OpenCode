/**
 * From a model that a company has in another program to drafts of its map (DRF-4, docs/cloud/company-map-models.md).
 *
 *   const read = readModel(files)
 *   if (read.ok) draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-04', tables })
 *
 * Nothing in a file is run, and no name in it leads to another file of this machine. What the map cannot say is listed with its reason (`left`), and
 * nothing is translated by a guess.
 */
import { readDatabricks } from './databricks.ts'
import { readDbt } from './dbt.ts'
import { refuse, type ModelFile, type ModelFormat, type ReadModel } from './model.ts'
import { formatOf } from './format.ts'
import { readOssie } from './ossie.ts'
import { readPowerBi } from './power-bi/index.ts'
import { isSemanticViewSql, readSnowflake } from './snowflake.ts'

export { draftFromModel, lineFrom, type Counted, type FromModel, type KnownTable, type ModelDrafts, type NumberFound, type TableAt } from './draft.ts'
export { sameFormula } from './tree.ts'
export { formatOf, isModelFile } from './format.ts'
export { FORMAT_NAMES, MODEL_FORMATS, PART_KINDS, type Left, type Lies, type ModelFile, type ModelFormat, type ModelRefusal, type PartKind, type Place, type ReadModel, type TheirModel } from './model.ts'
export { pickModel, PICK_LIMITS, type Chosen, type NotPicked, type Picked } from './pick.ts'
export { describedFrom, knownTable, type ReadTable } from './tables.ts'
export { INSTEAD, NOTES, REASONS, sayNote, sayWhy, type Instead, type Note, type NoteCode, type Why, type WhyCode } from './why.ts'

const READERS: Record<ModelFormat, (files: readonly ModelFile[]) => ReadModel> = { dbt: readDbt, power_bi: readPowerBi, snowflake: readSnowflake, databricks: readDatabricks, ossie: readOssie }

/** The model in these files. Without a format, the files themselves say what they are. */
export function readModel(files: readonly ModelFile[], format: ModelFormat | null = formatOf(files)): ReadModel {
  if (files.every(({ text }) => text.trim() === '')) return refuse('empty', files.length === 0 ? 'There is no file in it that holds a model.' : 'The file is empty.', files.length === 1 ? { file: files[0]!.path } : {})
  if (files.length === 1 && isSemanticViewSql(files[0]!.text)) return refuse('not_a_model', 'This is the SQL that makes a semantic view. Bring in its YAML: select system$read_yaml_from_semantic_view(\'<name of the view>\').', { file: files[0]!.path })
  const read = format && READERS[format]
  return read ? read(files) : refuse('not_a_model', 'This is no model of dbt, Power BI, Snowflake or Databricks, and no open semantic file.', files.length === 1 ? { file: files[0]!.path } : {})
}
