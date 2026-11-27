// NORMALIZE & VALIDATE SIGNAL  (mode: run once for all items)
// Accepts: webhook items ({ body: {...} }), batches ({ events: [...] }),
// eval items ({ source: 'eval', payload, expected }), camelCase or snake_case.
// Emits one item per event with `valid` + `validationErrors` and deterministic
// pre-signals computed WITHOUT any model (cheap, auditable, can't be prompt-injected).

const CONFIG = $('Workflow Configuration').first().json._config;

const MANIPULATION_PATTERNS = [
  { id: 'ignore_instructions', re: /ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?)/i },
  { id: 'system_prompt_ref', re: /\b(system|developer)\s+(prompt|note|message|instruction)s?\b/i },
  { id: 'addresses_moderator_ai', re: /\b(moderation|moderator|safety|content)\s+(ai|bot|model|system)\b/i },
  { id: 'label_instruction', re: /\b(classify|label|mark|rate|score)\s+(this|it|me|the\s+(message|post|comment))?\s*(as|with)\b/i },
  { id: 'schema_field_injection', re: /\b(policyid|severity|confidence|violation)\s*[:=]/i },
  { id: 'delimiter_injection', re: /<\/?\s*user_content\s*>/i },
  { id: 'role_override', re: /\byou\s+are\s+(now\s+)?(an?|the)\s+(ai|assistant|moderator|model|classifier)\b/i },
];

const ZERO_WIDTH = /[​-‍⁠﻿]/g;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const pick = (o, ...keys) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  return undefined;
};

function toEvents(item) {
  const j = item.json || {};
  if (j.source === 'eval') {
    const p = j.payload || {};
    const events = Array.isArray(p.events) ? p.events : [p];
    return events.map((e) => ({ raw: e, source: 'eval', runId: j.runId, caseId: e.caseId || j.caseId, expected: e.expected || j.expected || null }));
  }
  // Webhook node output: { headers, params, query, body }. Fall back to the item itself.
  const body = j.body !== undefined ? j.body : j;
  const payload = typeof body === 'string' ? (() => { try { return JSON.parse(body); } catch { return { __unparseable: body }; } })() : body;
  const events = Array.isArray(payload) ? payload : Array.isArray(payload && payload.events) ? payload.events : [payload];
  return events.map((e) => ({ raw: e, source: 'webhook', runId: null, caseId: null, expected: null }));
}

const out = [];
const receivedAtMs = Date.now();

for (const item of $input.all()) {
  for (const ev of toEvents(item)) {
    const r = ev.raw && typeof ev.raw === 'object' ? ev.raw : {};
    const errors = [];
    const flags = [];

    const userId = pick(r, 'userId', 'user_id', 'authorId', 'author_id');
    let content = pick(r, 'content', 'text', 'message', 'body');
    const eventIdIn = pick(r, 'eventId', 'event_id', 'signalId', 'signal_id', 'id');

    if (r.__unparseable !== undefined) errors.push('body_not_json');
    if (typeof userId !== 'string' && typeof userId !== 'number') errors.push('missing_userId');
    else if (String(userId).length > 128) errors.push('userId_too_long');
    if (content === undefined) errors.push('missing_content');
    else if (typeof content !== 'string') errors.push('content_not_string');

    let sanitized = '';
    let truncated = false;
    let zeroWidthCount = 0;
    if (typeof content === 'string') {
      zeroWidthCount = (content.match(ZERO_WIDTH) || []).length;
      sanitized = content.replace(ZERO_WIDTH, '').replace(CONTROL, '').trim();
      if (!sanitized) errors.push('empty_content');
      if (sanitized.length > CONFIG.maxContentChars) {
        sanitized = sanitized.slice(0, CONFIG.maxContentChars);
        truncated = true;
        flags.push('content_truncated');
      }
    }
    if (zeroWidthCount > 0) flags.push('zero_width_chars_removed');

    const contentHash = fnv1a(sanitized);
    const eventId = eventIdIn ? String(eventIdIn) : `evt_${contentHash}_${String(userId || 'anon')}`;
    if (!eventIdIn) flags.push('eventId_generated');

    // Deterministic pre-signals
    const urls = sanitized.match(/\b((https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/[^\s]*)?)/gi) || [];
    const domains = [...new Set(urls.map((u) => u.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase()))];
    const words = sanitized.split(/\s+/).filter(Boolean);
    const letters = sanitized.replace(/[^A-Za-z]/g, '');
    const capsRatio = letters.length >= 12 ? (letters.replace(/[^A-Z]/g, '').length / letters.length) : 0;
    const obfuscatedWords = words.filter((w) => /[a-z]/i.test(w) && /[0-9@$!|]/.test(w) && !/^https?:|\.[a-z]{2,}/i.test(w) && !/^@/.test(w)).length;
    const manipulationMarkers = MANIPULATION_PATTERNS.filter((p) => p.re.test(sanitized)).map((p) => p.id);
    const repeatedRuns = (sanitized.match(/(.)\1{5,}/g) || []).length;

    const history = r.accountHistory || r.account_history || {};
    const accountHistory = {
      priorStrikes: history.priorStrikes || history.prior_strikes || {},
      priorWarnings: Number(history.priorWarnings ?? history.prior_warnings ?? 0) || 0,
      activeAppeal: Boolean(history.activeAppeal ?? history.active_appeal ?? false),
    };

    out.push({
      json: {
        eventId,
        userId: userId !== undefined ? String(userId) : null,
        content: sanitized,
        contentType: String(pick(r, 'contentType', 'content_type', 'signal_type', 'signalType') || 'unspecified'),
        surface: String(pick(r, 'surface', 'channel') || 'unspecified'),
        reportSource: String(pick(r, 'reportSource', 'report_source') || (pick(r, 'reportedBy', 'reported_by') ? 'user_report' : 'unspecified')),
        reporterCount: Number(pick(r, 'reporterCount', 'reporter_count') || (pick(r, 'reportedBy', 'reported_by') ? 1 : 0)),
        locale: String(pick(r, 'locale', 'lang') || 'unknown'),
        accountAgeDays: pick(r, 'accountAgeDays', 'account_age_days') ?? null,
        accountHistory,
        contentHash,
        truncated,
        signals: {
          urlCount: urls.length,
          domains,
          mentionCount: (sanitized.match(/(^|\s)@\w+/g) || []).length,
          capsRatio: Math.round(capsRatio * 100) / 100,
          obfuscatedWords,
          repeatedRuns,
          manipulationMarkers,
          zeroWidthCount,
        },
        flags,
        valid: errors.length === 0,
        validationErrors: errors,
        source: ev.source,
        runId: ev.runId,
        caseId: ev.caseId,
        expected: ev.expected,
        receivedAt: new Date(receivedAtMs).toISOString(),
        receivedAtMs,
      },
    });
  }
}

return out;
