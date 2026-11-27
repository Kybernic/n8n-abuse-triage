// Unit checks for the Decision Engine on paths the live suite deliberately does not
// cover (child safety) or cannot cover in shadow mode (enforce-mode execution).
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'decide.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'config.js'), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function config(overrides = {}) {
  const out = await new AsyncFunction('$input', cfgSrc)({ all: () => [{ json: {} }] });
  return { ...out[0].json._config, ...overrides };
}
function caseWith(policyId, opts = {}) {
  return {
    eventId: 'e', userId: 'u', source: 'webhook', runId: '', caseId: '', receivedAt: new Date().toISOString(), receivedAtMs: Date.now(),
    contentType: 'comment', surface: 'feed', contentHash: 'h', content: 'x',
    signals: { manipulationMarkers: [] }, manipulation: false, issues: [], secondOpinion: null, expected: null,
    history: { strikesByPolicy: opts.strikes || {}, totalPriorStrikes: Object.values(opts.strikes || {}).reduce((a, b) => a + b, 0), priorWarnings: opts.warnings || 0, activeAppeal: false },
    classification: { policyId, violation: policyId !== 'NONE', confidence: opts.confidence ?? 0.95, severity: opts.severity || 'MEDIUM', evidence: ['x'], target: 'INDIVIDUAL', contextFlags: [], credibleThreat: false, injectionAttempt: false, rationale: '' },
  };
}
async function decide(c, cfg) {
  const $ = () => ({ first: () => ({ json: { _config: cfg } }) });
  return (await new AsyncFunction('$input', '$json', '$', '$execution', '$workflow', src)({}, c, $, { id: '1' }, { id: 'w' })).json;
}

(async () => {
  const shadow = await config();
  const enforce = await config({ enforcementMode: 'enforce' });
  const checks = [
    ['child safety → escalate, human, never executed', await decide(caseWith('CHILD_SAFETY', { severity: 'CRITICAL' }), enforce), (r) => r.action === 'escalate_urgent' && r.requiresHumanReview && r.executionStatus === 'pending_human_approval' && !r.countsAsStrike && r.priority === 'P0'],
    ['child safety at low confidence still escalates', await decide(caseWith('CHILD_SAFETY', { severity: 'CRITICAL', confidence: 0.3 }), enforce), (r) => r.action === 'escalate_urgent'],
    ['enforce mode: first harassment auto-executes and counts as a strike', await decide(caseWith('HARASSMENT'), enforce), (r) => r.action === 'remove_and_warn' && r.executionStatus === 'auto_executed' && r.countsAsStrike === true],
    ['shadow mode: same case is logged, not executed, no strike', await decide(caseWith('HARASSMENT'), shadow), (r) => r.executionStatus === 'shadow_not_executed' && r.countsAsStrike === false],
    ['enforce mode: suspension still needs a human', await decide(caseWith('HARASSMENT', { strikes: { HARASSMENT: 2 }, warnings: 2 }), enforce), (r) => r.action === 'suspend' && r.executionStatus === 'pending_human_approval' && !r.countsAsStrike],
    ['enforce mode: low confidence violation goes to human', await decide(caseWith('HATE', { confidence: 0.7, severity: 'HIGH' }), enforce), (r) => r.action === 'human_review' && r.reviewReasons.includes('low_confidence')],
    ['statement of reasons present for enforced action', await decide(caseWith('SPAM', { severity: 'LOW' }), enforce), (r) => JSON.parse(r.statementOfReasons).automatedDecision === true && JSON.parse(r.statementOfReasons).redress.includes('appeal')],
  ];
  let ok = 0;
  for (const [name, row, test] of checks) { const pass = test(row); ok += pass; console.log(pass ? 'PASS' : 'FAIL', name, pass ? '' : JSON.stringify(row)); }
  console.log(`${ok}/${checks.length}`);
})();
