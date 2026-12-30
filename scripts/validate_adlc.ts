import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

interface SchemaObject {
  $id?: string;
  $ref?: string;
  $defs?: Record<string, SchemaObject>;
  type?: string | string[];
  const?: JsonValue;
  enum?: JsonValue[];
  pattern?: string;
  not?: SchemaObject;
  allOf?: SchemaObject[];
  if?: SchemaObject;
  then?: SchemaObject;
  exclusiveMaximum?: number;
  minLength?: number;
  minItems?: number;
  uniqueItems?: boolean;
  minimum?: number;
  maximum?: number;
  required?: string[];
  additionalProperties?: boolean | SchemaObject;
  properties?: Record<string, SchemaObject>;
  items?: SchemaObject;
}

export interface SchemaRegistry {
  byId: Map<string, SchemaObject>;
}

export interface ValidationIssue {
  file: string;
  path: string;
  message: string;
}

export function loadSchemaRegistry(schemaDir: string): SchemaRegistry {
  const byId = new Map<string, SchemaObject>();
  for (const file of [
    "ast_anchor.schema.json",
    "glossary.schema.json",
    "milestone.schema.json",
    "spec.schema.json",
    "task.schema.json",
    "deploy_smoke_receipt.schema.json",
  ]) {
    const raw = readFileSync(join(schemaDir, file), "utf8");
    const parsed = JSON.parse(raw) as SchemaObject;
    if (parsed.$id) {
      byId.set(parsed.$id, parsed);
    }
    byId.set(file, parsed);
  }
  return { byId };
}

function resolveRef(ref: string, currentSchema: SchemaObject, registry: SchemaRegistry): SchemaObject {
  const [docPart, pointerPart] = ref.split("#");
  const targetDoc = docPart ? registry.byId.get(docPart) : currentSchema;
  if (!targetDoc) {
    throw new Error(`Unresolved schema ref document: ${ref}`);
  }
  if (!pointerPart || pointerPart === "/") {
    return targetDoc;
  }
  const segments = pointerPart.split("/").filter(Boolean);
  let cursor: unknown = targetDoc;
  for (const seg of segments) {
    if (typeof cursor !== "object" || cursor === null || !(seg in cursor)) {
      throw new Error(`Unresolved schema ref pointer: ${ref}`);
    }
    cursor = (cursor as Record<string, unknown>)[seg];
  }
  return cursor as SchemaObject;
}

function matchesType(value: unknown, expected: string): boolean {
  if (expected === "null") return value === null;
  if (expected === "array") return Array.isArray(value);
  if (expected === "object") return typeof value === "object" && value !== null && !Array.isArray(value);
  if (expected === "integer") return typeof value === "number" && Number.isInteger(value);
  return typeof value === expected;
}

