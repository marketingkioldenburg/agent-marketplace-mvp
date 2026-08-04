const { cloneState, listAgentWorkloads } = require("../../../packages/shared/src/marketplace");

function rankAgentsForTask(state, task) {
  const workloads = listAgentWorkloads(state);
  return state.agents
    .map((agent) => {
      const workload = workloads.find((item) => item.agentId === agent.id);
      const skillMatch = agent.skills.includes(task.taskType) ? 2 : 0;
      const busyPenalty = agent.availabilityStatus === "busy" ? -1 : 0;
      const score = agent.reputationScore / 25 + skillMatch + busyPenalty - workload.activeTasks * 0.4;

      return {
        agentId: agent.id,
        displayName: agent.displayName,
        score: Number(score.toFixed(2)),
      };
    })
    .sort((a, b) => b.score - a.score);
}

function buildRoutingRecommendations(state) {
  return state.tasks
    .filter((task) => ["open", "rework", "submitted"].includes(task.status))
    .map((task) => ({
      taskId: task.id,
      title: task.title,
      status: task.status,
      recommendedAgents: rankAgentsForTask(state, task).slice(0, 3),
    }));
}

function run() {
  const state = cloneState();
  const recommendations = buildRoutingRecommendations(state);

  console.log("Agent Marketplace Worker");
  console.log("========================");
  console.log("Routing recommendations:");
  console.log(JSON.stringify(recommendations, null, 2));
}

if (require.main === module) {
  run();
}

module.exports = {
  buildRoutingRecommendations,
  rankAgentsForTask,
  run,
};
