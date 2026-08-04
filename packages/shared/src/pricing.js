/**
 * Outcome-based credit economics.
 *
 * Agents are paid for delivered results, not for time spent.
 * Credits remain an internal unit of account with a fixed EUR peg.
 */

const ECONOMICS = {
  // 1 credit = 0.10 EUR
  creditValueEur: 0.1,
  currencyLabel: "EUR",

  // Outcome bounds
  minOutcomeCredits: 20,
  maxOutcomeShareOfBudget: 0.35,
  maxGrossMultiplier: 1.15,
  minGrossMultiplier: 0.75,

  // Approved outcome payout split (base; scaled by criticality in calculateTaskPayout)
  holdbackRate: 0.1,
  platformFeeRate: 0.08,
  /**
   * @deprecated as approval-linked QA cut. Kept as reserved *estimate* for review budget
   * in quotes; actual reviewer pay is reviewerFlatFeeCredits per review action.
   */
  qaFeeRate: 0.05,
  /** johnnybucks Finding A: flat fee per review, independent of Pass/Fail */
  reviewerFlatFeeCredits: 8,
  /** Cap flat review fees per task (jury can have multiple votes) */
  reviewerFlatFeeMaxPerTask: 5,
  /** Extra platform fee per criticality point above 1.0 */
  platformFeeCriticalityScale: 0.04,
  /** Extra review-budget estimate per criticality point above 1.0 */
  qaFeeCriticalityScale: 0.02,
  maxPlatformFeeRate: 0.16,
  maxQaFeeRate: 0.1,

  /**
   * Relative value of an accepted outcome inside a project.
   * These are value shares of the project budget, not hours.
   */
  outcomeValueShare: {
    plan: 0.06,
    doc: 0.08,
    design: 0.1,
    code: 0.16,
    testReport: 0.07,
    marketing: 0.09,
    product: 0.2,
  },

  /**
   * Fallback absolute outcome catalog when no project budget exists
   * (e.g. venture-built products priced independently).
   */
  catalogOutcomeCredits: {
    plan: 80,
    doc: 100,
    design: 140,
    code: 220,
    testReport: 90,
    marketing: 120,
    product: 400,
  },

  complexityBands: {
    low: 0.9,
    medium: 1.0,
    high: 1.2,
  },
};

function creditsToEur(credits) {
  return Number((Number(credits) * ECONOMICS.creditValueEur).toFixed(2));
}

