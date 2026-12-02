# Operate Cedar Service Desk

## Connections and access

| Connection                    | Purpose                                          | Access                                            |
| ----------------------------- | ------------------------------------------------ | ------------------------------------------------- |
| Desk, port 8790               | Create synthetic enquiries and review follow-ups | Local review code in `.local/access.json`         |
| n8n, port 5689                | Webhook and scheduled processing                 | Isolated local profile; webhook header credential |
| Provider simulator, port 8791 | CRM, inbox and onboarding receipts               | Private provider bearer token                     |
| Optional model endpoint       | Extract grounded enquiry text                    | Private model API key                             |

Start with the README command. Run `npm run doctor` before a walkthrough. The three services and launcher must all pass. Read `.local/n8n.log` if n8n does not start. Do not post that private log without checking it for credentials and local account details.

## Review a request

Select the enquiry. Compare the draft with the original notes. Correct the subject and message if needed, then save. Review the new revision and choose **Approve for test inbox** or **Reject draft**. Approval immediately queues the message for the next n8n execution. It is not an appointment confirmation.

## Recover a failed step

**Retry scheduled:** leave the run alone. The worker retries HTTP 429, 408, network timeouts and server errors. It respects a bounded Retry-After delay. Each stage gets three attempts before it enters **Needs attention**.

**Needs attention:** inspect run history and fix the provider or configuration problem first. Choose **Retry failed step** to resume the current stage. If model output is invalid, write and save a manual draft, then review and approve it. Retrying a permanent failure without fixing its cause produces the same failure again.

**Delivered message, incomplete onboarding:** retry onboarding only. The saved message receipt prevents the delivery stage from running again. An onboarding task is an internal handover item; it does not promise a booking to the customer.

**Stale draft warning:** reload the enquiry and review the current revision. Do not approve content you have not checked.

## Interruptions and shutdown

Press Ctrl+C in the launcher terminal. It stops only its n8n child, local app and provider server. It keeps the databases, private access file and evidence. Restart with the same data directory to keep records. An interrupted worker claim becomes eligible for recovery after its 30-second lease expires.

Each instance needs its own data directory and four free ports. Never point two instances at one directory. Use an empty directory for a fresh test, and stop its launcher before archiving or removing that directory.

## Measure an eventual client pilot

Record the manual process and time a few representative enquiries before a pilot. With permission, compare equivalent completed enquiries after rollout. Report the sample size, exception rate, reviewed edits and actual elapsed working time. Demo counts and model token estimates are not evidence of client time savings.
