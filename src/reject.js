// BUILD REJECTION RECORD  (mode: run once for each item)
// Malformed signals are never silently dropped: they are logged with the reason,
// so the producing system can be fixed and nothing disappears from the audit trail.

const CONFIG = $('Workflow Configuration').first().json._config;
const c = $json;
let expectedAction = '', evalPass = null;
if (c.source === 'eval' && c.expected) {
  expectedAction = c.expected.action;
  evalPass = (c.expected.acceptableActions || [c.expected.action]).includes('rejected_invalid');
}
const now = Date.now();
return {
  json: {
    decisionId: `dec_${$execution.id}_${c.eventId}`.slice(0, 120),
    eventId: c.eventId,
    userId: c.userId || '',
    source: c.source,
    runId: c.runId || '',
    caseId: c.caseId || '',
    receivedAt: c.receivedAt,
    decidedAt: new Date(now).toISOString(),
    contentType: c.contentType,
    surface: c.surface,
    contentHash: c.contentHash,
    contentExcerpt: CONFIG.storeContentExcerpt ? (c.content || '').slice(0, CONFIG.excerptChars) : '',
    policyId: '',
    severity: '',
    confidence: null,
    violation: null,
    action: 'rejected_invalid',
    actionDuration: '',
    priority: 'P4',
    requiresHumanReview: false,
    executionStatus: 'rejected',
    countsAsStrike: false,
    reviewReasons: c.validationErrors.join(','),
    evidence: '[]',
    rationale: 'Signal failed input validation: ' + c.validationErrors.join(', '),
    contextFlags: '',
    secondOpinion: '',
    manipulationSignals: '',
    statementOfReasons: '',
    modelId: '',
    policyVersion: CONFIG.policyVersion,
    promptVersion: CONFIG.promptVersion,
    expectedAction,
    evalPass,
    evalGroup: c.source === 'eval' && c.expected ? (c.expected.group || '') : '',
    latencyMs: now - c.receivedAtMs,
    reviewStatus: 'not_required',
  },
};
