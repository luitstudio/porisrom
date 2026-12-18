// Decides the aggregate "CI result" from the `needs` context. Strict by design: every job must have
// finished with `success`. A skipped, cancelled or failed job is never treated as a pass, so the
// aggregate can never report success for work that did not run.
//
//   echo '<toJSON(needs)>' | node scripts/ci/aggregate-result.mjs
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function evaluate(needs) {
  const entries = Object.entries(needs ?? {});
  if (entries.length === 0) return { ok: false, lines: [], bad: ["(no jobs reported)"] };
  const lines = entries.map(([name, job]) => `${String(job?.result ?? "unknown").padEnd(10)} ${name}`);
  const bad = entries.filter(([, job]) => job?.result !== "success").map(([name]) => name);
  return { ok: bad.length === 0, lines, bad };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const result = evaluate(JSON.parse(readFileSync(0, "utf8")));
  console.log(result.lines.join("\n"));
  if (!result.ok) {
    console.error(`::error title=CI result::Not every job succeeded: ${result.bad.join(", ")}`);
    process.exit(1);
  }
  console.log("\nAll CI jobs succeeded.");
}
