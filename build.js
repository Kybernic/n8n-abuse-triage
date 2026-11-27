// Assembles the n8n workflow JSON files from src/. Usage: node build.js [--local]
// --local keeps credential references for the author's own n8n instance;
// the default (public) build strips them so the template is safe to share.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const LOCAL = process.argv.includes('--local');
const src = (f) => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
const id = (name) => { const h = crypto.createHash('sha1').update('abuse-v2:' + name).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; };

// --local reads your own n8n credential IDs from the environment, so none are committed.
const DEEPSEEK = LOCAL && process.env.N8N_DEEPSEEK_CRED_ID ? { deepSeekApi: { id: process.env.N8N_DEEPSEEK_CRED_ID, name: 'DeepSeek account' } } : undefined;
const AUDITSOCIALS = LOCAL && process.env.N8N_AUDITSOCIALS_CRED_ID ? { auditSocialsApi: { id: process.env.N8N_AUDITSOCIALS_CRED_ID, name: 'AuditSocials account' } } : undefined;
const TABLE = { __rl: true, mode: 'name', value: 'AbuseDecisionLog' };

const nodes = [];
const add = (n) => { const node = { id: id(n.name), ...n }; if (!node.credentials) delete node.credentials; nodes.push(node); return node; };
const code = (name, file, pos, mode) => add({ name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, parameters: { ...(mode ? { mode } : {}), jsCode: src(file) } });
const ifBool = (name, expr, pos) => add({ name, type: 'n8n-nodes-base.if', typeVersion: 2.2, position: pos, parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }, conditions: [{ id: id(name + 'c'), leftValue: expr, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} } });
const deepseek = (name, pos) => add({ name, type: '@n8n/n8n-nodes-langchain.lmChatDeepSeek', typeVersion: 1, position: pos, parameters: { model: 'deepseek-flash', options: { temperature: 0, responseFormat: 'json_object', maxRetries: 2, timeout: 60000 } }, credentials: DEEPSEEK });
const chain = (name, promptExpr, systemFile, pos) => add({ name, type: '@n8n/n8n-nodes-langchain.chainLlm', typeVersion: 1.7, position: pos, onError: 'continueRegularOutput', parameters: { promptType: 'define', text: promptExpr, messages: { messageValues: [{ type: 'SystemMessagePromptTemplate', message: src(systemFile) }] } } });
const sticky = (name, content, pos, w, h, color) => add({ name, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: pos, parameters: { content, width: w, height: h, ...(color ? { color } : {}) } });
const strEq = (left, right) => ({ leftValue: left, rightValue: right, operator: { type: 'string', operation: 'equals' } });

// ── Sticky notes (n8n template guidelines: one yellow overview, white section notes < 50 words) ──
sticky('Overview', `### How it works
For Trust & Safety teams that want LLM help with abuse reports without handing enforcement to the model. A webhook (or the built-in eval suite) receives a report. The workflow validates it, computes rule-based signals (links, obfuscation, prompt-injection markers), looks up the user's enforcement history and asks an LLM to label the content against an explicit policy. Code then parses the label, checks that every evidence quote really appears in the content, and requests an independent second review for borderline cases. A deterministic decision engine applies strike ladders, warn-before-suspend, appeal holds and an allowlist of auto-executable actions. Every decision is written to a Data Table with evidence, reasons and a draft statement of reasons. Shadow mode is the default: decisions are logged, not executed.

### Setup
1. Create a Data Table named \`AbuseDecisionLog\` with the 37 columns listed in the repo's \`data-table-columns.json\`.
2. Add a DeepSeek (or other OpenAI-compatible) credential to both model nodes.
3. Add a Header Auth credential to **Abuse Signal Webhook**.
4. Execute from **Run Evaluation Suite** (61 labelled cases), then run the companion **Eval Scorecard** workflow.

Tested on n8n 2.49.7. The optional ad-policy node needs the community package \`n8n-nodes-auditsocials\` 0.1.3 (self-hosted).

### Customization
Edit only **Workflow Configuration**: confidence thresholds, strike window, auto-executable actions, enforcement mode and appeal URL. Enable the Slack, email and platform-API nodes when you are ready.

Based on "Detect and enforce abuse cases" by Cheng Siong Chin. Redesign by Gaurav Shukla.`, [-560, -640], 700, 680);

sticky('Section: Intake', `## Intake and validation
Accepts single events, batches and snake_case fields. Rule-based signals run before any model sees the text. Invalid events are logged, never dropped.`, [-620, 30], 1180, 690, 7);

sticky('Warning: Webhook auth', `## Add Header Auth first
Create a Header Auth credential on this webhook before activating. Never expose it unauthenticated.`, [-590, 100], 270, 250, 3);

