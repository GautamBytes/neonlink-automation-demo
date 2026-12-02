# Recorded proof

- `n8n-simulator-proof.json` records the real n8n scenario matrix with deterministic provider output.
- `qwen-n8n-proof.json` records a separate real n8n run using Qwen2.5 1.5B Instruct Q4_K_M through authenticated local llama.cpp. Local model rates are zero; they are not a cloud invoice. The malformed-output scenario is tested by the deterministic provider rather than injected into Qwen.
- `final-instance/integration-proof.json` records the same scenario matrix from the final Downloads checkout.
- `screenshots/desktop.png` and `screenshots/mobile.png` show a completed approval and lost-response recovery journey in the real app.
- `walkthrough.mp4` is a silent recording of the browser journey using deterministic model output. It is not an application voice introduction.

The CRM and inbox are local simulators in every run. n8n is real in every integration proof. Customer names, addresses and enquiry content are synthetic. No live-client, SMTP-delivery or measured-time-savings claim is made.
