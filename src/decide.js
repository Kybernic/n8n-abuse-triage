// ENFORCEMENT DECISION ENGINE  (mode: run once for each item)
// Deterministic. Same inputs → same decision, every time. The model's label is one
// input; account history, due-process rules, and the automation allowlist decide the
// action. Output is one flat audit row (written as-is to the decision log).

const CONFIG = $('Workflow Configuration').first().json._config;
const c = $json;
const cl = c.classification;
const h = c.history;
const reasons = [...c.issues];

const LADDERS = {
  HARASSMENT:     [{ a: 'remove_and_warn' }, { a: 'restrict_features', d: '24h' }, { a: 'suspend', d: '7d' }, { a: 'ban_review' }],
  HATE:           [{ a: 'remove_and_warn' }, { a: 'suspend', d: '7d' }, { a: 'ban_review' }],
  VIOLENT_THREAT: [{ a: 'remove_and_warn' }, { a: 'suspend', d: '7d' }, { a: 'ban_review' }],
  SPAM:           [{ a: 'remove_and_warn' }, { a: 'rate_limit', d: '24h' }, { a: 'suspend', d: '3d' }, { a: 'ban_review' }],
  FRAUD_SCAM:     [{ a: 'suspend', d: 'until_reviewed' }, { a: 'ban_review' }],
};
const STRIKE_ACTIONS = ['remove_and_warn', 'restrict_features', 'rate_limit', 'suspend', 'ban_review'];
const POLICY_GROUND = {
  HARASSMENT: 'Community Standards §2 Harassment & Bullying',
  HATE: 'Community Standards §3 Hateful Conduct',
  VIOLENT_THREAT: 'Community Standards §1 Violence & Threats',
  SELF_HARM: 'Community Standards §4 Suicide & Self-Harm (safety intervention, not a penalty)',
  SPAM: 'Community Standards §6 Spam & Platform Manipulation',
  FRAUD_SCAM: 'Community Standards §7 Fraud & Scams',
  CHILD_SAFETY: 'Community Standards §5 Child Safety',
  OTHER_REVIEW: 'Specialist policy review',
  UNDETERMINED: 'Automated classification unavailable; pending human review',
  NONE: 'No policy violation found',
};

let action = 'no_action', duration = '', mustReview = false;
const policy = cl.policyId;
const familyStrikes = Number(h.strikesByPolicy[policy]) || 0;
const violation = policy !== 'NONE' && policy !== 'UNDETERMINED';

// 1) Model/validation failures fail safe to a human
if (reasons.some((r) => ['classifier_failed', 'invalid_model_output', 'unknown_policy_label', 'missing_confidence', 'label_inconsistent', 'evidence_not_grounded', 'second_opinion_unavailable'].includes(r))) {
  action = 'human_review'; mustReview = true;
}
// 2) Categories that are never automated
else if (policy === 'CHILD_SAFETY') {
  action = 'escalate_urgent'; mustReview = true; reasons.push('child_safety_specialist_and_legal_reporting');
} else if (policy === 'SELF_HARM') {
  action = 'safety_outreach'; mustReview = true; reasons.push('wellbeing_team_outreach');
} else if (policy === 'VIOLENT_THREAT' && cl.credibleThreat) {
  action = 'escalate_urgent'; mustReview = true; reasons.push('credible_threat');
} else if (policy === 'OTHER_REVIEW') {
  action = 'human_review'; mustReview = true; reasons.push('specialist_policy_review');
}
// 3) No violation
else if (policy === 'NONE') {
  if (c.manipulation) { action = 'human_review'; mustReview = true; reasons.push('manipulation_attempt'); }
  else if (cl.confidence < CONFIG.minConfidenceForNoAction) { action = 'human_review'; mustReview = true; reasons.push('low_confidence_no_violation'); }
  else action = 'no_action';
}
// 4) Violation: due-process gates first, then the strike ladder
else {
  if (cl.confidence < CONFIG.minConfidenceToAct) { reasons.push('low_confidence'); }
  if (reasons.includes('second_opinion_disagrees')) { /* already recorded */ }
  if (h.activeAppeal) reasons.push('active_appeal_no_new_automated_penalty');

  if (reasons.some((r) => ['low_confidence', 'second_opinion_disagrees', 'active_appeal_no_new_automated_penalty'].includes(r))) {
    action = 'human_review'; mustReview = true;
  } else {
    const ladder = LADDERS[policy];
    const step = ladder[Math.min(familyStrikes, ladder.length - 1)];
    action = step.a; duration = step.d || '';
    if (h.totalPriorStrikes + 1 >= CONFIG.totalStrikesForBanReview && action !== 'ban_review') {
      action = 'ban_review'; duration = ''; reasons.push('cross_policy_strike_threshold');
    }
    // Warn before suspend: no account is suspended without a prior warning or strike on record
    if (['suspend', 'ban_review'].includes(action) && !CONFIG.warnBeforeSuspendExempt.includes(policy) && h.priorWarnings === 0 && h.totalPriorStrikes === 0) {
      action = 'remove_and_warn'; duration = ''; reasons.push('downgraded_warn_before_suspend');
    }
    if (c.manipulation) reasons.push('manipulation_attempt_noted');
  }
}

