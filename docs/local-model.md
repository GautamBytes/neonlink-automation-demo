# Run a local model

The model is optional. The default deterministic provider makes the failure scenarios repeatable without model downloads or API accounts.

For actual model output, use an instruction model served by llama.cpp. The official [Qwen2.5 1.5B GGUF model](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) is one option. Model weights and llama.cpp have their own licenses. Do not commit a downloaded model or any API key.

Create a private key file with a random value and permissions `600`. Start the model on loopback, with an API key and same-origin CORS:

```sh
llama-server --model /path/to/qwen2.5-1.5b-instruct-q4_k_m.gguf \
  --host 127.0.0.1 --port 11449 --alias cedar-local \
  --ctx-size 4096 --parallel 1 \
  --api-key-file /path/to/private-model.key --cors-origins localhost
```

Create a private environment file from `.env.example`. Set the model URL, alias and API key. For a local model with no per-token provider bill, set both configured token rates to zero. These rates are for display and budget estimates, not hardware-cost accounting.

Start a separate demo instance:

```sh
NEON_ENV_FILE=/path/to/private-model.env \
NEON_DATA_DIR=.local/model-run NEON_APP_PORT=8800 \
NEON_PROVIDER_PORT=8801 NEON_N8N_PORT=5699 \
npm exec --yes --package=n8n@2.49.8 -- node scripts/stack.mjs
```

Then run `NEON_DATA_DIR=.local/model-run npm run verify`. The malformed-output injection belongs to the deterministic fixture. An actual model run uses the real output and reports that distinction.

If the model returns invalid output, the workflow goes to review and does not send a message. A reviewer can write a manual draft. Do not weaken extraction validation to make a model demonstration pass.
