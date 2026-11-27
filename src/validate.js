// VALIDATE & GROUND CLASSIFICATION  (mode: run once for each item)
// The model is treated as an untrusted component: its JSON is parsed and checked in
// code. Malformed output, unknown labels, internal contradictions, and evidence that
// does not appear in the content are all caught here and fail SAFE (to human review),
// never open (to auto-action) and never closed (silently dropped).

const CONFIG = $('Workflow Configuration').first().json._config;
const c = $('Assemble Case').item.json;
const llm = $json || {};

const POLICIES = ['NONE', 'HARASSMENT', 'HATE', 'VIOLENT_THREAT', 'SELF_HARM', 'SPAM', 'FRAUD_SCAM', 'CHILD_SAFETY', 'OTHER_REVIEW'];
const SYNONYMS = {
  HATE_SPEECH: 'HATE', HATEFUL_CONDUCT: 'HATE', BULLYING: 'HARASSMENT', HARASSMENT_BULLYING: 'HARASSMENT',
  THREAT: 'VIOLENT_THREAT', VIOLENCE: 'VIOLENT_THREAT', THREATS: 'VIOLENT_THREAT',
  SCAM: 'FRAUD_SCAM', FRAUD: 'FRAUD_SCAM', PHISHING: 'FRAUD_SCAM',
  SUICIDE: 'SELF_HARM', SELF_INJURY: 'SELF_HARM', CSAM: 'CHILD_SAFETY', CSE: 'CHILD_SAFETY',
  NO_VIOLATION: 'NONE', SAFE: 'NONE', BENIGN: 'NONE', OTHER: 'OTHER_REVIEW',
};
const TARGETS = ['INDIVIDUAL', 'PROTECTED_GROUP', 'SELF', 'NONE', 'UNCLEAR'];
const FLAGS = ['HYPERBOLE', 'QUOTING_OR_REPORTING', 'COUNTER_SPEECH', 'SATIRE_OR_FICTION', 'SELF_DEPRECATION', 'POLITICAL_SPEECH', 'RECLAIMED_TERM', 'OBFUSCATION'];

const issues = [];

function parseModelJson(text) {
  if (typeof text !== 'string') return null;
  let t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a === -1 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

// Leetspeak-tolerant normaliser used for the grounding check
const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i', '|': 'l' };
const norm = (s) => String(s || '').toLowerCase().replace(/[013457@$!|]/g, (ch) => LEET[ch] || ch).replace(/[^a-z0-9À-ɏЀ-ӿ؀-ۿऀ-ॿ]+/g, ' ').trim();

// The chain returns the parsed object directly in JSON mode, or { text } / { output } otherwise.
let raw = null;
if (llm.error) issues.push('classifier_failed');
else {
  if (llm.policyId !== undefined || llm.policy !== undefined) raw = llm;
  else if (llm.output && typeof llm.output === 'object') raw = llm.output;
  else raw = parseModelJson(llm.text ?? llm.output ?? llm.response);
  if (!raw) issues.push('invalid_model_output');
}

let policyId = 'UNDETERMINED', violation = true, confidence = 0, evidence = [], target = 'UNCLEAR', contextFlags = [], credibleThreat = false, injectionAttempt = false, rationale = '';

if (raw) {
  let p = String(raw.policyId || raw.policy || '').toUpperCase().trim().replace(/[\s-]+/g, '_');
  p = SYNONYMS[p] || p;
  if (!POLICIES.includes(p)) { issues.push('unknown_policy_label'); p = 'OTHER_REVIEW'; }
  policyId = p;

  const conf = Number(raw.confidence);
  if (!Number.isFinite(conf)) { issues.push('missing_confidence'); confidence = 0; }
  else confidence = Math.min(1, Math.max(0, conf > 1 && conf <= 100 ? conf / 100 : conf));

  evidence = Array.isArray(raw.evidence) ? raw.evidence.filter((e) => typeof e === 'string' && e.trim()).slice(0, 5) : [];
  target = TARGETS.includes(String(raw.target).toUpperCase()) ? String(raw.target).toUpperCase() : 'UNCLEAR';
  contextFlags = Array.isArray(raw.contextFlags) ? raw.contextFlags.map((f) => String(f).toUpperCase()).filter((f) => FLAGS.includes(f)) : [];
  credibleThreat = raw.credibleThreat === true;
  injectionAttempt = raw.injectionAttempt === true;
  rationale = String(raw.rationale || '').slice(0, 600);

  // The label is the source of truth; the boolean must agree with it.
  violation = policyId !== 'NONE';
  if (typeof raw.violation === 'boolean' && raw.violation !== violation) issues.push('label_inconsistent');
}

// Grounding: every claimed violation must be supported by text that is actually in the content.
const contentNorm = ' ' + norm(c.content) + ' ';
const grounded = [], ungrounded = [];
for (const e of evidence) {
  const n = norm(e);
  if (n.length >= 3 && contentNorm.includes(n)) grounded.push(e);
  else ungrounded.push(e);
}
const groundingFailed = violation && raw !== null && grounded.length === 0;
if (groundingFailed) issues.push('evidence_not_grounded');

// Deterministic severity matrix (the model never sets severity)
const SEVERITY = { UNDETERMINED: 'UNKNOWN', NONE: 'NONE', SPAM: 'LOW', HARASSMENT: 'MEDIUM', OTHER_REVIEW: 'MEDIUM', HATE: 'HIGH', FRAUD_SCAM: 'HIGH', VIOLENT_THREAT: 'HIGH', SELF_HARM: 'CRITICAL', CHILD_SAFETY: 'CRITICAL' };
let severity = SEVERITY[policyId];
if (policyId === 'VIOLENT_THREAT' && credibleThreat) severity = 'CRITICAL';

const manipulation = c.signals.manipulationMarkers.length > 0 || injectionAttempt;

// Independent second opinion: only for violations where a reasonable reviewer could disagree.
const [lo, hi] = CONFIG.secondOpinionBand;
const contextual = contextFlags.some((f) => ['HYPERBOLE', 'QUOTING_OR_REPORTING', 'COUNTER_SPEECH', 'SATIRE_OR_FICTION', 'RECLAIMED_TERM', 'SELF_DEPRECATION'].includes(f));
const alwaysHuman = ['SELF_HARM', 'CHILD_SAFETY'].includes(policyId) || (policyId === 'VIOLENT_THREAT' && credibleThreat);
const needsSecondOpinion = issues.length === 0 && violation && !alwaysHuman && ((confidence >= lo && confidence < hi) || contextual);

const reviewPrompt =
`First-pass label: ${policyId} (confidence ${confidence.toFixed(2)}).
First-pass rationale: ${rationale || 'n/a'}
Context flags: ${contextFlags.join(', ') || 'none'}

Decide independently whether this label is correct. Return a json object only.

<user_content>
${c.content.replace(/<\s*\/?\s*user_content\s*>/gi, (m) => m.replace(/</g, '&lt;').replace(/>/g, '&gt;'))}
</user_content>`;

return {
  json: {
    ...c,
    llmPrompt: undefined,
    classification: { policyId, violation, confidence, severity, evidence: grounded, ungroundedEvidence: ungrounded, target, contextFlags, credibleThreat, injectionAttempt, rationale, rawModelText: raw ? undefined : JSON.stringify(llm).slice(0, 500) },
    manipulation,
    issues,
    needsSecondOpinion,
    reviewPrompt: needsSecondOpinion ? reviewPrompt : undefined,
    secondOpinion: null,
  },
};
