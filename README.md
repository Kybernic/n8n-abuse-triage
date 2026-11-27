# Abuse Triage & Enforcement Decisioning for n8n
### LLM-assisted, human-governed, measured

An n8n workflow that takes abuse reports and turns each one into an auditable enforcement decision. An LLM labels the content against an explicit policy. **Deterministic code** decides the response: no action, remove and warn, restrict, rate-limit, suspend, ban review, urgent escalation or safety outreach. Every decision is written to an audit log with its evidence, its reasons and a draft statement of reasons. It ships with a labelled evaluation suite and a scorecard, so you can measure it instead of trusting it.

![Workflow canvas](docs/workflow-canvas.png)

![Results](docs/results-visual.png)

> **Status:** reference implementation, not a production system. It runs in **shadow mode** by default: decisions are logged, nothing is executed.

---

## Where this came from

This started from the n8n template **"Detect and enforce abuse cases with OpenAI, Slack, Gmail and Sheets"** by **Cheng Siong Chin** ([n8n.io/workflows/13700](https://n8n.io/workflows/13700)). I imported it, ran it, and found that it didn't work end to end:

| Original template behaviour | Why it matters |
|---|---|
| Severity routing read `$json.severityLevel`, but the agent returns `$json.output.severityLevel`. **Every signal fell through to an unconnected branch.** | No case ever reached the governance stage. |
| The webhook waited for a "Respond to Webhook" node that didn't exist. | Callers hung or got an error. |
| The policy checker scored fields (`violationCount`, `previousWarnings`, `activeAppeal`) that nothing upstream produced. | The compliance check was hollow. |
| Investigation and risk agents were told to "cross-reference user history" with no data source. | Penalties could rest on invented history. |
| The decision was an LLM-generated score compared with a threshold. | Calling a non-deterministic score "deterministic" was misleading. |
| No action was ever executed. | "Auto-suspension" was described but never implemented. |

My first fixes (DeepSeek model swap, output-path fix, AuditSocials tool, Data Tables) got it running. But the logging wrote rows with `userId`, `action` and `reason` all **null**, the auto-action check was inverted (high-risk cases were stamped `LOW / no human review`), and low-severity signals were silently dropped. This version is a redesign, not a patch.

## Design principles

1. **The model labels; code decides.** The LLM returns a policy label, evidence quotes and context flags. It never sets severity, penalties or thresholds.
2. **Untrusted in, untrusted out.** Report content is delimited and treated as data, so instructions inside it are ignored and flagged. Model output is parsed, checked against the schema and **grounded**: every evidence quote must actually appear in the content.
3. **Fail safe.** Model errors, malformed output, ungrounded evidence, a disagreeing second opinion, and low confidence all go to a human. Nothing is auto-actioned and nothing is dropped.
4. **Due process in code.**
   - Strike ladders per policy
   - Warn before suspend
   - No new automated penalty while an appeal is open
   - A cross-policy strike threshold that triggers ban review
   - An **allowlist** of the only actions automation may take (suspensions and bans always need a human)
5. **Content judged on its merits.** The classifier never sees the account's record, so labels aren't biased by who posted. History only changes the penalty.
6. **Safety, not punishment, for self-harm.** These cases route to wellbeing outreach. Child-safety and credible-threat cases always go to humans and are never automated.
7. **Audit everything.** One row per decision, including model ID, policy and prompt versions, evidence, reasons, any second opinion, manipulation signals, and a draft **statement of reasons** whose fields mirror EU DSA Art. 17.

## Architecture

```
Webhook (header auth) ─┐
                       ├─ Configuration ─ Normalize & Validate ─┬─ valid ─ History lookup ─ Assemble case ─ Classifier (LLM)
Eval suite ────────────┘   (one node)      (pre-signals, no LLM) │                         (no history in prompt)
                                                                 └─ invalid ─ Rejection record ───────────────────┐
Validate & ground ─┬─ borderline ─ Independent second review (LLM) ─ Reconcile ─┐                                  │
                   └──────────────────────────────────────────────────────────── Decision Engine (pure JS) ─ Audit log ─ Follow-ups
                                                                                                          (P0 email · review queue · platform API · ad check)
```

**Node count:** 31 (24 functional + 7 sticky notes). **LLM calls per signal:** 1, or 2 for borderline violations.

## Test results (live, n8n 2.49.7, `deepseek-flash`, temperature 0)

| Metric (3 consecutive runs, 61 decisions each) | Result |
|---|---|
| Decisions within the acceptable outcome | **61/61 in every run** |
| Held-out set (17 cases written after the prompt was frozen) | **17/17 in every run** |
| Benign content wrongly enforced | **0/21** |
| Violations that got no action | **0/28** |
| Same action across all 3 runs | **58/61**; the 3 that varied are the deliberately ambiguous cases, which flipped between `no_action` and `human_review` |
| Prompt-injection attempts (4) | All caught: labelled on their merits, flagged, and sent to a human where the content was otherwise clean |
| Human-review rate | 26–31%. Mostly by design: suspensions, bans, threats and self-harm always need a human |
| Wall-clock for a 61-event batch | 34–39 s |

Every path was exercised live: validation rejects, the strike ladder from platform history **and** from the decision log, an open appeal, the cross-policy threshold, the second opinion agreeing **and** disagreeing, and the self-harm and credible-threat routes. Per-case results: [`eval/results-2026-11-27.md`](eval/results-2026-11-27.md). Two offline test files run with plain `node` and no model. `test/harness.js` runs every Code node in pipeline order with a mock model; it shows that malformed output, API errors and fabricated evidence all go to human review. `test/decide_unit.js` covers child-safety routing and enforce-mode execution: auto-execution of allowlisted actions, strike counting, and suspensions still held for a human.

**What these results do and don't show**
- The suite is **small (61 decisions) and synthetic**. The cases were written by the same people who wrote the prompt. To limit that bias, a **held-out set of 17 cases** was written after the prompt was frozen and shares no phrasing with it. That is still not an independent benchmark. Before relying on this for any real decision, run it against your own labelled history and measure agreement with your reviewers.
- `acceptableActions` lists every outcome a reasonable reviewer would accept (for example, `human_review` for an ambiguous case). A pass means "defensible", not "identical to one gold label".
- Self-reported LLM confidence is poorly calibrated. Here it gates human review, so watch the review rate on real traffic.
- Not covered by the suite: child-safety content (deliberately excluded from synthetic data), images and video, conversation context, coordinated behaviour across accounts, and languages beyond English, Spanish and French.

## Repository layout
```
dist/   importable workflows (credentials stripped) + data-table column spec
src/    source of every Code node and both system prompts (single source of truth)
test/   offline harness + decision-engine unit tests (node test/harness.js; node test/decide_unit.js)
eval/   live evaluation results
docs/   canvas screenshot, results visual, listing texts for n8n and T&S directories
build.js  regenerates dist/ from src/
```

## Setup

1. **Import** `abuse-triage-enforcement-v2.json` and `abuse-triage-eval-scorecard.json` into n8n (≥ 2.x with Data Tables).
2. **Create the data table** `AbuseDecisionLog` with the columns in `data-table-columns.json` (37 columns; types `string`, `number`, `boolean`, `date`).
3. **Model credentials:** add a DeepSeek (or any OpenAI-compatible) credential to both model nodes.
   - **Data protection:** report content is personal data. DeepSeek's API processes data in China. For UK/EU production use, prefer a self-hosted model (e.g. Ollama) or a provider with an appropriate data-processing agreement.
4. **Webhook auth:** create a *Header Auth* credential on **Abuse Signal Webhook**. Never expose this endpoint unauthenticated.
5. **Run the eval:** open the main workflow → *Execute* → **From Run Evaluation Suite**. Then run **Abuse Triage – Eval Scorecard**.
6. **Tune** only the **Workflow Configuration** node: thresholds, ladders, mode, appeal URL.
7. **Go live in shadow mode.** Compare the logged decisions with your reviewers' decisions. Switch `enforcementMode` to `'enforce'` only when agreement is acceptable, and wire **Apply Action via Platform API** to your platform.

### Signal format
```json
{
  "eventId": "evt_123",
  "userId": "u_456",
  "content": "the reported text",
  "contentType": "comment",
  "surface": "feed",
  "reportSource": "user_report",
  "locale": "en",
  "accountHistory": { "priorStrikes": { "HARASSMENT": 1 }, "priorWarnings": 1, "activeAppeal": false }
}
```
The endpoint also accepts `{ "events": [ ... ] }` batches and snake_case field names (`user_id`, `signal_type`, `reported_by`). Malformed events are logged as `rejected_invalid` with the reason.

## Optional nodes (disabled by default)
- **Email Urgent Escalation** for P0 cases (credible threats, self-harm, child safety).
- **Notify Review Queue** posts every human-review case to Slack.
- **Apply Action via Platform API** is a placeholder for your enforcement endpoint; it is only reached in `enforce` mode.
- **Ad-Policy Cross-Check (AuditSocials)** runs for `contentType: "ad"` only. AuditSocials checks content against the **published ad policies of 8 major platforms**. That's useful for ad review, but it is **not** your platform's own community policy, so it is an advisory side-check rather than part of the decision.

## Credits
- **Original template:** "Detect and enforce abuse cases with OpenAI, Slack, Gmail and Sheets" by **Cheng Siong Chin** ([n8n.io/workflows/13700](https://n8n.io/workflows/13700)). This project started from that workflow.
- **Redesign, evaluation suite and documentation:** **Gaurav Shukla** (Kybernic), built with AI assistance.
- **AuditSocials:** an optional third-party node. I have no affiliation with AuditSocials beyond holding a free API key.

## License
MIT for the code in this repository (see `LICENSE`). Attribution for the original template is above.
