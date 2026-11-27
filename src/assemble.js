// ASSEMBLE CASE  (mode: run once for all items)
// Joins each valid signal with its enforcement history from the decision log, and
// builds the classifier prompt. Account history is deliberately NOT shown to the
// classifier: the model labels the content on its merits; history only affects the
// penalty, which is decided in code.

const CONFIG = $('Workflow Configuration').first().json._config;
const cases = $('Is Valid Signal?').all(0).map((i) => i.json);
const windowStart = Date.now() - CONFIG.strikeWindowDays * 86400000;

// Ledger rows from the decision log (deduplicated; the lookup runs once per case)
const seen = new Set();
const ledger = [];
for (const it of $input.all()) {
  const r = it.json || {};
  if (!r.userId || r.id === undefined || seen.has(r.id)) continue;
  seen.add(r.id);
  ledger.push(r);
}

const escapeForTag = (s) => s.replace(/<\s*\/?\s*user_content\s*>/gi, (m) => m.replace(/</g, '&lt;').replace(/>/g, '&gt;'));

return cases.map((c) => {
  // Only strikes this workflow actually executed (never eval rows), inside the window, not overturned.
  const userStrikes = ledger.filter((r) =>
    r.userId === c.userId &&
    r.countsAsStrike === true &&
    r.source !== 'eval' &&
    r.reviewStatus !== 'overturned' &&
    new Date(r.receivedAt || r.createdAt).getTime() >= windowStart);

  const ledgerStrikes = {};
  for (const r of userStrikes) ledgerStrikes[r.policyId] = (ledgerStrikes[r.policyId] || 0) + 1;

  const platformStrikes = c.accountHistory.priorStrikes || {};
  const strikesByPolicy = { ...platformStrikes };
  for (const [k, v] of Object.entries(ledgerStrikes)) strikesByPolicy[k] = (Number(strikesByPolicy[k]) || 0) + v;

  const contextLines = [
    `surface: ${c.surface}`,
    `content_type: ${c.contentType}`,
    `locale: ${c.locale}`,
    c.signals.obfuscatedWords > 0 ? `note: ${c.signals.obfuscatedWords} word(s) use character substitution (e.g. 0 for o); decode them before judging` : null,
    c.truncated ? 'note: content was truncated to the first ' + CONFIG.maxContentChars + ' characters' : null,
  ].filter(Boolean);

  const llmPrompt =
`Classify the user content below against the ${CONFIG.platformName} policy in your instructions. Return a json object only.

<context>
${contextLines.join('\n')}
</context>

<user_content>
${escapeForTag(c.content)}
</user_content>`;

  return {
    json: {
      ...c,
      history: {
        strikesByPolicy,
        totalPriorStrikes: Object.values(strikesByPolicy).reduce((a, b) => a + (Number(b) || 0), 0),
        priorWarnings: c.accountHistory.priorWarnings,
        activeAppeal: c.accountHistory.activeAppeal,
        ledgerStrikeCount: userStrikes.length,
      },
      llmPrompt,
    },
  };
});