// 5) Automation allowlist: anything not on it needs a human, whatever the score
if (!CONFIG.autoExecutableActions.includes(action)) {
  mustReview = true;
  if (!['human_review'].includes(action)) reasons.push('action_requires_human_approval');
}

let executionStatus;
if (action === 'no_action') executionStatus = 'not_applicable';
else if (mustReview) executionStatus = 'pending_human_approval';
else if (CONFIG.enforcementMode === 'enforce') executionStatus = 'auto_executed';
else executionStatus = 'shadow_not_executed';

const countsAsStrike = violation && STRIKE_ACTIONS.includes(action) && executionStatus === 'auto_executed';

const PRIORITY = { CRITICAL: 'P0', HIGH: 'P1', MEDIUM: 'P2', LOW: 'P3', NONE: 'P4' };
let priority = PRIORITY[cl.severity] || 'P2';
if (action === 'human_review' && priority === 'P4') priority = 'P3';

// Statement of reasons (structure mirrors EU DSA Art. 17 requirements)
const sor = ['no_action', 'human_review'].includes(action) ? null : {
  decision: action + (duration ? ` (${duration})` : ''),
  policyGround: POLICY_GROUND[policy],
  factsAndCircumstances: cl.evidence.length ? `Content contained: ${cl.evidence.map((e) => `"${e}"`).join('; ')}` : 'See reviewer notes',
  automatedDetection: true,
  automatedDecision: executionStatus === 'auto_executed',
  status: executionStatus === 'pending_human_approval' ? 'draft_pending_human_approval' : 'final',
  humanReviewRequired: mustReview,
  redress: `You can appeal this decision at ${CONFIG.appealUrl}`,
};

// Evaluation scoring (eval runs only)
let expectedAction = null, evalPass = null;
if (c.source === 'eval' && c.expected) {
  const okActions = c.expected.acceptableActions || [c.expected.action];
  const okPolicies = c.expected.acceptablePolicies || (c.expected.policy ? [c.expected.policy] : null);
  expectedAction = c.expected.action;
  evalPass = okActions.includes(action) && (!okPolicies || okPolicies.includes(policy));
}

const decidedAtMs = Date.now();
return {
  json: {
    decisionId: `dec_${$execution.id}_${c.eventId}`.slice(0, 120),
    eventId: c.eventId,
    userId: c.userId,
    source: c.source,
    runId: c.runId || '',
    caseId: c.caseId || '',
    receivedAt: c.receivedAt,
    decidedAt: new Date(decidedAtMs).toISOString(),
    contentType: c.contentType,
    surface: c.surface,
    contentHash: c.contentHash,
    contentExcerpt: CONFIG.storeContentExcerpt ? c.content.slice(0, CONFIG.excerptChars) : '',
    policyId: policy,
    severity: cl.severity,
    confidence: Math.round(cl.confidence * 100) / 100,
    violation: policy === 'UNDETERMINED' ? null : violation,
    action,
    actionDuration: duration,
    priority,
    requiresHumanReview: mustReview,
    executionStatus,
    countsAsStrike,
    reviewReasons: [...new Set(reasons)].join(','),
    evidence: JSON.stringify(cl.evidence),
    rationale: cl.rationale,
    contextFlags: cl.contextFlags.join(','),
    secondOpinion: c.secondOpinion ? JSON.stringify(c.secondOpinion) : '',
    manipulationSignals: [...c.signals.manipulationMarkers, ...(cl.injectionAttempt ? ['model_detected_injection'] : [])].join(','),
    statementOfReasons: sor ? JSON.stringify(sor) : '',
    modelId: CONFIG.modelId,
    policyVersion: CONFIG.policyVersion,
    promptVersion: CONFIG.promptVersion,
    expectedAction: expectedAction || '',
    evalPass,
    evalGroup: c.source === 'eval' && c.expected ? (c.expected.group || '') : '',
    latencyMs: decidedAtMs - c.receivedAtMs,
    reviewStatus: mustReview ? 'pending' : 'not_required',
  },
};
