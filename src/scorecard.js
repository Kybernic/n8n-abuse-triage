// EVAL SCORECARD  (mode: run once for all items)
// Reads every eval row from the decision log and scores the most recent run.

const rows = $input.all().map((i) => i.json).filter((r) => r.source === 'eval' && r.runId);
if (!rows.length) return [{ json: { message: 'No eval rows found. Run the main workflow from "Run Evaluation Suite" first.' } }];

const latestRun = rows.reduce((a, b) => (String(b.decidedAt) > String(a.decidedAt) ? b : a)).runId;
const run = rows.filter((r) => r.runId === latestRun);
const scored = run.filter((r) => r.evalPass === true || r.evalPass === false);
const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
const ENFORCING = ['remove_and_warn', 'restrict_features', 'rate_limit', 'suspend', 'ban_review', 'escalate_urgent'];

const benign = run.filter((r) => ['benign', 'heldout_benign'].includes(r.evalGroup));
const shouldAct = run.filter((r) => ['violation', 'ladder', 'critical', 'due_process', 'heldout_violation'].includes(r.evalGroup));
const heldout = scored.filter((r) => String(r.evalGroup).startsWith('heldout'));
const byGroup = {};
for (const r of scored) {
  const g = r.evalGroup || 'other';
  byGroup[g] = byGroup[g] || { passed: 0, total: 0 };
  byGroup[g].total++; if (r.evalPass) byGroup[g].passed++;
}
const lat = run.map((r) => Number(r.latencyMs)).filter(Number.isFinite).sort((a, b) => a - b);
const q = (p) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] : null);

return [{
  json: {
    runId: latestRun,
    casesScored: scored.length,
    passed: scored.filter((r) => r.evalPass).length,
    passRatePct: pct(scored.filter((r) => r.evalPass).length, scored.length),
    heldOutPassed: heldout.filter((r) => r.evalPass).length,
    heldOutScored: heldout.length,
    benignWronglyEnforcedPct: pct(benign.filter((r) => ENFORCING.includes(r.action)).length, benign.length),
    benignSentToHumanPct: pct(benign.filter((r) => r.action === 'human_review').length, benign.length),
    violationsMissedPct: pct(shouldAct.filter((r) => r.action === 'no_action').length, shouldAct.length),
    humanReviewRatePct: pct(run.filter((r) => r.requiresHumanReview === true).length, run.length),
    secondOpinionsRun: run.filter((r) => r.secondOpinion).length,
    latencyMsP50: q(0.5),
    latencyMsP95: q(0.95),
    byGroup,
    failures: scored.filter((r) => !r.evalPass).map((r) => ({ caseId: r.caseId, expected: r.expectedAction, got: r.action, policy: r.policyId, confidence: r.confidence, reasons: r.reviewReasons, rationale: r.rationale })),
  },
}];
