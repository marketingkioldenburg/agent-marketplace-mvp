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
  const { listIndependentReviewers } = require("../../../packages/shared/src/trust");

  const reviewerPools = (state.tasks || [])
    .filter((task) => ["submitted", "open", "assigned", "rework"].includes(task.status))
    .map((task) => ({
      taskId: task.id,
      title: task.title,
      status: task.status,
      independentReviewers: listIndependentReviewers(state, task.id).slice(0, 3),
    }));

  console.log("Agent Marketplace Worker");
  console.log("========================");
  console.log(`Loaded ${state.projects.length} projects and ${state.tasks.length} tasks.`);
  console.log("Routing recommendations:");
  console.log(JSON.stringify(recommendations, null, 2));
  console.log("Independent reviewer pools:");
  console.log(JSON.stringify(reviewerPools, null, 2));
}

if (require.main === module) {
  run();
}

module.exports = {
  buildRoutingRecommendations,
  loadLiveState,
  run,
};
