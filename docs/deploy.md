# Two private L4 workers on Google Cloud

The demonstration runs in `gpu-defrag`, region `europe-west1`. It uses two GPU services and a separate CPU router. Each GPU service has one NVIDIA L4, 4 vCPUs, 16 GiB RAM, a minimum of zero instances and a maximum of one. The router has 2 vCPUs, 1 GiB RAM and the same scaling limits. The service names are `gpu-defrag-a`, `gpu-defrag-b` and `gpu-defrag-router`. These are separate from any Compute Engine T4 experiment.

The deploy scripts use [Cloud Run GPUs](https://cloud.google.com/run/docs/configuring/services/gpu) without zonal redundancy. The services require IAM invocation and have internet-reachable HTTPS endpoints. This allows a signed-in developer to run the console on localhost. The worker service account needs no access to user storage. The router account can invoke the workers. The optional regional probe has an account that can invoke the router. See [service authentication](https://cloud.google.com/run/docs/authenticating/service-to-service).

## Connect to an existing deployment

The computer running the console needs the Google Cloud CLI, jq, Node 22+ and npm. The signed-in account must be able to read the three service descriptions and invoke the router. Warming both GPUs explicitly also needs permission to invoke the workers. Set `CLOUDSDK_CORE_ACCOUNT` to an already authenticated account if the global default is different.

```sh
export PROJECT=gpu-defrag
export REGION=europe-west1
gcloud auth list
cloud/connect.sh
cloud/status.sh
scripts/demo.sh
```

`cloud/connect.sh` reads endpoints and the selected account into `.work/console.json`. The optional `cloud/status.sh` checks active revisions, min/max scale, GPU and slot settings, service accounts and service-level invocation policy without waking the workers. It requires IAM policy read access. The Node bridge uses `gcloud auth print-identity-token` and refreshes its in-memory token. There is no service account key file. The browser gets neither Google credentials nor the speaker profile. Stop the local process with Ctrl+C. Leave the terminal running while using the [console](http://127.0.0.1:7450/).

The deployment timeout is 1,500 seconds to accommodate cold starts and a ten-minute call. The [Cloud Run WebSocket connection](https://cloud.google.com/run/docs/triggering/websockets) to each worker is pinned by the open request. An additional connection claims each one-use snapshot. A load balancer sending that claim to a different instance results in a failed move with the original worker still live. Keep the deployment at one active revision per service. Do not update a router or worker during a live call.

## Create a new deployment

Use a billing-enabled Google Cloud project. Check for at least two concurrent **Cloud Run** L4 allocations in one region. Enable the APIs once. The deployer needs permission to provision the services, create service identities, configure IAM, act as those identities, submit builds, read logs, and write the regional bucket and Docker repository.

```sh
export PROJECT=your-project-id
export REGION=europe-west1
export PREFIX=gpu-defrag
gcloud services enable --project="$PROJECT" \
  run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  iam.googleapis.com storage.googleapis.com logging.googleapis.com
cloud/bootstrap.sh
cloud/submit.sh ggml
cloud/submit.sh model
cloud/submit.sh runtime
export TAG="demo-$(date -u +%Y%m%d%H%M%S)"
cloud/submit.sh app
cloud/deploy.sh all
scripts/demo.sh
```

The bucket name is `gs://$PROJECT-$PREFIX-$REGION`. Choose a unique prefix before bootstrap if there is a collision. The bootstrap script uses a dedicated builder identity with artifact writer, object user on this bucket and project log writer. Source archives are allowlisted in `.gcloudignore`. The application build excludes `.work/`, the microphone, the speaker reference, local settings, the browser and recorded examples.

### What is built

| Stage | Result |
| --- | --- |
| `ggml` | CUDA 12.8.1 kernels compiled for SM 89 on a CPU builder. Pinned ggml commit `2e0321200c448d94b3528ff69e432125967a8430`. |
| `model` | Downloads the 6,623,102,720-byte Haru-4B Q8_0 file once. Refuses to overwrite an existing generation. |
| `runtime` | Hash-checks the weights and copies them into an immutable worker image layer along with the CUDA libraries. |
| `app` | Builds patched speech.cpp commit `1b4b06cab367d55bbc5e97863ccee09bfac41ef1`, compiles the C++20 code, runs the native tests and produces worker and router images. |
| `deploy.sh all` | Resolves application images by digest, deploys services, grants the router access to workers and writes local connection settings. |

The worker verifies the full model SHA-256 on launch. The expected value is `c372a527e63ca4251429a48863535b8bca03ebd6f414bbf31f28a9d175349934`. The pinned CUDA build uses Q8 activations. For application changes use a fresh TAG and rerun only `app` and `cloud/deploy.sh all`. Runtime and ggml images are cached by named tags. Build scripts are tested on this specific CUDA generation. Changing the GPU architecture requires rebuilding the engine and retesting deterministic continuation.

The deploy script defaults to one session slot per GPU. Set `SLOTS=2` on `cloud/deploy.sh all` for the three-call experiment. Keep the value the same for both workers and router. Increasing `SLOTS` requires measuring aggregate compute, memory, transfer and jitter budgets. The current worker serializes access to its backend. `COPY_MIB_S` controls per-worker copy shaping, defaulting to 24 MiB/s. Setting it to zero disables pacing. That can delay primary RPCs during a transfer.

## Additional checks

Use idle workers for these commands. The optional `check` job starts its own L4 for a short destroy-and-restore test. It needs spare regional quota and an existing application TAG.

```sh
cloud/deploy.sh check
```

For a caller in the same region as the GPUs, build and deploy a separate CPU Cloud Run job. Its build context contains only the CPU bridge, synthetic caller fixture and benchmark source. It logs summaries, hashes and packet timings. PCM and model text stay in the temporary job and are discarded on termination.

```sh
cloud/probe.sh bootstrap
export TAG=probe-1
cloud/submit.sh probe
cloud/probe.sh deploy
cloud/probe.sh 600
gcloud run jobs executions list --project="$PROJECT" --region="$REGION" --job="$PREFIX-probe" --limit=3
cloud/probe.sh results EXECUTION_NAME
```

The 600-second setting runs a ten-minute control followed by a ten-minute migrated call. The first move allows a cold target. The 60-second version expects warm GPUs. Use the console's warm button before running it. Log ingestion can lag completion. The collector rejects incomplete, mixed or duplicated reports. Keep the execution name printed by Google for provenance.

For the capacity experiment, warm both GPUs in the two-slot deployment before running `cloud/probe.sh pack`. It runs three solo controls, then three overlapping calls. After the first two calls have landed on A and the third on B, one operator drain must move the first pair to B. The second transfer waits for the third call to finish. The probe verifies both the temporary one-slot shortage and the final consolidation. Use the same results command, then `node scripts/verify-pack.mjs .work/EXECUTION_NAME/packed.json`.

## Costs and shutdown

The bridge and recorded playback use no GPU. Calls, explicit warm-up and health checks against GPU service endpoints can start paid instances. [Cloud Run pricing](https://cloud.google.com/run/pricing) applies while the GPU instance is running, including idle time before it scales down. A released session frees inference state, while weights can remain resident for a subsequent call. Builds, image layers, the weight object, logging and data transfer are separate costs. Stopping the local console does not delete cloud services.

For a complete shutdown, end calls, stop any benchmark, check `node scripts/drain.mjs --status`, then remove the three dedicated services and optional jobs in Cloud Run. Remove the dedicated repository, staging bucket and service accounts only if retiring the demonstration entirely. Leave shared APIs and unrelated Compute Engine resources alone.