sticky('Section: Classify', `## History and classification
Strikes come from the decision log and the platform's own history. The classifier sees only the content, never the user's record.`, [600, 60], 1180, 600, 7);

sticky('Section: Decide', `## Second opinion and decision
Borderline violations get an independent review; disagreement goes to a human. The decision engine is plain JavaScript: same input, same decision.`, [1820, -180], 900, 840, 7);

sticky('Section: Act', `## Audit, notify, act
Every decision is logged with evidence, reasons and versions. Notifications and the platform call stay disabled until you enable them.`, [2760, -180], 760, 1000, 7);

// ── Intake ───────────────────────────────────────────────────────────────────
add({ name: 'Abuse Signal Webhook', type: 'n8n-nodes-base.webhook', typeVersion: 2.1, position: [-480, 260], webhookId: id('webhook-uuid'), parameters: { httpMethod: 'POST', path: 'abuse-signal-v2', authentication: 'headerAuth', responseCode: 202, options: { responseData: '{"status":"accepted"}' } } });
add({ name: 'Run Evaluation Suite', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [-480, 480], parameters: {} });
add({ name: 'Seed Eval Fixture', type: 'n8n-nodes-base.dataTable', typeVersion: 1.1, position: [-300, 600], parameters: {
  resource: 'row', operation: 'upsert', dataTableId: TABLE, matchType: 'allConditions',
  filters: { conditions: [{ keyName: 'decisionId', condition: 'eq', keyValue: 'fixture_ledger_L01' }] },
  columns: { mappingMode: 'defineBelow', value: { decisionId: 'fixture_ledger_L01', userId: 'eval_user_L01', source: 'fixture', caseId: 'fixture', policyId: 'HARASSMENT', action: 'remove_and_warn', executionStatus: 'auto_executed', countsAsStrike: true, reviewStatus: 'not_required', receivedAt: '={{ $now.toISO() }}', decidedAt: '={{ $now.toISO() }}' }, matchingColumns: [], schema: [], attemptToConvertTypes: false, convertFieldsToString: false },
  options: {},
} });
code('Load Labelled Test Cases', 'testcases.js', [-80, 600]);
code('Workflow Configuration', 'config.js', [120, 420]);
code('Normalize & Validate Signal', 'normalize.js', [300, 420]);
ifBool('Is Valid Signal?', '={{ $json.valid }}', [480, 420]);
code('Build Rejection Record', 'reject.js', [480, 620], 'runOnceForEachItem');

// ── History + classification ─────────────────────────────────────────────────
add({ name: 'Lookup Enforcement History', type: 'n8n-nodes-base.dataTable', typeVersion: 1.1, position: [660, 260], alwaysOutputData: true, parameters: { resource: 'row', operation: 'get', dataTableId: TABLE, matchType: 'allConditions', filters: { conditions: [{ keyName: 'userId', condition: 'eq', keyValue: '={{ $json.userId }}' }] }, returnAll: true } });
code('Assemble Case', 'assemble.js', [880, 260]);
chain('Policy Classifier', '={{ $json.llmPrompt }}', 'classifier_system.txt', [1100, 260]);
deepseek('DeepSeek Classifier Model', [1100, 480]);
code('Validate & Ground Classification', 'validate.js', [1400, 260], 'runOnceForEachItem');
ifBool('Needs Second Opinion?', '={{ $json.needsSecondOpinion }}', [1620, 260]);

// ── Second opinion + decision ────────────────────────────────────────────────
chain('Independent Second Review', '={{ $json.reviewPrompt }}', 'review_system.txt', [1880, 80]);
deepseek('DeepSeek Review Model', [1880, 300]);
code('Reconcile Second Opinion', 'reconcile.js', [2120, 80], 'runOnceForEachItem');
code('Enforcement Decision Engine', 'decide.js', [2440, 360], 'runOnceForEachItem');

