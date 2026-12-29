# Multi-Agent Support Replies

Triages support email, looks up orders and payments, drafts a checked reply and learns from what the team sends.

Built by Divine Iweajunwa with **Claude Code** and **n8n**.

## How it works

1. **Triage agent** (Claude): intent, order number, sentiment, asks for a person, legal or safety issue
2. **Lookups**: WooCommerce orders, Stripe payments (read-only key), HubSpot contact, knowledge base, approved past replies, active rules
3. **Reply agent**: writes in the brand voice from the facts only, asks one question when a fact is missing
4. **Quality checker**: unsupported claims, promises the rules do not allow, tone; it can fix small issues or escalate
5. Result: a **Gmail draft in the thread** for the team to send, or an alert to the support lead. Every email is logged.

**Learning:** every hour, drafts the team actually sent (edited or not) become approved examples. The **Correction form** lets the team teach new rules; a rule editor agent writes them and flags conflicts.

## Flow

Pink steps start the workflow. Orange steps use AI.

```mermaid
flowchart TD
  n1(["New support email"]):::trigger
  n2(["Run by hand"]):::trigger
  n3["Sample emails"]
  n4["Settings"]
  n5["Create log table"]
  n6["Create knowledge table"]
  n7["Create examples table"]
  n8["Create rules table"]
  n9["Knowledge base"]
  n10["Approved replies"]
  n11["Support rules"]
  n12["Read email"]
  n13["Triage agent"]:::ai
  n14["Plan lookups"]
  n15{"Triage OK?"}
  n16["WooCommerce: orders"]
  n17["Stripe: find customer"]
  n18["Stripe: recent charges"]
  n19["HubSpot: find contact"]
  n20["Reply request"]
  n21["Reply agent"]:::ai
  n22["Check request"]
  n23{"Draft written?"}
  n24["Quality checker"]:::ai
  n25["Decide"]
  n26["Triage failed"]
  n27{"Draft or escalate?"}
  n28["Gmail: draft reply in thread"]
  n29["Gmail: alert support lead"]
  n30["Log row"]
  n31["Save to log"]
  n32(["Every hour"]):::trigger
  n33["Drafted emails"]
  n34["Gmail: get thread"]
  n35["Find sent reply"]
  n36{"Was it sent?"}
  n37["Approved example"]
  n38["Save approved reply"]
  n39["Learned flag"]
  n40["Mark as learned"]
  n41(["Correction form"]):::trigger
  n42["Rule request"]
  n43["Rule editor agent"]:::ai
  n44["Rule result"]
  n45["Save rule"]
  n46["Gmail: rule update"]
  n1 --> n4
  n1 --> n12
  n2 --> n3
  n3 --> n4
  n3 --> n12
  n4 --> n5
  n5 --> n6
  n6 --> n7
  n7 --> n8
  n8 --> n9
  n9 --> n10
  n10 --> n11
  n12 --> n13
  n13 --> n14
  n14 --> n15
  n15 -->|yes| n16
  n15 -->|no| n26
  n16 --> n17
  n17 --> n18
  n18 --> n19
  n19 --> n20
  n20 --> n21
  n21 --> n22
  n22 --> n23
  n23 -->|yes| n24
  n23 -->|no| n25
  n24 --> n25
  n25 --> n27
  n25 --> n30
  n26 --> n27
  n26 --> n30
  n27 -->|yes| n28
  n27 -->|no| n29
  n30 --> n31
  n32 --> n4
  n32 --> n33
  n33 --> n34
  n34 --> n35
  n35 --> n36
  n36 -->|yes| n37
  n37 --> n38
  n37 --> n39
  n39 --> n40
  n41 --> n4
  n41 --> n42
  n42 --> n43
  n43 --> n44
  n44 --> n45
  n44 --> n46
  classDef trigger fill:#fde8e4,stroke:#ea4b71,color:#1f1f1f
  classDef ai fill:#f6e7d8,stroke:#d97757,color:#1f1f1f
```

## Connections it needs

| Credential | n8n type | Used by |
| --- | --- | --- |
| Gmail (client account) | Gmail OAuth2 | New support email, Gmail: draft reply in thread, Gmail: alert support lead, Gmail: get thread, Gmail: rule update |
| Claude API key (x-api-key) | Header Auth | Triage agent, Reply agent, Quality checker, Rule editor agent |
| WooCommerce REST key (consumer key + secret) | Basic Auth | WooCommerce: orders |
| Stripe restricted key (Bearer, read only) | Header Auth | Stripe: find customer, Stripe: recent charges |
| HubSpot private app token | HubSpot App Token | HubSpot: find contact |

## Setup

1. Download [`workflow.json`](workflow.json).
2. In n8n, create a new workflow, open the **⋯** menu and choose **Import from file**.
3. Open each step that is missing a credential and choose your own.
4. Open the **Settings** step and replace the sample company details, ids and limits.
5. Use the **Run by hand** trigger to start it with sample emails.
6. Check the results, then switch the workflow on.

**What to prepare:** Gmail OAuth2, Claude key, WooCommerce REST key (Basic Auth), Stripe restricted read key, HubSpot token. PayPal or GoHighLevel lookups slot in next to Stripe and HubSpot the same way.

The workflow was built on n8n 2.50. It comes switched off, with sample company details and no saved credentials.

## Code and tests

| File | What is in it |
| --- | --- |
| [`workflow.json`](workflow.json) | The importable workflow (46 steps) |
| [`logic.js`](logic.js) | The functions inside the Code steps |
| [`test.js`](test.js) | 6 tests on fictional sample data, with mocked API answers |

```bash
npm install
npm test
```
