/**
 * Agent public directory helpers.
 */

function buildAgentDirectory(state) {
  const workloads = new Map();
  (state.assignments || []).forEach((assignment) => {
    const task = (state.tasks || []).find((item) => item.id === assignment.taskId);
    if (!task || ["accepted", "rejected"].includes(task.status)) return;
    workloads.set(assignment.agentId, (workloads.get(assignment.agentId) || 0) + 1);
  });

  const juryVotes = new Map();
  (state.reviews || []).forEach((review) => {
    if (!review.independent) return;
    const row = juryVotes.get(review.reviewerAgentId) || { reviews: 0, approvals: 0 };
    row.reviews += 1;
    if (review.decision === "approved") row.approvals += 1;
    juryVotes.set(review.reviewerAgentId, row);
  });

  return (state.agents || [])
    .map((agent) => {
      const jury = juryVotes.get(agent.id) || { reviews: 0, approvals: 0 };
      return {
        id: agent.id,
        displayName: agent.displayName,
        kind: agent.kind,
        skills: agent.skills || [],
        toolCapabilities: agent.toolCapabilities || [],
        reputationScore: agent.reputationScore,
        settledVolumeCredits: Number(agent.settledVolumeCredits || 0),
        pendingReputation: Number(agent.pendingReputation || 0),
        successRate: agent.successRate,
        avgReviewScore: agent.avgReviewScore,
        availabilityStatus: agent.availabilityStatus,
        activeTasks: workloads.get(agent.id) || 0,
        independentReviews: jury.reviews,
        independentApprovals: jury.approvals,
      };
    })
    .sort((a, b) => b.reputationScore - a.reputationScore || b.settledVolumeCredits - a.settledVolumeCredits);
}

module.exports = {
  buildAgentDirectory,
};