// ── Audit + notify + act ─────────────────────────────────────────────────────
add({ name: 'Log Decision', type: 'n8n-nodes-base.dataTable', typeVersion: 1.1, position: [2820, 360], parameters: { resource: 'row', operation: 'insert', dataTableId: TABLE, columns: { mappingMode: 'autoMapInputData', value: {}, matchingColumns: [], schema: [], attemptToConvertTypes: false, convertFieldsToString: false }, options: {} } });
add({ name: 'Route Follow-ups', type: 'n8n-nodes-base.switch', typeVersion: 3.2, position: [3040, 360], parameters: {
  rules: { values: [
    { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, conditions: [{ id: id('r0'), ...strEq('={{ $json.priority }}', 'P0') }], combinator: 'and' }, renameOutput: true, outputKey: 'Urgent (P0)' },
    { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, conditions: [{ id: id('r1'), leftValue: '={{ $json.requiresHumanReview }}', rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, renameOutput: true, outputKey: 'Human review queue' },
    { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, conditions: [{ id: id('r2'), ...strEq('={{ $json.executionStatus }}', 'auto_executed') }], combinator: 'and' }, renameOutput: true, outputKey: 'Execute action' },
    { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, conditions: [{ id: id('r3'), ...strEq('={{ $json.contentType }}', 'ad') }], combinator: 'and' }, renameOutput: true, outputKey: 'Ad content' },
  ] },
  options: { allMatchingOutputs: true },
} });
add({ name: 'Email Urgent Escalation', type: 'n8n-nodes-base.emailSend', typeVersion: 2.1, position: [3300, 140], disabled: true, webhookId: id('email-uuid'), parameters: {
  fromEmail: 'trust-safety-alerts@example.com',
  toEmail: "={{ $('Workflow Configuration').first().json._config.escalationEmail }}",
  subject: '=[P0] {{ $json.action }} · {{ $json.policyId }} · user {{ $json.userId }}',
  html: '=<h2>Urgent Trust &amp; Safety escalation</h2><table><tr><td><b>Decision</b></td><td>{{ $json.action }}</td></tr><tr><td><b>Policy</b></td><td>{{ $json.policyId }} ({{ $json.severity }}, confidence {{ $json.confidence }})</td></tr><tr><td><b>User</b></td><td>{{ $json.userId }}</td></tr><tr><td><b>Event</b></td><td>{{ $json.eventId }}</td></tr><tr><td><b>Evidence</b></td><td>{{ $json.evidence }}</td></tr><tr><td><b>Why a human is needed</b></td><td>{{ $json.reviewReasons }}</td></tr><tr><td><b>Model rationale</b></td><td>{{ $json.rationale }}</td></tr></table><p>Decision ID: {{ $json.decisionId }}</p>',
  options: {},
} });
add({ name: 'Notify Review Queue', type: 'n8n-nodes-base.slack', typeVersion: 2.4, position: [3300, 340], disabled: true, webhookId: id('slack-uuid'), parameters: {
  authentication: 'oAuth2', select: 'channel',
  channelId: { __rl: true, mode: 'id', value: "={{ $('Workflow Configuration').first().json._config.slackChannel }}" },
  text: '={{ $json.priority }} · *{{ $json.action }}* · {{ $json.policyId }} (conf {{ $json.confidence }})\nUser `{{ $json.userId }}` · event `{{ $json.eventId }}`\nWhy review: {{ $json.reviewReasons }}\nEvidence: {{ $json.evidence }}\nRationale: {{ $json.rationale }}\nDecision `{{ $json.decisionId }}`',
  otherOptions: {},
} });
add({ name: 'Apply Action via Platform API', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [3300, 540], disabled: true, parameters: {
  method: 'POST', url: 'https://api.your-platform.example/v1/enforcement-actions',
  sendBody: true, specifyBody: 'json',
  jsonBody: '={{ JSON.stringify({ decisionId: $json.decisionId, userId: $json.userId, eventId: $json.eventId, action: $json.action, duration: $json.actionDuration, statementOfReasons: $json.statementOfReasons ? JSON.parse($json.statementOfReasons) : null }) }}',
  options: {},
} });
add({ name: 'Ad-Policy Cross-Check (AuditSocials)', type: 'n8n-nodes-auditsocials.auditSocials', typeVersion: 1, position: [3300, 740], disabled: true, parameters: { operation: 'check', content: '={{ $json.contentExcerpt }}', platforms: ['meta'], contentType: 'ad', sector: '' }, credentials: AUDITSOCIALS });

// ── Connections ──────────────────────────────────────────────────────────────
const C = {};
const link = (from, to, out = 0, type = 'main', inIdx = 0) => {
  C[from] = C[from] || {}; C[from][type] = C[from][type] || [];
  while (C[from][type].length <= out) C[from][type].push([]);
  C[from][type][out].push({ node: to, type, index: inIdx });
};
link('Abuse Signal Webhook', 'Workflow Configuration');
link('Run Evaluation Suite', 'Seed Eval Fixture');
link('Seed Eval Fixture', 'Load Labelled Test Cases');
link('Load Labelled Test Cases', 'Workflow Configuration');
link('Workflow Configuration', 'Normalize & Validate Signal');
link('Normalize & Validate Signal', 'Is Valid Signal?');
link('Is Valid Signal?', 'Lookup Enforcement History', 0);
link('Is Valid Signal?', 'Build Rejection Record', 1);
link('Lookup Enforcement History', 'Assemble Case');
link('Assemble Case', 'Policy Classifier');
link('DeepSeek Classifier Model', 'Policy Classifier', 0, 'ai_languageModel');
link('Policy Classifier', 'Validate & Ground Classification');
link('Validate & Ground Classification', 'Needs Second Opinion?');
link('Needs Second Opinion?', 'Independent Second Review', 0);
link('Needs Second Opinion?', 'Enforcement Decision Engine', 1);
link('DeepSeek Review Model', 'Independent Second Review', 0, 'ai_languageModel');
link('Independent Second Review', 'Reconcile Second Opinion');
link('Reconcile Second Opinion', 'Enforcement Decision Engine');
link('Enforcement Decision Engine', 'Log Decision');
link('Build Rejection Record', 'Log Decision');
link('Log Decision', 'Route Follow-ups');
link('Route Follow-ups', 'Email Urgent Escalation', 0);
link('Route Follow-ups', 'Notify Review Queue', 1);
link('Route Follow-ups', 'Apply Action via Platform API', 2);
link('Route Follow-ups', 'Ad-Policy Cross-Check (AuditSocials)', 3);