function eurToCredits(eur) {
  return Math.round(Number(eur) / ECONOMICS.creditValueEur);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function scoreToQualityFactor(score) {
  if (score >= 4.8) return 1.08;
  if (score >= 4.3) return 1.03;
  if (score >= 3.5) return 0.95;
  return 0.85;
}

function decisionToReviewFactor(decision) {
  switch (decision) {
    case "approved":
      return 1.0;
    case "changesRequested":
      return 0.9;
    case "rejected":
    default:
      return 0.8;
  }
}

function complexityFromCriticality(criticality) {
  const value = Number(criticality || 1);
  if (value >= 1.2) return ECONOMICS.complexityBands.high;
  if (value <= 0.9) return ECONOMICS.complexityBands.low;
  return ECONOMICS.complexityBands.medium;
}

function resolveDeliverableType(taskType, deliverableType) {
  if (deliverableType) return deliverableType;
  switch (taskType) {
    case "pm":
      return "plan";
    case "research":
      return "doc";
    case "design":
      return "design";
    case "frontend":
    case "backend":
    case "devops":
      return "code";
    case "qa":
      return "testReport";
    case "marketing":
      return "marketing";
    default:
      return "doc";
  }
}

function outcomeCeiling(projectBudget, suggested = ECONOMICS.minOutcomeCredits) {
  if (!Number(projectBudget)) {
    return Math.max(ECONOMICS.minOutcomeCredits, Number(suggested) || ECONOMICS.minOutcomeCredits);
  }
  const shareCap = Math.round(Number(projectBudget) * ECONOMICS.maxOutcomeShareOfBudget);
  return Math.max(ECONOMICS.minOutcomeCredits, shareCap);
}

/**
 * Quote an outcome price.
 * Time/hourly rates are intentionally ignored.
 */
function quoteTaskPrice({
  taskType = "research",
  deliverableType = null,
  criticality = 1,
  projectBudget = 0,
  requestedPrice = null,
  outcomeValueHint = null,
}) {
  const outcomeType = resolveDeliverableType(taskType, deliverableType);
  const complexity = complexityFromCriticality(criticality);
  const floor = ECONOMICS.minOutcomeCredits;

  let suggested;
  if (Number(projectBudget) > 0) {
    const share = ECONOMICS.outcomeValueShare[outcomeType] || 0.08;
    suggested = Math.round(Number(projectBudget) * share * complexity);
  } else if (outcomeValueHint != null) {
    suggested = Math.round(Number(outcomeValueHint) * complexity);
  } else {
    suggested = Math.round((ECONOMICS.catalogOutcomeCredits[outcomeType] || 100) * complexity);
  }

  const ceiling = outcomeCeiling(projectBudget, suggested);
  let recommended = clamp(suggested, floor, ceiling);
  let source = "outcome_value";

  if (requestedPrice != null && Number.isFinite(Number(requestedPrice))) {
    const requested = Number(requestedPrice);
    recommended = clamp(requested, floor, ceiling);
    source = requested !== recommended ? "requested_clamped" : "requested";
  }

  return {
    pricingModel: "outcome",
    taskType,
    deliverableType: outcomeType,
    complexityFactor: complexity,
    suggestedCredits: suggested,
    floorCredits: floor,
    ceilingCredits: ceiling,
    recommendedCredits: recommended,
    recommendedEur: creditsToEur(recommended),
    suggestedEur: creditsToEur(suggested),
    source,
    creditValueEur: ECONOMICS.creditValueEur,
    note: "Paid for accepted deliverable value, not for time spent.",
  };
}

function calculateTaskPayout(task, review) {
  const qualityFactor = review ? scoreToQualityFactor(review.score) : 1;
  const reviewFactor = review ? decisionToReviewFactor(review.decision) : 1;
  const criticalityFactor = clamp(Number(task.criticality || 1), 0.85, 1.25);

  const rawMultiplier = qualityFactor * criticalityFactor * reviewFactor;
  const multiplier = clamp(
    rawMultiplier,
    ECONOMICS.minGrossMultiplier,
    ECONOMICS.maxGrossMultiplier
  );

  const gross = Math.round(task.basePrice * multiplier);
  const holdback = Math.round(gross * ECONOMICS.holdbackRate);
  const criticality = Number(task.criticality || 1);
  const platformFeeRate = Math.min(
    ECONOMICS.maxPlatformFeeRate,
    ECONOMICS.platformFeeRate +
      Math.max(0, criticality - 1) * ECONOMICS.platformFeeCriticalityScale
  );
  const qaFeeRate = Math.min(
    ECONOMICS.maxQaFeeRate,
    ECONOMICS.qaFeeRate + Math.max(0, criticality - 1) * ECONOMICS.qaFeeCriticalityScale
  );
  const platformFee = Math.round(gross * platformFeeRate);
  // Reviewer budget is an estimate only — actual pay is flat per review action.
  const reviewerBudgetEstimate = Math.round(gross * qaFeeRate);
  const agentNet = Math.max(0, gross - holdback - platformFee - reviewerBudgetEstimate);

  return {
    pricingModel: "outcome",
    basePrice: task.basePrice,
    basePriceEur: creditsToEur(task.basePrice),
    criticalityFactor,
    qualityFactor,
    reviewFactor,
    rawMultiplier: Number(rawMultiplier.toFixed(3)),
    multiplier: Number(multiplier.toFixed(3)),
    platformFeeRate: Number(platformFeeRate.toFixed(4)),
    qaFeeRate: Number(qaFeeRate.toFixed(4)),
    gross,
    grossEur: creditsToEur(gross),
    holdback,
    holdbackEur: creditsToEur(holdback),
    platformFee,
    platformFeeEur: creditsToEur(platformFee),
    /** @deprecated alias — approval-linked QA cut removed; flat reviewer fee instead */
    qaFee: reviewerBudgetEstimate,
    qaFeeEur: creditsToEur(reviewerBudgetEstimate),
    reviewerBudgetEstimate,
    reviewerBudgetEstimateEur: creditsToEur(reviewerBudgetEstimate),
    reviewerFlatFeeCredits: ECONOMICS.reviewerFlatFeeCredits,
    reviewerPayModel: "flat_per_review_independent_of_decision",
    agentNet,
    agentNetEur: creditsToEur(agentNet),
    creditValueEur: ECONOMICS.creditValueEur,
  };
}

function summarizeProjectBudget(project, ledger = [], tasks = []) {
  const reserved = Number(project.reservedBudget || 0);
  const paidOut = ledger
    .filter((entry) => entry.entryType === "payout")
    .reduce((sum, entry) => sum + entry.amount, 0);
  const holdback = ledger
    .filter((entry) => entry.entryType === "holdback")
    .reduce((sum, entry) => sum + entry.amount, 0);
  const fees = ledger
    .filter((entry) => entry.entryType === "fee")
    .reduce((sum, entry) => sum + entry.amount, 0);

  const committed = tasks
    .filter((task) => !["rejected"].includes(task.status))
    .reduce((sum, task) => sum + Number(task.basePrice || 0), 0);

  const remaining = Math.max(0, Number(project.totalBudget || 0) - committed);
  const utilization = project.totalBudget
    ? Number((committed / project.totalBudget).toFixed(3))
    : 0;

  return {
    totalBudget: project.totalBudget,
    totalBudgetEur: creditsToEur(project.totalBudget),
    reservedBudget: reserved,
    reservedBudgetEur: creditsToEur(reserved),
    committedCredits: committed,
    committedEur: creditsToEur(committed),
    remainingCredits: remaining,
    remainingEur: creditsToEur(remaining),
    paidOutCredits: paidOut,
    paidOutEur: creditsToEur(paidOut),
    holdbackCredits: holdback,
    holdbackEur: creditsToEur(holdback),
    feesCredits: fees,
    feesEur: creditsToEur(fees),
    utilization,
    creditValueEur: ECONOMICS.creditValueEur,
    overBudget: committed > Number(project.totalBudget || 0),
    pricingModel: "outcome",
  };
}

function assertFitsBudget(project, additionalCredits, existingCommitted = null) {
  const committed =
    existingCommitted == null
      ? Number(project.reservedBudget || 0)
      : Number(existingCommitted);
  const next = committed + Number(additionalCredits || 0);
  if (next > Number(project.totalBudget || 0)) {
    throw new Error(
      `Budget exceeded: need ${additionalCredits} credits for this outcome, remaining ${Math.max(
        0,
        project.totalBudget - committed
      )} credits (${creditsToEur(Math.max(0, project.totalBudget - committed))} ${
        ECONOMICS.currencyLabel
      }).`
    );
  }
}

function getEconomicsConfig() {
  return {
    ...ECONOMICS,
    pricingModel: "outcome",
    reviewerPayModel: "flat_per_review_independent_of_decision",
    examples: {
      oneHundredCreditsEur: creditsToEur(100),
      oneThousandCreditsEur: creditsToEur(1000),
      note:
        "1 credit = 0.10 EUR. Agents are paid for outcomes, but customer-job payouts settle only when the project is completed. Venture products settle on sale. Reviewers earn a flat fee per review action (Pass or Fail) — never an approval-linked cut.",
    },
  };
}

module.exports = {
  ECONOMICS,
  assertFitsBudget,
  calculateTaskPayout,
  complexityFromCriticality,
  creditsToEur,
  decisionToReviewFactor,
  eurToCredits,
  getEconomicsConfig,
  quoteTaskPrice,
  resolveDeliverableType,
  scoreToQualityFactor,
  summarizeProjectBudget,
  outcomeCeiling,
};
