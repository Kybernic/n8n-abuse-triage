# Listing texts

Paste-ready texts for each place this project can be listed. In each one, replace `YOUR-USERNAME` with your GitHub username.

---

## 1. n8n template library (creators.n8n.io)

**Before you submit**
- Import `dist/abuse-triage-enforcement-v2.json` into a fresh workflow, follow the overview note, and run **Run Evaluation Suite** once. n8n asks you to test the exact file you submit.
- Attach `docs/workflow-canvas.png`. n8n asks for an image whenever a template uses a community node.

**Title**
Triage abuse reports and decide enforcement with DeepSeek, Data Tables and human review

**Description**

> This template is for Trust & Safety, moderation and community teams who want LLM help with abuse reports without letting the model decide penalties.
>
> **How it works**
> 1. A webhook with header auth receives a report: a single event, a batch, or snake_case fields.
> 2. The workflow validates it and computes rule-based signals (links, character obfuscation, prompt-injection markers) before any model sees the text.
> 3. It looks up the user's strike history in a Data Table.
> 4. An LLM labels the content against an explicit policy taxonomy. It never sees the user's record.
> 5. Code parses the label and checks that every evidence quote actually appears in the content.
> 6. Borderline violations get an independent second review. If the two reviews disagree, the case goes to a human.
> 7. A deterministic decision engine applies strike ladders, warn-before-suspend, appeal holds, a cross-policy ban review and an allowlist of auto-executable actions. Suspensions, bans, credible threats, self-harm and child-safety cases always go to a human.
> 8. Every decision is written to a Data Table with its evidence, reasons, model and policy versions, and a draft statement of reasons.
>
> It runs in shadow mode by default: decisions are logged, not executed.
>
> **Set up**
> 1. Create a Data Table named `AbuseDecisionLog` with the 37 columns in the repo's `data-table-columns.json`.
> 2. Add a DeepSeek credential to both model nodes. Any OpenAI-compatible model works.
> 3. Add a Header Auth credential to the webhook.
> 4. Execute from **Run Evaluation Suite** to run 61 labelled test decisions, then run the companion Eval Scorecard workflow from the repo.
>
> **Requirements**
> - n8n with Data Tables. Tested on 2.49.7.
> - A DeepSeek API key.
> - Optional: the community node `n8n-nodes-auditsocials` 0.1.3 for the disabled ad-policy check (self-hosted only).
>
> **How to customise**
> Edit only the **Workflow Configuration** node: confidence thresholds, strike window, auto-executable actions, enforcement mode and appeal URL. The Slack, email and platform-API nodes are disabled until you need them.
>
> **Test results**
> 61/61 test decisions correct in each of three live runs. 0/21 harmless posts were penalised, 0/28 violations were missed, and all 4 prompt-injection attempts were caught. The test cases contain synthetic abusive text by design, so the classifier can be evaluated.
>
> **Credits**
> Based on "Detect and enforce abuse cases with OpenAI, Slack, Gmail and Sheets" by Cheng Siong Chin (template #13700). I rebuilt the routing, decision logic, validation, logging and evaluation. Built with AI assistance, then reviewed and tested.
>
> Repo: https://github.com/YOUR-USERNAME/n8n-abuse-triage

---

## 2. ROOST awesome-safety-tools (pull request)

**Where:** github.com/roostorg/awesome-safety-tools, `README.md`, section **Review**. Add it in alphabetical order, between *Content Review Filters by Meta* and *NCMEC Reporting by ello*.

**Entry**
```
* [n8n Abuse Triage by Kybernic](https://github.com/YOUR-USERNAME/n8n-abuse-triage)
  * n8n workflow that labels abuse reports with an LLM and decides enforcement in deterministic code (strike ladders, appeal holds, human review, audit log), with a labelled evaluation suite
```

**Steps**
1. Fork the repo.
2. Edit `README.md` and paste the entry in the right place.
3. Open a pull request titled `Add n8n Abuse Triage (Review)`.

The PR template asks that the entry links to source code, sits in the correct section, follows the existing formatting and is in alphabetical order. This entry meets all four.

---

## 3. trustsafety.net/tools

The site sits behind a browser check, so submit by hand.

**Name:** n8n Abuse Triage & Enforcement Decisioning

**One line:** An open-source n8n workflow in which an LLM labels abuse reports and deterministic code decides the enforcement action, with human review for high-impact actions.

**Description:** An LLM labels each report against an explicit policy. Code then checks that the model's evidence actually appears in the content and runs a second review on borderline cases. Penalties come from strike ladders, warn-before-suspend and appeal holds; suspensions and bans always need a human. Every decision is logged with a statement of reasons. It ships with 61 labelled test decisions and a scorecard, and runs in shadow mode by default. MIT licensed.

**Category:** Moderation / Review workflow
**Link:** https://github.com/YOUR-USERNAME/n8n-abuse-triage