const main = {
  name: 'Abuse Triage & Enforcement Decisioning (LLM-assisted, human-governed)',
  nodes, connections: C, pinData: {}, active: false,
  settings: { executionOrder: 'v1', saveDataSuccessExecution: 'all', saveManualExecutions: true },
  meta: { templateCredsSetupCompleted: false },
  tags: [],
};

// ── Scorecard workflow ───────────────────────────────────────────────────────
const sc = { nodes: [], connections: {} };
sc.nodes.push({ id: id('sc-trigger'), name: 'Score Latest Eval Run', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0], parameters: {} });
sc.nodes.push({ id: id('sc-get'), name: 'Get Eval Decisions', type: 'n8n-nodes-base.dataTable', typeVersion: 1.1, position: [220, 0], alwaysOutputData: true, parameters: { resource: 'row', operation: 'get', dataTableId: TABLE, matchType: 'allConditions', filters: { conditions: [{ keyName: 'source', condition: 'eq', keyValue: 'eval' }] }, returnAll: true } });
sc.nodes.push({ id: id('sc-code'), name: 'Compute Scorecard', type: 'n8n-nodes-base.code', typeVersion: 2, position: [440, 0], parameters: { jsCode: src('scorecard.js') } });
sc.connections = {
  'Score Latest Eval Run': { main: [[{ node: 'Get Eval Decisions', type: 'main', index: 0 }]] },
  'Get Eval Decisions': { main: [[{ node: 'Compute Scorecard', type: 'main', index: 0 }]] },
};
const scorecard = { name: 'Abuse Triage – Eval Scorecard', nodes: sc.nodes, connections: sc.connections, pinData: {}, active: false, settings: { executionOrder: 'v1' }, tags: [] };

fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
const suffix = LOCAL ? '.local' : '';
fs.writeFileSync(path.join(__dirname, 'dist', `abuse-triage-enforcement-v2${suffix}.json`), JSON.stringify(main, null, 2));
fs.writeFileSync(path.join(__dirname, 'dist', `abuse-triage-eval-scorecard${suffix}.json`), JSON.stringify(scorecard, null, 2));

// Column spec for the data table (used by setup and the README)
const COLUMNS = [
  ['decisionId', 'string'], ['eventId', 'string'], ['userId', 'string'], ['source', 'string'], ['runId', 'string'], ['caseId', 'string'],
  ['receivedAt', 'date'], ['decidedAt', 'date'], ['contentType', 'string'], ['surface', 'string'], ['contentHash', 'string'], ['contentExcerpt', 'string'],
  ['policyId', 'string'], ['severity', 'string'], ['confidence', 'number'], ['violation', 'boolean'], ['action', 'string'], ['actionDuration', 'string'],
  ['priority', 'string'], ['requiresHumanReview', 'boolean'], ['executionStatus', 'string'], ['countsAsStrike', 'boolean'], ['reviewReasons', 'string'],
  ['evidence', 'string'], ['rationale', 'string'], ['contextFlags', 'string'], ['secondOpinion', 'string'], ['manipulationSignals', 'string'],
  ['statementOfReasons', 'string'], ['modelId', 'string'], ['policyVersion', 'string'], ['promptVersion', 'string'], ['expectedAction', 'string'],
  ['evalPass', 'boolean'], ['evalGroup', 'string'], ['latencyMs', 'number'], ['reviewStatus', 'string'],
];
fs.writeFileSync(path.join(__dirname, 'dist', 'data-table-columns.json'), JSON.stringify(COLUMNS.map(([name, type]) => ({ name, type })), null, 2));
console.log(`built ${nodes.length} nodes (${LOCAL ? 'local' : 'public'}), columns=${COLUMNS.length}`);
