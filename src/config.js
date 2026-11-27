// ─────────────────────────────────────────────────────────────────────────────
// WORKFLOW CONFIGURATION — the only node most teams need to edit.
// Every downstream node reads these values; nothing else is hard-coded.
// ─────────────────────────────────────────────────────────────────────────────
const CONFIG = {
  platformName: 'ExampleSocial',
  policyVersion: '2026-11-v1',        // bump when policy text changes (logged on every decision)
  promptVersion: 'clf-2026-11-v1',    // bump when classifier prompts change
  modelId: 'deepseek-flash',          // keep in sync with the model nodes

  // 'shadow'  = decide and log only; nothing is executed (default; start here)
  // 'enforce' = auto-execute ONLY actions listed in autoExecutableActions
  enforcementMode: 'shadow',
  autoExecutableActions: ['no_action', 'remove_and_warn', 'rate_limit', 'restrict_features'],

  // Confidence gates (classifier self-reported confidence, 0–1)
  minConfidenceToAct: 0.75,           // below this, a violation goes to human review
  minConfidenceForNoAction: 0.6,      // below this, a "no violation" goes to human review
  secondOpinionBand: [0.5, 0.85],     // violations in this band get an independent second review

  // Enforcement ladder settings
  strikeWindowDays: 180,
  totalStrikesForBanReview: 5,
  warnBeforeSuspendExempt: ['FRAUD_SCAM', 'CHILD_SAFETY', 'VIOLENT_THREAT'],

  // Input limits and data minimisation
  maxContentChars: 4000,
  storeContentExcerpt: true,
  excerptChars: 280,

  // Redress + notifications
  appealUrl: 'https://example.com/appeals',
  slackChannel: 'REPLACE_WITH_SLACK_CHANNEL_ID',
  escalationEmail: 'REPLACE_WITH_ESCALATION_EMAIL',
};

return $input.all().map((item) => ({ json: { ...item.json, _config: CONFIG } }));