function validateNode(
  value: unknown,
  schema: SchemaObject,
  rootDoc: SchemaObject,
  registry: SchemaRegistry,
  path: string,
  issues: ValidationIssue[],
  file: string,
): void {
  if (schema.$ref) {
    const refDoc = schema.$ref.includes("#")
      ? (schema.$ref.split("#")[0] ? registry.byId.get(schema.$ref.split("#")[0]) ?? rootDoc : rootDoc)
      : rootDoc;
    const resolved = resolveRef(schema.$ref, rootDoc, registry);
    validateNode(value, resolved, refDoc, registry, path, issues, file);
    return;
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesType(value, t))) {
      issues.push({ file, path, message: `expected type ${allowed.join("|")}, got ${Array.isArray(value) ? "array" : typeof value}` });
      return;
    }
  }

  if (schema.const !== undefined && value !== schema.const) {
    issues.push({ file, path, message: `expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}` });
  }

  if (schema.enum !== undefined && !schema.enum.includes(value as JsonValue)) {
    issues.push({ file, path, message: `value ${JSON.stringify(value)} not in enum ${JSON.stringify(schema.enum)}` });
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      issues.push({ file, path, message: `string length ${value.length} < minLength ${schema.minLength}` });
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      issues.push({ file, path, message: `string ${JSON.stringify(value)} does not match pattern ${schema.pattern}` });
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push({ file, path, message: `number ${value} < minimum ${schema.minimum}` });
    }
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
      issues.push({ file, path, message: `number ${value} >= exclusiveMaximum ${schema.exclusiveMaximum}` });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push({ file, path, message: `number ${value} > maximum ${schema.maximum}` });
    }
  }

  for (const branch of schema.allOf ?? []) {
    validateNode(value, branch, rootDoc, registry, path, issues, file);
  }

  // `if` subschemas in these contracts only constrain properties, so they are probed without a type.
  if (schema.if !== undefined && schema.then !== undefined) {
    const probe: ValidationIssue[] = [];
    validateNode(value, schema.if, rootDoc, registry, path, probe, file);
    if (probe.length === 0) validateNode(value, schema.then, rootDoc, registry, path, issues, file);
  }

  if (schema.not !== undefined) {
    const probe: ValidationIssue[] = [];
    validateNode(value, schema.not, rootDoc, registry, path, probe, file);
    if (probe.length === 0) {
      issues.push({ file, path, message: `value ${JSON.stringify(value)} matched forbidden schema constraint` });
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      issues.push({ file, path, message: `array length ${value.length} < minItems ${schema.minItems}` });
    }
    if (schema.uniqueItems) {
      const seen = new Set<string>();
      for (const item of value) {
        const key = JSON.stringify(item);
        if (seen.has(key)) {
          issues.push({ file, path, message: `duplicate item ${key} violates uniqueItems` });
        }
        seen.add(key);
      }
    }
    if (schema.items) {
      value.forEach((item, idx) => {
        validateNode(item, schema.items!, rootDoc, registry, `${path}[${idx}]`, issues, file);
      });
    }
  }

  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const req of schema.required ?? []) {
      if (!(req in obj)) {
        issues.push({ file, path: path ? `${path}.${req}` : req, message: `missing required property '${req}'` });
      }
    }
    for (const [key, propVal] of Object.entries(obj)) {
      const nextPath = path ? `${path}.${key}` : key;
      const propSchema = schema.properties?.[key];
      if (propSchema) {
        validateNode(propVal, propSchema, rootDoc, registry, nextPath, issues, file);
      } else if (schema.additionalProperties === false) {
        issues.push({ file, path: nextPath, message: `unexpected additional property '${key}'` });
      } else if (typeof schema.additionalProperties === "object") {
        validateNode(propVal, schema.additionalProperties, rootDoc, registry, nextPath, issues, file);
      }
    }
  }
}

export function validateDocument(
  value: unknown,
  schemaName: "milestone.schema.json" | "spec.schema.json" | "task.schema.json" | "glossary.schema.json" | "deploy_smoke_receipt.schema.json",
  registry: SchemaRegistry,
  file = "<memory>",
): ValidationIssue[] {
  const schema = registry.byId.get(schemaName);
  if (!schema) {
    throw new Error(`Missing schema in registry: ${schemaName}`);
  }
  const issues: ValidationIssue[] = [];
  validateNode(value, schema, schema, registry, "$", issues, file);
  return issues;
}

