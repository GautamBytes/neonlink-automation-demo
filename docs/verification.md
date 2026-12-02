# Verify the work sample

## Launch and readiness

Run `npm ci`, then `npm exec --yes --package=n8n@2.49.8 -- node scripts/stack.mjs`. Wait for the structured `ready` event. It includes service URLs and the location of the private review code file. Run `npm run doctor` and confirm every read-only check passes.

The default ports are 8790, 8791, 5689 and 5690. Use `NEON_APP_PORT`, `NEON_PROVIDER_PORT`, `NEON_N8N_PORT` and a separate `NEON_DATA_DIR` for another instance. The broker uses the n8n port plus one.

## Feature map

| Feature                  | User path                                          | Observable proof                                                             |
| ------------------------ | -------------------------------------------------- | ---------------------------------------------------------------------------- |
| Enquiry intake           | Sign in, New test enquiry, Save enquiry            | One run and CRM receipt; repeating the same reference and content returns it |
| Draft review             | Select enquiry, edit subject/message, Save edits   | Revision increases; delivery remains blocked until approval                  |
| Approval/rejection       | Approve for test inbox or Reject draft             | Exact approved content reaches one local receipt; rejection produces none    |
| Automatic retries        | Choose CRM rate limit or lost-response scenario    | Run history records delayed attempts; successful effects remain unique       |
| Review queue             | Choose persistent outage or invalid-model scenario | Three failed CRM attempts or invalid extraction enter Needs attention        |
| Manual fallback          | Write a draft in a model-failed enquiry            | Saved draft returns to approval; no message exists before approval           |
| Onboarding               | Approve a follow-up                                | One internal onboarding task follows the saved delivery receipt              |
| Run history and usage    | Select enquiry                                     | Actual events, tokens and configured cost estimates appear                   |
| Search/filter and mobile | Search by reference and select a status            | Matching row remains visible with no horizontal page overflow                |

## Automated proof

`npm test` starts isolated ephemeral HTTP servers and real SQLite databases. It checks concurrency, stale approvals, budget refusal, provider errors and restart recovery. It uses provider simulators at the same HTTP boundary as the running demo.

`npm run verify` creates a uniquely named set of synthetic enquiries through the public application API. It waits for the real n8n webhook and schedule, approves or rejects test drafts through the reviewer API, and reads the resulting inbox. It writes `.local/proof/integration-proof.json` or `NEON_PROOF_DIR/integration-proof.json`. It never advances a run through an internal state setter or directly calls `/internal/tick`.

`npm run test:browser` drives the actual review UI in desktop and mobile Chromium. Passing screenshots are attached to the completed-desk journey. Traces are off to avoid storing the local review code and session cookies.

## Evidence and limits

Keep fixture proof and actual-model proof separate. Deterministic output proves the safety and retry paths, not model accuracy. A real model run proves only the recorded synthetic cases. Neither proves production reliability or business impact. The local inbox and CRM are simulators, even when n8n and the model are real.

## Cleanup

Stop the launcher with Ctrl+C. Preserve `.local/proof/`, screenshots and reports before removing an isolated scratch directory. Check that the ports it owned have closed. Do not stop processes by executable name or remove another instance's directory. The Scispot repo, runtime and account settings are outside this cleanup.
