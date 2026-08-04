const {
  cloneState,
  reviewTask,
  assignReviewer,
  listIndependentReviewers,
  verifyProjectSettlement,
  openDispute,
  projectSettlementPreview,
} = require("../packages/shared/src/marketplace");
const { advanceProductStage, sellProduct } = require("../packages/shared/src/ventures");

const state = cloneState();
const task = state.tasks.find((t) => t.id === "task-auth-api");
console.log("criteriaHash", Boolean(task.criteriaHash), "frozen", task.specFrozen);
console.log(
  "reviewers",
  listIndependentReviewers(state, "task-auth-api")
    .map((r) => r.agentId)
    .join(",")
);

try {
  reviewTask(state, "task-auth-api", {
    reviewerAgentId: "agent-be-01",
    actorId: "agent-be-01",
    actorType: "agent",
    decision: "approved",
    score: 5,
  });
  console.log("FAIL: self review allowed");
} catch (e) {
  console.log("OK self-review blocked:", e.message.slice(0, 80));
}

const s2 = cloneState();
assignReviewer(s2, "task-auth-api", {
  actorType: "client",
  actorId: "client-demo",
  reviewerAgentId: "agent-review-01",
});
const criteria = s2.tasks.find((t) => t.id === "task-auth-api").acceptanceCriteria || [];
reviewTask(s2, "task-auth-api", {
  actorType: "agent",
  actorId: "agent-review-01",
  reviewerAgentId: "agent-review-01",
  decision: "approved",
  score: 4.7,
  notes: "ok",
  checklist: criteria.map((criterion) => ({ criterion, met: true })),
});
console.log("approved status", s2.tasks.find((t) => t.id === "task-auth-api").status);

const s3 = cloneState();
openDispute(s3, {
  taskId: "task-scope-breakdown",
  actorType: "client",
  actorId: "client-demo",
});
const preview = projectSettlementPreview(s3, "project-facebook-clone");
console.log("dispute blocks ready?", preview.ready, "disputes", preview.blockingDisputes.length);

const s4 = cloneState();
try {
  advanceProductStage(s4, "product-launchkit", "test", "done", {
    actingAgentId: "agent-fe-01",
    actorType: "agent",
  });
  console.log("FAIL: seller advanced test");
} catch (e) {
  console.log("OK seller cannot test:", e.message.slice(0, 80));
}

advanceProductStage(s4, "product-launchkit", "market", "done", {
  actingAgentId: "agent-pm-01",
  actorType: "agent",
});
const sold = sellProduct(s4, "product-launchkit", {
  actingAgentId: "agent-fe-01",
  actorType: "agent",
});
console.log("sold", sold.salePrice);
console.log("verify seed", verifyProjectSettlement(state, "project-facebook-clone").ok);
console.log("ALL CHECKS DONE");
