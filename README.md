# Cedar Service Desk

A small-business enquiry workflow with a human review desk. Built as an independent work sample for Neon Link's AI Automation Specialist role. Cedar Service Co. is fictional. This is not a Neon Link product or client deployment.

An enquiry enters the CRM, a model extracts the customer's request, and the desk prepares a follow-up. A reviewer can edit, approve or reject it. Only the approved revision reaches the local test inbox. After delivery, the workflow creates an internal onboarding task.

The code was developed with LLM assistance.

[Watch the silent walkthrough](evidence/walkthrough.mp4) · [Desktop screenshot](evidence/screenshots/desktop.png) · [Mobile screenshot](evidence/screenshots/mobile.png) · [Recorded test evidence](evidence/README.md)

## Run the demo

Use Node.js 24 and npm. Install the small set of development tools, then launch the pinned n8n runtime:

```sh
npm ci
npm exec --yes --package=n8n@2.49.8 -- node scripts/stack.mjs
```

Open **http://127.0.0.1:8790**. Read the generated review code in `.local/access.json` and enter it on the sign-in screen. The launcher writes this file with owner-only permissions and never prints the code. Keep it out of screenshots and public uploads.

The launcher starts a real n8n instance on port 5689 and local provider simulators on port 8791. It imports and publishes the workflow exports, then checks n8n readiness. Leave the terminal running. Press **Ctrl+C** to stop the processes it started. Your demo records and proof files remain available.

Use **New test enquiry** to choose a normal enquiry or a failure scenario. All addresses must use reserved example domains. Every message stays in the local test inbox. There is no SMTP transport and no live CRM connection in the default setup.

## What to show in three minutes

1. Create a **Message accepted, response lost** enquiry. Explain the manual task: someone copies the request into a CRM, prepares a reply and opens an onboarding task.
2. Show the saved CRM step and the draft. Edit the message and save the new revision. Nothing has reached the inbox yet.
3. Approve the exact revision. Show the retry in run history, one inbox receipt and the completed onboarding step.
4. Briefly show the invalid-model or persistent-CRM-failure scenario. The review queue tells the operator what needs attention.

Use the [voice walkthrough outline](docs/voice-walkthrough.md) for the application recording. The [operator runbook](docs/runbook.md) covers handover and recovery.

## Check it

```sh
npm run check
npm run doctor
npm run verify
npx playwright install chromium
npm run test:browser
```

`check` runs formatting, lint, HTTP/SQLite regression tests and workflow-export consistency checks. It does not require n8n. `doctor` only reads service health, provider state and process liveness. `verify` drives authenticated application endpoints, waits for real n8n to process the runs, and inspects the inbox effects. It never calls the internal worker endpoint. It creates only synthetic records with a unique prefix.

Browser tests exercise the real sign-in and review UI in desktop and mobile Chromium. Reports stay in `playwright-report/` and `test-results/`. Auth traces are disabled. The repeatable failure matrix uses a deterministic model simulator; an actual local-model check is recorded separately when run.

See [verification](docs/verification.md) for the feature map, evidence and cleanup instructions.

## Architecture

```text
Review desk / enquiry form
          |
          v
Node HTTP API ---- SQLite enquiries, approvals, leases and run history
          |                    ^
          v                    |+n8n authenticated webhook + five-second schedule
          |
          v
Authenticated worker ---- CRM provider
          |              Model provider
          |              Local inbox
          +------------- Internal onboarding task
```

`src/store.mjs` owns durable state and atomic claims. `src/processor.mjs` owns the four stages. `src/providers.mjs` is the external-system boundary. `src/server.mjs` validates requests and authenticates reviewers and workers. n8n starts processing on receipt and resumes due work on its schedule.

The queue uses these states: `queued`, `processing`, `retry_wait`, `awaiting_approval`, `needs_review`, `rejected`, and `completed`. The processing stage is one of `crm`, `draft`, `delivery`, and `onboarding`.

### Why SQLite owns progress

A workflow execution can stop while an external service has already saved its work. SQLite stores the last confirmed stage and a short worker lease. After interruption, another execution can resume the same stage. CRM, delivery and onboarding calls reuse stable idempotency keys, so a lost response does not require a second effect.

This guarantee relies on the receiving provider honoring its idempotency contract. The included simulator does. A real integration must provide the same semantics, or an explicit reconciliation step, before it replaces the simulator. There is no universal exactly-once claim for arbitrary APIs.

### Approval and model controls

Draft edits increment a revision and clear approval. Approval stores that revision and a hash of the content. The delivery stage checks both. A repeated approval returns the saved decision. An old browser tab cannot approve a newer draft.

The model may return only a service category and a verbatim excerpt from the enquiry. The app validates the schema and checks that the excerpt occurs in the original notes. It builds the message from a fixed, non-committal template. It never confirms price or availability. Invalid output enters the review queue; a reviewer can write a draft manually.

There is an output-token limit and a conservative preflight cost estimate. Reported usage is recorded before extraction validation, including invalid responses. The demo's example rates are configuration values, not current market pricing or an actual invoice. Local model runs can use zero rates. Network failures can still make provider billing uncertain; production use needs reconciliation with the provider's usage reports.

### Privacy and deployment boundaries

The app, providers, n8n and optional local model bind to loopback. The app checks Host and Origin, uses an HttpOnly SameSite cookie, limits login attempts and requires a separate bearer token for worker calls. Credentials and databases stay in `.local/`, which is ignored by Git. Only synthetic example-domain recipients are accepted.

This is a single-machine work sample. Before production, add HTTPS, proper identity and roles, a managed database/queue, distributed rate limits, alert delivery, retention limits and encrypted secret storage. Replace provider simulators with client-authorized accounts and verify their idempotency behavior. n8n's CLI/internal runner setup is convenient for local tests; use supported container deployment and external task runners for production.

## Use a real local model

The provider accepts an OpenAI-compatible chat-completions endpoint. The [model setup guide](docs/local-model.md) shows how to run a local Qwen model with an API key and restricted CORS. Set `NEON_ENV_FILE` to a private environment file and restart the launcher with a separate data directory and ports. No Scispot credential or account is copied into this demo.

## Source and proof

The booking and retry concepts grew out of [my Scispot automation work sample](https://github.com/GautamBytes/scispot-demo-operations). This is a separate implementation and business scenario with its own state, provider records and configuration.

The source, exported workflows, tests and operator guide are included. Evidence distinguishes real n8n execution, deterministic provider failures and actual model execution. No claim is made that a client uses this demo or that it has saved a measured number of working hours.
