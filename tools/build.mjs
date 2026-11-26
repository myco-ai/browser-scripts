// Validates every script and writes index.json.
//   node tools/build.mjs          write index.json
//   node tools/build.mjs --check  fail if index.json is out of date or a script is invalid
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const check = process.argv.includes("--check");
const statuses = new Set(["verified", "empty", "needs_input", "failing"]);
// Step types an imported script may use; agent replay and approval rules still apply in the App.
const nodeTypes = new Set(["navigate", "back", "forward", "reload", "click", "type", "select", "press", "hover", "drag", "scroll", "wait", "assert", "branch", "extract", "js", "screenshot", "tab", "dialog", "loop", "confirm", "note"]);
const idPattern = /^[a-z0-9_]{1,60}$/;
const errors = [];
const entries = [];

for (const category of readdirSync(join(root, "scripts")).sort()) {
  for (const file of readdirSync(join(root, "scripts", category)).filter((f) => f.endsWith(".json")).sort()) {
    const path = `scripts/${category}/${file}`;
    const raw = readFileSync(join(root, path));
    let s;
    try { s = JSON.parse(raw); } catch (e) { errors.push(`${path}: not JSON`); continue; }
    const fail = (m) => errors.push(`${path}: ${m}`);
    if (!idPattern.test(s.id || "") || file !== `${s.id}.json`) fail("id must match the file name ([a-z0-9_])");
    if (s.category !== category) fail("category must match the folder");
    if (!Number.isInteger(s.version) || s.version < 1) fail("version must be a positive integer");
    if (!statuses.has(s.status)) fail(`status must be one of ${[...statuses].join(", ")}`);
    if (typeof s.name !== "string" || !s.name.trim()) fail("name is required");
    const params = new Set((s.params || []).map((p) => p.name));
    const nodes = s.graph?.nodes || [];
    if (!nodes.length) fail("graph has no steps");
    const ids = new Set();
    for (const n of nodes) {
      if (ids.has(n.id)) fail(`duplicate step ${n.id}`);
      ids.add(n.id);
      if (!nodeTypes.has(n.type)) fail(`step ${n.id}: unsupported type ${n.type}`);
      if (n.type === "navigate" && !/^(https?:\/\/|\$\{[A-Za-z_][A-Za-z0-9_]*\})/.test(n.url || "")) fail(`step ${n.id}: navigate needs an http(s) URL or a \${parameter}`);
      // Code is fixed text: splicing parameters or page text into JS would run whatever they say.
      if (typeof n.code === "string" && n.code.includes("${")) fail(`step ${n.id}: \${…} inside code`);
      for (const m of JSON.stringify(n).matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g))
        if (!params.has(m[1]) && n.type !== "js") fail(`step ${n.id}: \${${m[1]}} is not a declared parameter`);
    }
    for (const [a, b] of s.graph?.edges || []) if (!ids.has(a) || !ids.has(b)) fail(`edge ${a} → ${b} names a missing step`);
    if ((s.params || []).some((p) => p.type === "secret")) fail("library scripts may not declare secret parameters");
    if (raw.length > 64 * 1024) fail("larger than 64 KB");
    entries.push({
      id: s.id, version: s.version, name: s.name, description: s.description || "", category,
      tags: s.tags || [], requires_login: !!s.requires_login, status: s.status,
      params: (s.params || []).map((p) => p.name), steps: nodes.length,
      file: path, sha256: createHash("sha256").update(raw).digest("hex"),
    });
  }
}
const seen = new Set();
for (const e of entries) { if (seen.has(e.id)) errors.push(`duplicate id ${e.id}`); seen.add(e.id); }
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }

const index = JSON.stringify({ schema: 1, scripts: entries }, null, 1) + "\n";
const target = join(root, "index.json");
if (check) {
  if (!existsSync(target) || readFileSync(target, "utf8") !== index) { console.error("index.json is out of date: run node tools/build.mjs"); process.exit(1); }
  console.log(`${entries.length} scripts valid; index.json up to date`);
} else {
  writeFileSync(target, index);
  console.log(`${entries.length} scripts valid; wrote index.json`);
}
