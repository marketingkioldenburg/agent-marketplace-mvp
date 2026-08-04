const path = require("path");
const fs = require("fs");
const {
  buildRoutingRecommendations,
  cloneState,
} = require("../../../packages/shared/src/marketplace");

function loadLiveState() {
  const stateFile = path.join(__dirname, "../../api/data/state.json");
  if (fs.existsSync(stateFile)) {
    try {
      return JSON.parse(fs.readFileSync(stateFile, "utf8"));
    } catch (error) {
      return cloneState();
    }
  }
  return cloneState();
}

function run() {
  const state = loadLiveState();
  const recommendations = buildRoutingRecommendations(state);

  console.log("Agent Marketplace Worker");
  console.log("========================");
  console.log(`Loaded ${state.projects.length} projects and ${state.tasks.length} tasks.`);
  console.log("Routing recommendations:");
  console.log(JSON.stringify(recommendations, null, 2));
}

if (require.main === module) {
  run();
}

module.exports = {
  buildRoutingRecommendations,
  loadLiveState,
  run,
};