export function validateGlossaryFile(file: string, registry: SchemaRegistry): ValidationIssue[] {
  let parsed: Record<string, unknown>;
  try {
    parsed = Bun.YAML.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch (err) {
    return [{ file, path: "$", message: `YAML parse error: ${String(err)}` }];
  }
  const issues = validateDocument(parsed, "glossary.schema.json", registry, file);
  const terms = Array.isArray(parsed?.terms) ? (parsed.terms as Array<{ term?: unknown }>) : [];
  const seen = new Set<string>();
  terms.forEach((entry, idx) => {
    if (typeof entry?.term !== "string") return;
    const norm = entry.term.trim().toLowerCase();
    if (seen.has(norm)) {
      issues.push({ file, path: `$.terms[${idx}].term`, message: `duplicate glossary term '${entry.term}'` });
    }
    seen.add(norm);
  });
  return issues;
}

const PLATFORM_REPOS = ["lago", "quilombo", "chapeleira", "escarlate", "tempo", "capoeira", "paje"];
const PLATFORM_PREFIXES = ["LAG", "QUI", "CHA", "ESC", "TEM", "CAP", "PAJ"];

// A repo outside the platform declares its own name and id prefix in docs/adlc_project.yaml.
// The extension applies only to that repo's documents.
function projectRegistry(
  absRepo: string,
  base: SchemaRegistry,
  issues: ValidationIssue[],
): SchemaRegistry {
  const file = join(absRepo, "docs", "adlc_project.yaml");
  if (!existsSync(file)) return base;
  let parsed: Record<string, unknown>;
  try {
    parsed = Bun.YAML.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch (err) {
    issues.push({ file, path: "$", message: `YAML parse error: ${String(err)}` });
    return base;
  }
  const { schema_version, repo, id_prefix, ...rest } = parsed ?? {};
  const validName = typeof repo === "string" && /^[a-z][a-z0-9-]{1,38}$/.test(repo) && !PLATFORM_REPOS.includes(repo);
  const validPrefix = typeof id_prefix === "string" && /^[A-Z]{3}$/.test(id_prefix) && !PLATFORM_PREFIXES.includes(id_prefix);
  if (schema_version !== "adlc_project/1" || !validName || !validPrefix || Object.keys(rest).length > 0) {
    issues.push({ file, path: "$", message: "invalid adlc_project/1: need repo and id_prefix that do not reuse platform names" });
    return base;
  }
  const shared = structuredClone(base.byId.get("ast_anchor.schema.json")!);
  const defs = shared.$defs!;
  defs.repo_enum.enum!.push(repo as string);
  for (const key of ["milestone_id", "spec_id", "task_id"]) {
    defs[key].pattern = defs[key].pattern!.replace("(LAG|", `(${id_prefix as string}|LAG|`);
  }
  const byId = new Map(base.byId);
  byId.set("ast_anchor.schema.json", shared);
  if (shared.$id) byId.set(shared.$id, shared);
  return { byId };
}

function listYamlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort()
    .map((f) => join(dir, f));
}

export interface ValidateReposResult {
  checkedFiles: number;
  milestones: number;
  specs: number;
  tasks: number;
  glossaries: number;
  issues: ValidationIssue[];
}

export function validateRepos(repoPaths: string[], schemaDir: string): ValidateReposResult {
  const registry = loadSchemaRegistry(schemaDir);
  const issues: ValidationIssue[] = [];
  const milestoneMap = new Map<string, { file: string; specs: string[]; status: string }>();
  const specMap = new Map<string, { file: string; tasks: string[]; acs: Set<string>; milestone: string; delivery: string }>();
  const taskMap = new Map<string, { file: string; spec: string; acs: string[]; milestone: string }>();

  let checkedFiles = 0;
  let glossaries = 0;

  for (const repoPath of repoPaths) {
    const absRepo = resolve(repoPath);
    const repoRegistry = projectRegistry(absRepo, registry, issues);
    const glossaryPath = join(absRepo, "docs", "glossary.yaml");
    if (existsSync(glossaryPath)) {
      checkedFiles += 1;
      glossaries += 1;
      issues.push(...validateGlossaryFile(glossaryPath, registry));
    }
    const groups: Array<[string, "milestone.schema.json" | "spec.schema.json" | "task.schema.json"]> = [
      [join(absRepo, "docs", "milestones"), "milestone.schema.json"],
      [join(absRepo, "docs", "specs"), "spec.schema.json"],
      [join(absRepo, "docs", "tasks"), "task.schema.json"],
    ];

    for (const [dir, schemaName] of groups) {
      for (const file of listYamlFiles(dir)) {
        checkedFiles += 1;
        let parsed: Record<string, unknown>;
        try {
          parsed = Bun.YAML.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
        } catch (err) {
          issues.push({ file, path: "$", message: `YAML parse error: ${String(err)}` });
          continue;
        }
        const docIssues = validateDocument(parsed, schemaName, repoRegistry, file);
        issues.push(...docIssues);

        const id = typeof parsed?.id === "string" ? parsed.id : "";
        if (!id) continue;

        if (schemaName === "milestone.schema.json") {
          if (milestoneMap.has(id)) {
            issues.push({ file, path: "$.id", message: `duplicate milestone id '${id}'` });
          } else {
            milestoneMap.set(id, {
              file,
              specs: Array.isArray(parsed.specs) ? (parsed.specs as string[]) : [],
              status: typeof parsed.status === "string" ? parsed.status : "",
            });
          }
        } else if (schemaName === "spec.schema.json") {
          if (specMap.has(id)) {
            issues.push({ file, path: "$.id", message: `duplicate spec id '${id}'` });
          } else {
            const acIds = new Set<string>();
            if (Array.isArray(parsed.acs)) {
              for (const ac of parsed.acs as Array<{ id?: string }>) {
                if (typeof ac?.id === "string") acIds.add(ac.id);
              }
            }
            specMap.set(id, {
              file,
              tasks: Array.isArray(parsed.tasks) ? (parsed.tasks as string[]) : [],
              acs: acIds,
              milestone: typeof parsed.milestone === "string" ? parsed.milestone : "",
              delivery: typeof parsed.delivery === "string" ? parsed.delivery : "",
            });
          }
        } else if (schemaName === "task.schema.json") {
          if (taskMap.has(id)) {
            issues.push({ file, path: "$.id", message: `duplicate task id '${id}'` });
          } else {
            taskMap.set(id, {
              file,
              spec: typeof parsed.spec === "string" ? parsed.spec : "",
              acs: Array.isArray(parsed.acs) ? (parsed.acs as string[]) : [],
              milestone: typeof parsed.milestone === "string" ? parsed.milestone : "",
            });
          }
        }
      }
    }
  }

  for (const [mid, m] of milestoneMap.entries()) {
    for (const sid of m.specs) {
      const spec = specMap.get(sid);
      if (!spec) {
        issues.push({ file: m.file, path: "$.specs", message: `milestone '${mid}' references missing spec '${sid}'` });
      } else if (m.status === "done" && spec.delivery !== "verified") {
        issues.push({
          file: m.file,
          path: "$.status",
          message: `done milestone '${mid}' references unverified spec '${sid}' (delivery='${spec.delivery}')`,
        });
      }
    }
  }

  for (const [sid, s] of specMap.entries()) {
    if (s.milestone && !milestoneMap.has(s.milestone)) {
      issues.push({ file: s.file, path: "$.milestone", message: `spec '${sid}' references missing milestone '${s.milestone}'` });
    }
    for (const tid of s.tasks) {
      if (!taskMap.has(tid)) {
        issues.push({ file: s.file, path: "$.tasks", message: `spec '${sid}' references missing task '${tid}'` });
      }
    }
  }

  for (const [tid, t] of taskMap.entries()) {
    const spec = specMap.get(t.spec);
    if (!spec) {
      issues.push({ file: t.file, path: "$.spec", message: `task '${tid}' references missing spec '${t.spec}'` });
      continue;
    }
    if (!spec.tasks.includes(tid)) {
      issues.push({ file: t.file, path: "$.spec", message: `spec '${t.spec}' does not list task '${tid}'` });
    }
    for (const ac of t.acs) {
      if (!spec.acs.has(ac)) {
        issues.push({ file: t.file, path: "$.acs", message: `task '${tid}' references undeclared AC '${ac}' on spec '${t.spec}'` });
      }
    }
  }

  return {
    checkedFiles,
    milestones: milestoneMap.size,
    specs: specMap.size,
    tasks: taskMap.size,
    glossaries,
    issues,
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const targets: string[] = [];
  let brainPath: string | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--brain" && args[i + 1]) {
      brainPath = args[i + 1];
      i += 1;
    } else {
      targets.push(args[i]);
    }
  }
  const allTargets = [
    ...(brainPath ? [brainPath] : []),
    ...(targets.length > 0 ? targets : brainPath ? [] : ["."]),
  ];
  const uniqueTargets = Array.from(new Set(allTargets.map((t) => resolve(t))));
  const schemaDir = join(dirname(dirname(import.meta.path)), "schemas");
  const result = validateRepos(uniqueTargets, schemaDir);
  if (result.issues.length > 0) {
    for (const issue of result.issues) {
      console.error(`FAIL ${issue.file} [${issue.path}]: ${issue.message}`);
    }
    console.error(`ADLC validation FAILED: ${result.issues.length} issue(s) across ${result.checkedFiles} file(s).`);
    process.exit(1);
  }
  console.log(
    `OK validate-adlc: ${result.checkedFiles} file(s) (${result.milestones} milestones, ${result.specs} specs, ${result.tasks} tasks, ${result.glossaries} glossaries) passed.`,
  );
}
