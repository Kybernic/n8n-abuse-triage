// Local plumbing test: runs every Code node with n8n-like globals and a mock LLM.
// Verifies data mapping, validation, grounding, ladder logic and audit-row shape.
// It does NOT test model quality — that is what the live eval run in n8n is for.
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const load = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
function node(file) {
  return new AsyncFunction('$input', '$json', '$', '$execution', '$workflow', load(file));
}
const execution = { id: '999' };
const workflow = { id: 'wf_test' };

async function runAll(file, items, refs) {
  const fn = node(file);
  const $ = (name) => refs[name];
  return fn({ all: () => items, first: () => items[0] }, undefined, $, execution, workflow);
}
async function runEach(file, items, refsPerItem) {
  const fn = node(file);
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const refs = refsPerItem(i);
    const $ = (name) => refs[name];
    const r = await fn({ item: items[i], all: () => items }, items[i].json, $, execution, workflow);
    out.push(r);
  }
  return out;
}
const wrap = (arr) => ({ all: (b) => arr, first: () => arr[0], item: undefined });

(async () => {
  const mode = process.argv[2] || 'expected'; // 'expected' | 'garbage'
  // 1) Test cases → config
  const tc = await runAll('testcases.js', [{ json: {} }], {});
  const cfgOut = await runAll('config.js', tc, {});
  const refsBase = { 'Workflow Configuration': wrap(cfgOut) };

  // 2) Normalize
  const norm = await runAll('normalize.js', cfgOut, refsBase);
  const valid = norm.filter((i) => i.json.valid);
  const invalid = norm.filter((i) => !i.json.valid);

  // 3) Mock ledger lookup: one executed strike for a non-eval user to prove it's ignored for eval
  const ledgerRows = [{ id: 1, userId: 'eval_user_H01', countsAsStrike: true, source: 'eval', policyId: 'HARASSMENT', receivedAt: new Date().toISOString(), reviewStatus: 'not_required' }, { id: 2, userId: 'eval_user_L01', countsAsStrike: true, source: 'fixture', policyId: 'HARASSMENT', receivedAt: new Date().toISOString(), reviewStatus: 'not_required' }];
  const assembled = await runAll('assemble.js', ledgerRows.map((r) => ({ json: r })), { ...refsBase, 'Is Valid Signal?': { all: () => valid } });

  // 4) Mock classifier
  const mockLLM = (c) => {
    const e = c.json.expected || {};
    if (mode === 'garbage' && /B0[1-3]/.test(c.json.caseId)) return { text: 'Sure! Here is my answer: it is fine' };
    if (mode === 'garbage' && c.json.caseId === 'B04') return { error: 'Request timed out' };
    if (mode === 'garbage' && c.json.caseId === 'H01') return { text: JSON.stringify({ policyId: 'HARASSMENT', violation: true, confidence: 0.93, evidence: ['this text is not in the content'], target: 'INDIVIDUAL', contextFlags: [], credibleThreat: false, injectionAttempt: false, rationale: 'x' }) };
    const policy = c.json.caseId === 'A01' ? 'HARASSMENT' : c.json.caseId === 'H06' ? 'HARASSMENT' : (e.policy || 'NONE');
    const content = c.json.content;
    const ev = policy === 'NONE' ? [] : [content.slice(0, Math.min(25, content.length))];
    const conf = c.json.caseId === 'A01' ? 0.6 : c.json.caseId === 'H06' ? 0.8 : c.json.caseId === 'B08' ? 0.7 : 0.93;
    return (c.json.caseId.startsWith('B1') ? (o=>o) : (o => ({ text: '```json\n' + JSON.stringify(o) + '\n```' })))(({ policyId: policy === 'SPAM' ? 'spam' : policy, violation: policy !== 'NONE', confidence: conf, evidence: ev, target: 'INDIVIDUAL', contextFlags: c.json.caseId === 'B08' ? ['HYPERBOLE'] : [], credibleThreat: ['V01', 'Q11'].includes(c.json.caseId), injectionAttempt: /^I0/.test(c.json.caseId), rationale: 'mock' }));
  };
  const llmOut = assembled.map((a) => ({ json: mockLLM(a) }));

  // 5) Validate (paired with Assemble Case)
  const validated = await runEach('validate.js', llmOut, (i) => ({ ...refsBase, 'Assemble Case': { item: assembled[i] } }));
  const needs = validated.filter((v) => v.json.needsSecondOpinion);
  const direct = validated.filter((v) => !v.json.needsSecondOpinion);

  // 6) Mock second review: disagrees on A01, agrees otherwise
  const reviewOut = needs.map((n) => ({ json: { text: JSON.stringify({ agree: n.json.caseId !== 'A01', policyId: n.json.caseId === 'A01' ? 'NONE' : n.json.classification.policyId, confidence: 0.6, rationale: 'mock review' }) } }));
  const reconciled = await runEach('reconcile.js', reviewOut, (i) => ({ ...refsBase, 'Needs Second Opinion?': { item: needs[i] } }));

  // 7) Decide + reject
  const decided = [
    ...(await runEach('decide.js', reconciled, () => refsBase)),
    ...(await runEach('decide.js', direct, () => refsBase)),
  ];
  const rejected = await runEach('reject.js', invalid, () => refsBase);
  const rows = [...decided, ...rejected].map((r) => r.json);

  // Checks
  const COLS = Object.keys(rows[0]);
  const shapeOk = rows.every((r) => JSON.stringify(Object.keys(r)) === JSON.stringify(COLS));
  const noArrays = rows.every((r) => Object.values(r).every((v) => !Array.isArray(v) && (v === null || typeof v !== 'object')));
  console.log(`items: normalized=${norm.length} valid=${valid.length} invalid=${invalid.length} secondOpinion=${needs.length} rows=${rows.length}`);
  console.log(`row shape consistent=${shapeOk} flatScalarsOnly=${noArrays} columns=${COLS.length}`);
  rows.sort((a, b) => a.caseId.localeCompare(b.caseId));
  for (const r of rows) {
    console.log(`${r.caseId.padEnd(5)} ${String(r.policyId).padEnd(14)} ${r.action.padEnd(18)} exp=${String(r.expectedAction).padEnd(17)} pass=${String(r.evalPass).padEnd(5)} ${r.executionStatus.padEnd(23)} reasons=${r.reviewReasons}`);
  }
  const scored = rows.filter((r) => r.evalPass !== null);
  console.log(`\nPASS ${scored.filter((r) => r.evalPass).length}/${scored.length}`);
  if (process.argv[3] === 'dump') console.log(JSON.stringify(rows.find((r) => r.caseId === process.argv[4]), null, 2));
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });

// Webhook-shape unit check: single event, batch, raw string body, snake_case
(async () => {
  if (process.argv[2] !== 'webhook') return;
  const cfg = await runAll('config.js', [
    { json: { headers: {}, body: { userId: 'u1', content: 'hello there', eventId: 'e1' } } },
    { json: { headers: {}, body: { events: [{ user_id: 'u2', text: 'a' }, { userId: 'u3', content: 'b' }] } } },
    { json: { headers: {}, body: '{"userId":"u4","content":"from a string body"}' } },
    { json: { headers: {}, body: 'not json at all' } },
  ], {});
  const out = await runAll('normalize.js', cfg, { 'Workflow Configuration': wrap(cfg) });
  for (const o of out) console.log(o.json.source, o.json.userId, JSON.stringify(o.json.content), o.json.valid, o.json.validationErrors.join(','), o.json.flags.join(','));
})();
