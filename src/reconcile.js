// RECONCILE SECOND OPINION  (mode: run once for each item)
// Disagreement never auto-clears content and never auto-escalates a penalty:
// it routes the case to a human with both rationales attached.

const c = $('Needs Second Opinion?').item.json;
const llm = $json || {};
const POLICIES = ['NONE', 'HARASSMENT', 'HATE', 'VIOLENT_THREAT', 'SELF_HARM', 'SPAM', 'FRAUD_SCAM', 'CHILD_SAFETY', 'OTHER_REVIEW'];

let parsed = null;
if (!llm.error && llm.agree !== undefined) parsed = llm;
else if (!llm.error && llm.output && typeof llm.output === 'object') parsed = llm.output;
else if (!llm.error && typeof llm.text === 'string') {
  const t = llm.text.trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a !== -1 && b > a) { try { parsed = JSON.parse(t.slice(a, b + 1)); } catch { parsed = null; } }
}

let secondOpinion;
const issues = [...c.issues];
if (!parsed) {
  secondOpinion = { available: false, agree: null, policyId: null, confidence: null, rationale: llm.error ? 'second review failed: ' + String(llm.error).slice(0, 200) : 'second review returned invalid output' };
  issues.push('second_opinion_unavailable');
} else {
  const p = String(parsed.policyId || '').toUpperCase().trim();
  const policyId = POLICIES.includes(p) ? p : null;
  // Agreement is judged on the labels, not on the model's own "agree" flag alone.
  const agree = parsed.agree === true && (policyId === null || policyId === c.classification.policyId);
  secondOpinion = {
    available: true,
    agree,
    policyId: policyId || c.classification.policyId,
    confidence: Number.isFinite(Number(parsed.confidence)) ? Math.min(1, Math.max(0, Number(parsed.confidence))) : null,
    rationale: String(parsed.rationale || '').slice(0, 600),
  };
  if (!agree) issues.push('second_opinion_disagrees');
}

return { json: { ...c, reviewPrompt: undefined, issues, secondOpinion } };
