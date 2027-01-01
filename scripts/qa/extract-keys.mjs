// Build-time helper: collect runtime setting/constant keys from app source into app-keys.json.
// Kept in repo so the fixture layer never hard-codes values that may be redacted by tooling.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

const files = [
  "src/db/seed.ts",
  "src/features/payment-capture/config.ts",
  "src/features/dashboard/sections.ts",
  "src/features/reports/goal-plan.ts",
  "src/features/reports/goals.ts",
  "src/features/backup/automatic.ts",
  "src/features/backup/repository.ts",
  "src/features/categories/consolidation.ts",
  "src/features/categories/ai-suggestions.ts",
  "src/features/categories/suggestion-types.ts",
  "src/features/suggestions/repository.ts",
  "src/features/rules/stats.ts",
  "src/features/projects/clustering.ts",
  "src/features/insights/repository.ts",
  "src/features/personal-assets/candidates.ts",
  "src/features/personal-assets/ai-candidates.ts",
  "src/features/voice-asr/constants.ts",
  "src/features/update/checker.ts",
  "src/features/transactions/smart-tag-migration.ts",
  "src/features/transactions/natural-language/deepseek.ts",
  "src/lib/appearance.ts",
  "src/theme/index.ts",
];

const out = {};
const re = /(?:export\s+)?const\s+([A-Za-z0-9_]+)\s*(?::[^=]+)?=\s*(['"`])((?:\\.|(?!\2)[^\\])*)\2/g;
const objRe = /(?:export\s+)?const\s+([A-Za-z0-9_]+)\s*(?::[^=]+)?=\s*\{([\s\S]*?)\}\s*(?:as\s+const)?;/g;
const propRe = /([A-Za-z0-9_]+)\s*:\s*(['"`])((?:\\.|(?!\2)[^\\])*)\2/g;

for (const rel of files) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, "utf8");
  let m;
  while ((m = re.exec(src))) {
    const value = m[3].replace(/\\(['"`\\])/g, "$1");
    out[`${rel}#${m[1]}`] = value;
  }
  while ((m = objRe.exec(src))) {
    let pm;
    while ((pm = propRe.exec(m[2]))) {
      out[`${rel}#${m[1]}.${pm[1]}`] = pm[3].replace(/\\(['"`\\])/g, "$1");
    }
  }
}

fs.writeFileSync(path.join(HERE, "app-keys.json"), JSON.stringify(out, null, 2), "utf8");
console.log(`wrote ${Object.keys(out).length} keys`);
