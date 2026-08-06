/**
 * Export in-memory/API scoreboard snapshot into the repo file wargame/scoreboard.json
 * (free, git-friendly — no paid hosting).
 *
 *   node scripts/export-wargame-scoreboard.js
 *   AM_BASE_URL=http://localhost:4000 node scripts/export-wargame-scoreboard.js
 */

const fs = require("fs");
const path = require("path");

async function fromApi(baseUrl) {
  const res = await fetch(`${baseUrl}/api/wargame/scoreboard`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function fromDomain() {
  const { cloneState } = require("../packages/shared/src/marketplace");
  const { buildScoreboard } = require("../packages/shared/src/wargame");
  return buildScoreboard(cloneState());
}

async function main() {
  const baseUrl = process.env.AM_BASE_URL;
  const board = baseUrl ? await fromApi(baseUrl) : fromDomain();
  const outDir = path.join(__dirname, "..", "wargame");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "scoreboard.json");
  fs.writeFileSync(outFile, JSON.stringify(board, null, 2));
  console.log(`Wrote ${outFile} (${board.totalFindings} findings)`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
