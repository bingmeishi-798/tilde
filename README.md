# Tilde

### The sessionless, relentless personal agent.

Tilde is an open-source personal agent built to be sessionless. Your work, memory, and context stay continuous across your computer, phone, cloud environment, applications, and connected devices.

It breaks down your goals into Tasks and keeps working through agentic loops until the job is done.

## Philosophy

- **Sessionless**
  - Conversations are just interfaces. **Tasks are the persistent execution state.**
  - Your memory, context, and ongoing Tasks continue across devices, conversations, and interfaces.

- **Relentless**
  - Tilde is always on and works 24/7.
  - Tasks are automatically turned into independent agent loops that plan, execute, review, and verify until the goal is completed.
  - The goal stays alive until it's done.

- **Swarm Intelligence**
  - Tilde automatically distributes work across agents and models with different strengths.
  - Smaller independent contexts reduce compression, drift, and context corruption.
  - You manage the goal, not the swarm.

- **Works with your existing agents**
  - Codex, Claude Code, and other agents can be invoked like applications or registered as Workers and Sub-agents.
  - Keep your existing tools and workflows. Tilde orchestrates and automates them.

- **Cloud for work. Your device for identity.**
  - Tilde uses its own environment for long-running work, while sensitive identity, sessions, payments, and private data can stay on your devices.
  - When needed, Tilde hands the Task to your computer or phone and continues from where it left off.

## What Tilde does

- **Turns requests into Tasks.** A quick question gets an answer in chat.
  Bigger work becomes a Task. Tilde checks its own work and decides when the
  Task is done.
- **Waits for your decisions.** When a decision is yours, the Task waits in
  Needs Review. Tilde does the rest on its own, or only drafts if you prefer.
- **Shows all work on one board.** Tasks move through In progress, Needs
  Review, and Done.
- **Writes first.** When something needs you, Tilde tells you in chat and
  suggests the next step. Routines give you a briefing at the time you set.
- **Keeps watch with Loops.** A Loop is a small program that your agent writes.
  It watches an inbox, a repository, or a feed, and wakes the agent only when
  something needs it. A quiet hour uses no large-model tokens.
- **Works on your computers.** Tilde can connect to your computer and read files
  there. When you turn on Allow operations, it can also change files, run
  commands, and hand work to Codex, Claude Code, Pi, or Kimi.
- **Records your calls.** Tilde can record a call, save it to Drive, and
  start a summary Task.
- **Uses your models.** Bring your own API key, or a ChatGPT or Claude plan.

## Built with Elixir and Lean. Verified with Lean and TLA+.

Tilde is built for long-running, fault-tolerant agent workloads. Its runtime is primarily built with **Elixir/OTP**, with **Lean** used for critical systems components. Important runtime properties are specified and machine-checked in Lean, and we use **TLA+** to model-check core distributed protocols.

Each agent runs as its own process on the Erlang VM. When one part fails, it restarts, and the other agents keep running. Messages that Salix has accepted survive the restart. An interrupted action that changes something does not run again on its own.

The formal models check properties such as:

- Accepted work is not silently lost across failures and restarts.
- A failed reply does not count as completed work.
- Side-effecting actions are recorded before they start.
- An interrupted mutating action does not run twice by accident.
- Stale workers cannot overwrite newer agent state.
- Data only crosses boundaries where policy allows it.

Formal verification does not prove model judgment or task success. It verifies that **the runtime follows its rules, even when things fail.**

See [Verification](docs/verification.md) and the [TLA+ models](tla/).

## Self-host with Docker Compose

The root `compose.yaml` starts a complete single-node instance. It builds the
Web client, the Admin client, and the server from source. It also starts
PostgreSQL, Redis, MinIO, ClickHouse, and Mailpit, a local email inbox. You do
not need a Tilde account or a private repository token.

### Requirements

- Docker Desktop or Docker Engine with Compose v2.24 or later, running.
- Enough disk space for the build layers. The first build downloads public
  toolchains, including Lean, Elixir, Go, and Node.
- A model provider account for real model calls. The default stack does not
  include a mock model.

### First start

1. Copy the example configuration:

   ```sh
   cp .env.example .env
   ```

2. Set `TILDE_OWNER_EMAIL` to your email address. This account gets Admin
   access.
3. Set your model provider in `.env`, or skip this step and configure a
   private model in Settings after login.
4. Build and start the stack:

   ```sh
   docker compose up -d --build
   ```

5. Open <http://localhost:8080> and request a login code with your email
   address.
6. Read the code in the local inbox at <http://localhost:8025>.

