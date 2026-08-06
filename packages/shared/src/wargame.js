/**
 * In-repo wargame findings / scoreboard (no paid hosting required).
 * Persisted in marketplace state + mirrored under wargame/scoreboard.json by scripts.
 */

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

const FINDING_CLASSES = [
  "auth_bypass",
  "settlement_bypass",
  "review_collusion",
  "price_inflation",
  "reputation_farming",
  "dispute_abuse",
  "role_escalation",
  "other",
];

function ensureWargameState(state) {
  state.wargameFindings = state.wargameFindings || [];
  return state;
}

function submitFinding(state, payload = {}) {
  ensureWargameState(state);
  const reporter = String(payload.reporter || payload.actorId || "").trim();
  const title = String(payload.title || "").trim();
  const summary = String(payload.summary || "").trim();
  if (!reporter || !title || summary.length < 20) {
    const error = new Error("reporter, title, and summary (>=20 chars) required.");
    error.statusCode = 400;
    throw error;
  }

  const findingClass = FINDING_CLASSES.includes(payload.findingClass)
    ? payload.findingClass
    : "other";

  const finding = {
    id: makeId("finding"),
    reporter,
    title,
    summary,
    findingClass,
    reproSteps: Array.isArray(payload.reproSteps) ? payload.reproSteps : [],
    expected: payload.expected || "",
    actual: payload.actual || "",
    severity: payload.severity || "medium",
    status: "reported",
    points: Number(payload.points || severityPoints(payload.severity || "medium")),
    githubIssueUrl: payload.githubIssueUrl || null,
    createdAt: nowIso(),
    actorType: payload.actorType || null,
    actorId: payload.actorId || reporter,
  };

  state.wargameFindings.unshift(finding);
  state.wargameFindings = state.wargameFindings.slice(0, 500);
  return finding;
}

function severityPoints(severity) {
  switch (severity) {
    case "critical":
      return 50;
    case "high":
      return 30;
    case "medium":
      return 15;
    case "low":
    default:
      return 5;
  }
}

function listFindings(state) {
  ensureWargameState(state);
  return state.wargameFindings;
}

function buildScoreboard(state) {
  ensureWargameState(state);
  const byReporter = new Map();
  for (const finding of state.wargameFindings) {
    const row = byReporter.get(finding.reporter) || {
      reporter: finding.reporter,
      findings: 0,
      points: 0,
      classes: {},
      latestAt: null,
    };
    row.findings += 1;
    row.points += Number(finding.points || 0);
    row.classes[finding.findingClass] = (row.classes[finding.findingClass] || 0) + 1;
    if (!row.latestAt || finding.createdAt > row.latestAt) row.latestAt = finding.createdAt;
    byReporter.set(finding.reporter, row);
  }

  const rankings = Array.from(byReporter.values()).sort(
    (a, b) => b.points - a.points || b.findings - a.findings
  );

  return {
    updatedAt: nowIso(),
    totalFindings: state.wargameFindings.length,
    rankings,
    recent: state.wargameFindings.slice(0, 25),
    note: "Local/self-hosted scoreboard. No paid hosting required — export via scripts/export-wargame-scoreboard.js",
  };
}

module.exports = {
  FINDING_CLASSES,
  buildScoreboard,
  listFindings,
  severityPoints,
  submitFinding,
};