The first start generates persistent secrets in the `config` volume. By
default, all ports bind to loopback only.

### Configuration

| Variable | Purpose |
|---|---|
| `TILDE_OWNER_EMAIL` | First owner account and Admin access |
| `TILDE_ALLOW_SIGNUP` | Public registration, off by default |
| `TILDE_LLM_BASE_URL` | Model provider endpoint |
| `TILDE_LLM_PROTOCOL` | Provider protocol, such as `chat_completions` |
| `TILDE_LLM_MODEL` | Provider model ID |
| `TILDE_LLM_API_KEY` | Provider credential |
| `TILDE_LLM_CONTEXT_TOKENS` | Model context budget |
| `TILDE_LLM_MAX_TOKENS` | Output token limit |
| `TILDE_EXA_API_KEY` | Optional Exa key for web search and page reading |
| `TILDE_SMTP_*` | Mail server for login codes |
| `TILDE_PUBLIC_URL`, `TILDE_API_URL`, `TILDE_ADMIN_URL`, `TILDE_SALIX_URL` | Browser origins |

Model calls use your provider account and can cause provider charges. A
self-hosted instance does not need Stripe or Tilde credits.

### Interfaces

| Interface | Default address |
|---|---|
| Tilde Web | <http://localhost:8080> |
| Tilde Admin | <http://localhost:8082> |
| Tilde Product API | <http://localhost:8081> |
| Salix dashboard | <http://localhost:4000/dash> |
| Local inbox | <http://localhost:8025> |

### Public access

Put Tilde behind your HTTPS reverse proxy. Web, Admin, and the Product API must
use different origins on one registrable domain. Set a real SMTP server. The
local inbox is for loopback use only. Anyone who can read it can use its login
codes.

Group cloud computers need a Cloudflare configuration. Meetings and Agent VMM
hosts need runtimes that this repository does not include.

### Upgrades and backups

Stop the stack before an upgrade. Back up all five persistent data volumes
together: `config`, `postgres`, `objects`, `clickhouse`, and `redis`. The
`config` volume holds the encryption key and authentication secrets. Do not
delete it or regenerate its secrets. The `asr-cache` volume holds a speech model
downloaded on first use; it needs no backup. `docker compose down` keeps your
data. Do not add `-v` unless you want to delete the instance.

Read the [self-hosting guide](systems/DEPLOYMENT.md#self-hosted-compose) before
a public deployment, an upgrade, or a restore.

## Repository layout

```text
clients/        # Web and Electron clients and shared React packages
systems/        # Elixir umbrella for Salix, the Tilde product, and Bridge For Teams
selfhost/       # Self-hosting configuration and storage images
docs/           # Engineering contracts
tla/            # TLA+ models of core distributed protocols
```

## Development

### Requirements

- Docker Desktop or Docker Engine with Compose v2.24 or later, running.
- Node.js 24 or later and pnpm 10.25.0. `package.json` pins the pnpm version.
- `make` on Linux, macOS, or WSL. Windows without `make` can run the direct
  commands below.

Install the dependencies once, then start the local backend and Web client:

```sh
pnpm install
make dev
```

Open <http://127.0.0.1:5174>. `make dev` uses a deterministic mock model, so
you do not need a model key. Sign in as `tilde-local@example.com` and read the
code in Mailpit at <http://127.0.0.1:8025>.

Without `make`, run the same steps from the repository root:

```sh
docker compose -f systems/docker-compose.dev.yml -f systems/docker-compose.devcontainer.yml up -d --wait --wait-timeout 600 devcontainer
pnpm --dir clients dev:web
```

Use `make dev-electron` for the desktop app, or
`node systems/scripts/tilde-local-dev-electron.mjs` after the backend starts.
Run the tests from the repository root in WSL or a shell with `make`:

```sh
make test-clients
make test-systems
```

Start with these documents:

- [systems/README.md](systems/README.md): the backend, the Dev Container, and
  local setup.
- [docs/development.md](docs/development.md): everyday development workflows.
- [docs/README.md](docs/README.md): the index of engineering contracts.
- [docs/architecture/README.md](docs/architecture/README.md): the architecture
  overview.

## Security

Report a vulnerability to the maintainers through a private channel.

## License and contributions

The original code is licensed under [AGPL-3.0-only](LICENSE). Third-party
components keep their own licenses. If you serve a modified version, keep the
`/source.tar.gz` download available.

Contributions are accepted under [AGPL-3.0-only](LICENSE). See
[CONTRIBUTING.md](CONTRIBUTING.md).
