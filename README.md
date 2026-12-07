<p align="center">
  <img src="assets/banner.jpg" alt="crew: an engineering team of coding agents across Claude Code and Codex" width="100%">
</p>

<p align="center">
  <b>Run an engineering team of AI coding agents across Claude Code and Codex.</b><br>
  An advisor leads. Builders, checkers and teammates run on whichever CLI their model needs,<br>
  and they spawn, wake and message each other natively. No hosted service, no database, no runtime dependencies.
</p>

<p align="center">
  <a href="https://github.com/nourhelmi/crew/actions/workflows/test.yml"><img alt="CI" src="https://github.com/nourhelmi/crew/actions/workflows/test.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-7aa2f7?style=flat-square"></a>
  <img alt="Node 24+" src="https://img.shields.io/badge/node-%E2%89%A5%2024-9ece6a?style=flat-square">
  <img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-bb9af7?style=flat-square">
  <img alt="Claude Code plugin" src="https://img.shields.io/badge/Claude%20Code-plugin-ff9e64?style=flat-square">
  <img alt="Codex plugin" src="https://img.shields.io/badge/Codex-plugin-7dcfff?style=flat-square">
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#the-team">The team</a> ·
  <a href="#console">Web console</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#routing">Routing</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#faq">FAQ</a>
</p>

<br>

<p align="center">
  <img src="assets/hero.svg" alt="A crew workstream in herdr: a Claude Code advisor on the left leads a kept Claude teammate and a Codex checker on the right" width="100%">
</p>

## Why crew

Claude Code and Codex each run *one* agent very well. Real work wants a team: a lead who plans
and reviews, makers who build in parallel, a fresh pair of eyes before anything ships, and the
right model for each job, whichever lab made it.

The usual answer is an orchestration runtime: a scheduler, leases, a database, a daemon. Then the
runtime becomes the product. crew goes the other way, because the harnesses already have almost
everything:

- **Claude Code** re-invokes an idle session when a background command exits, and has subagents, hooks and plugins.
- **Codex** has subagents, hooks and plugins. Crew uses inbox reads, Stop hooks and foreground
  waits; `codex queue` creates future turns and leaves stale notifications after mail is consumed.
- **herdr** gives every agent a visible pane with lifecycle state.

What's missing is the glue *between* hosts. crew is that glue: dependency-free TypeScript
and a few plain files in `~/.crew`.

| | |
|---|---|
| **Cross-host, both directions** | A Claude advisor can staff a Codex builder, and a Codex root can staff Claude. |
| **The model picks the CLI** | Jev routes each role to a model: Anthropic models run in Claude Code, OpenAI models in Codex. Or pin one. |
| **Native wake, no polling** | Children settle through hooks. Parents wake the way their host already wakes. |
| **Teams that talk** | Kept teammates message each other and the lead, whichever CLI each one runs on. |
| **Visible by default** | In herdr, every agent is a named pane that splits away from its parent and closes when it's done. |
| **One place to run the whole crew** | `crew console` launches CoS/advisor roots, keeps their conversations, and shows the team's output, missions and results. |
| **Plain files** | State is JSON you can `cat`. Races are settled by exclusive-create claim files. |

## Quickstart

```sh
git clone https://github.com/nourhelmi/crew ~/crew && cd ~/crew
node scripts/install.ts
```

Then, in any repository:

| | Claude Code (CLI or desktop) | Codex (CLI or app) |
|---|---|---|
| Lead a workstream | `/crew:advisor ship the billing migration` | `$advisor ship the billing migration` |
| Run a standing team | `/crew:cos …` | `$cos …` |
| Set up your models | `/crew:roster` | `$roster` |
| Routing on or off | `/crew:router off` | `$router off` |

The advisor decides what to do itself and what to delegate. Inside [herdr](https://herdr.dev) its
crew appears in panes beside it; anywhere else, children run as `claude --bg` sessions and
`codex exec` runs.

To use an ACP desktop/editor client, configure a local agent command of `crew acp`.
Choose the lead's Codex or Claude model from your roster and the **Advisor** or
**Chief of staff** workflow before the first message. You talk to that root; it
delegates and communicates with workers through Crew. Worker transcripts, tools,
and exact native approvals stream through the same ACP connection. Clients can
optionally use Crew's metadata to show workers as read-only child conversations.
The CLI has no client-specific runtime dependency. See the [ACP contract and
limits](adapters/acp/README.md).

To work entirely in the browser, run `crew console` and open the printed local URL.
Choose a project, CoS or advisor, and an installed host; describe the outcome and launch.
Talk to the root and inspect its team from the [web console](#console).

**Requirements:** macOS or Linux, Node.js ≥ 24 (crew runs its TypeScript directly), and
[Claude Code](https://code.claude.com) and/or the [Codex CLI](https://github.com/openai/codex),
logged in. Optional: [herdr](https://herdr.dev) for visible panes, and
[agent-router](https://github.com/nourhelmi/agent-router) for task-fit model routing with
[TypeSafe](https://typesafe.ai)'s Jev.

<details>
<summary><b>What the installer does</b></summary>

The installer is idempotent, and it backs up every file it touches to `~/.crew/backups/`. It:

- links `~/.local/bin/crew`
- installs the `crew` plugin into Claude Code and Codex, using this repo as a local marketplace
- links the Codex `advisor-maker` role
- pre-approves outside-sandbox `crew` requests in Codex (`~/.codex/rules/crew.rules`) and grants `~/.crew`/`~/.advisor` writes in Codex and Claude
- removes `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` from Claude settings, since background tasks are how Claude parents wake

Codex asks you once to review crew's hooks (`/hooks`, then trust). The hook commands are
version-stable, so upgrades don't ask again.

**`--trust-root <dir>`** (opt-in, repeatable): neither CLI inherits folder trust across git roots,
so a new checkout or worktree shows a trust dialog, and that dialog silently blocks a spawned
agent. With a trust root, crew trusts every checkout under it in both CLIs, adds `claude`/`codex`
shell wrappers for new ones, and re-sweeps every 10 minutes (launchd). Only point it at code you trust.

> In Claude Code, `/advisor` on its own is a built-in command. Use `/crew:advisor`.

</details>

## How it works

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant A as Advisor (Claude Code · Opus)
    participant C as crew
    participant B as Builder (Codex · GPT)
    You->>A: /crew:advisor ship the billing migration
    A->>C: crew spawn --role builder --packet api.md
    Note over C: Jev picks the model.<br/>The model picks the CLI.
    C->>B: opens a herdr pane (or codex exec)
    A->>A: crew wait in the background, keeps working
    B->>B: investigates, implements, tests, commits
    B->>C: writes result.md, which its Stop hook settles
    C-->>A: the wait exits, so the session wakes
    A->>C: crew read api
    A->>You: reviewed and delivered
```

Five primitives, each built on something the hosts already do:

| Primitive | How crew does it |
|---|---|
| **Spawn** | `crew spawn` picks a model (pinned, routed, or the role default), and the model's provider picks the CLI. The child gets a packet (its assignment) and a result path. |
| **Wake** | The child writes `result.md` and its Stop hook settles it to the parent, which wakes the way its host does (table below). The parent's sweep is the backstop for a child whose hook never ran. |
| **Message** | `crew msg` writes to a file inbox (the source of truth). An armed wait reads it; an idle pane gets one pointer per unread batch, and a busy child hears after its next tool call. Connected Codex roots receive an active-turn steer or an immediate idle turn; other roots read via inbox, wait and Stop hooks. |
| **Amend** | Children treat messages as advice. `crew amend` changes a child's scope, authority or done-when by appending to its packet. |
| **Watch** | Each parent gets one detached watcher. Whenever no `crew wait` is running, it catches children stuck on a dialog or gone without a result, and results no hook reported. It exits when no child is live. |

| When the parent is… | …it wakes because |
|---|---|
| a Claude Code session | its background `crew wait` exits, and Claude Code re-invokes the session |
| a connected root Codex session | its owning Unix app server steers the active turn, or starts an immediate turn when idle |
| other root Codex sessions | foreground `crew wait` returns mail; the Stop hook hands over unread mail before finishing |
| an idle headless Crew run | resumes the recorded Codex, Claude background or OpenCode session to read its inbox |
| a console-owned Crew child | its own supervisor sends one pointer through its live native pipe; Claude waits until idle |
| an idle agent in a herdr pane | the same pointer is typed into the pane |
| a busy Crew child | a PostToolUse hook announces unread mail after its next tool call |

To enable direct Codex root mail, expose the **owning** app server over a local Unix socket,
then run `crew connect` inside that root. It discovers the managed default under `CODEX_HOME` or
an explicit listener; use `--socket /absolute/path/to/server.sock` for a custom endpoint. Crew verifies
that this exact thread is loaded and accepts direct input before recording the connection.
`CREW_CODEX_SOCKET=/absolute/path/to/server.sock` can also supply the endpoint to root tools.
The endpoint follows the parent address across hosts; a sender's server is never assumed to own its parent.

Active roots receive [`turn/steer`](https://learn.chatgpt.com/docs/app-server#steer-an-active-turn)
with the current turn ID. Idle loaded roots receive `turn/start`; no thread is resumed or taken over.
Mail stays in the inbox and the push carries only a pointer. A consumed batch is rechecked before
sending; uncertain acceptance is recorded before sending and cannot replay until that batch is read.
No automatic `codex queue` calls are used.

A desktop's private stdio server cannot be controlled externally. Starting another server alone
is insufficient: the desktop must connect to it. Without an exposed owning socket, or when a
root is unloaded, mail remains durable for `crew inbox`, foreground `crew wait` and the Stop hook.
Keep the advisor's turn alive while required children are working. See [Codex socket setup](docs/codex-steering.md)
for the supported CLI setup and the verified desktop configuration.

Retained headless teammates resume the same recorded host session for later mail and packet
amendments. Busy workers read through their hooks; concurrent resume requests serialize.
Console-owned teammates retain a live native pipe between assignments. Their supervisor watches
the run mailbox and preserves the same native session. A disconnected child requires an explicit
console Resume or `crew resume`; agent mail never reconnects it or repeats attempted input.
`crew resume <run>` explicitly restarts an exited headless session using its original model,
arguments and Crew environment. It requires recorded launch/session data. A stopped run
stays stopped; use a fresh spawn for new work. To continue through a fresh maker, write a
continuation packet naming the advisor checkpoint, previous packet/result paths, verified
state and remaining done-when, then run `crew spawn --role builder --packet continuation.md`.
Each spawn owns a new result and run ID; prior evidence remains attached to its original run.
The checkpoint carries continuity; the advisor still verifies the maker's evidence.

A failed host lookup is unknown, so the watcher retries without reporting a false exit or
closing a pane. Claude background sessions are addressed by immutable ID. Settlement claims
contain a durable parent notice, recovered after a crash with append-once inbox delivery.

## The team

The skills carry the doctrine; crew only moves work between hosts.

- **Advisor.** The technical lead and outcome owner. Works directly first, delegates cohesive work
  with a short packet (goal, decided vs. suggested, edit boundary, done-when with a proving
  command), and keeps one checkpoint per workstream. Review depth follows consequence.
- **Builder.** Owns investigation, implementation, tests, commits and browser checks of the affected journeys, end to end.
- **Checker.** A fresh-context review that *repairs* in-scope findings and reports the state after repair.
- **Child advisor.** The same judgment, scoped to the parent's outcome. It may delegate further and must settle its children before returning.
- **CoS (chief of staff).** Owns cross-advisor priorities, shared contracts, dependencies and
  integration. Delegates missions to retained advisors, who choose their own implementation,
  staffing and repairs. The CoS checks delivered evidence and the joins; it can make bounded
  integration repairs without taking over each advisor's work. Team size follows useful
  ownership and parallelism, with no mechanical cap.

CoS sends an [advisor mission](skills/advisor/references/handoffs.md#advisor-mission): outcome,
decision rights, interfaces/dependencies, acceptance and deliverables. Advisors send builders
and checkers bounded execution packets with concrete surfaces and checks. Both use `--packet`;
the mission delegates judgment rather than prescribing the advisor's internal workflow.

Every maker returns a `result.md` with `Status / Claims / Evidence / Files / Decisions / Remaining Risk`.
The first line under Status is `DONE`, `PASS`, `FAIL` or `BLOCKED: <reason>`. A kept teammate that
must end a turn mid-assignment writes `IN PROGRESS: <next step>`, which wakes no one.

## Commands

The advisor drives crew for you. By hand:

```sh
crew spawn --role builder --packet api.md --name api          # routed: the model picks the CLI
crew spawn --role checker --checks api --packet review.md        # its verdict on api's work teaches routing
crew spawn --role advisor --keep --name billing --packet p.md # a CoS teammate
crew wait                       # until a child settles, stalls or needs a dialog, or mail arrives
crew console                    # launch sessions, talk to roots, and inspect the whole team
crew dashboard                  # compatible entry to the same local console
crew msg billing "…"            # follow-up or answer (advice)
crew amend billing "…"          # scope, authority or done-when on the current assignment
crew accept billing <ref>       # exact submitted outcome; grade stays routing quality
crew assign billing --packet next.md # distinct outcome, same retained member and preserved history
crew grade api bad "missed the migration"                      # your verdict; routing learns from it
crew inbox · crew ls · crew read api · crew stop api
crew route --role builder --task "…"                           # where would this go?
crew router off                 # this session and its children (see Routing)
```

In Claude Code, run `crew wait` as a **background** command: its exit wakes the session. In Codex,
settlements, mail and dialog notices are pushed into your thread, so keep working or end your turn.

## Routing

`crew spawn` without `--model` asks the configured router with `route --file - --dry-run` and the
payload `{ role, task, harness: "native" }`, then reads `selected.model` and `selected.thinking`.
It uses [agent-router](https://github.com/nourhelmi/agent-router) by default, and any command that
follows that contract works. If no router is installed or it fails, spawn uses the role defaults.

### Your roster

The roster is the list of models you can run, per role, in preference order, with what each one
is for and what it costs you. It lives in `~/.config/crew/roster.json`, and `crew roster` shows it
with each model's track record. The `roster` skill (`/crew:roster`, `$roster`) builds one with you:
it asks what subscriptions you have and what you think of the models, drafts the entries, and tries
them on your real tasks with `crew route` until the picks look right.

```json
{ "models": [
  { "model": "codex/gpt-6.1-sol", "effort": "high", "roles": ["advisor", "builder"], "cost": 0.15,
    "about": "the workhorse",
    "use": "implementation whose approach is clear; lanes that execute a known plan",
    "avoid": "open product or architecture decisions" },
  { "model": "claude/claude-opus-5-5", "effort": "high", "roles": ["advisor", "builder"], "cost": 1,
    "use": "lanes whose hard part is deciding what to build; greenfield UX",
    "avoid": "work whose approach is already decided; review" }
] }
```

- **`cost`** runs from 0 to 1 and is the share of your limits one assignment burns. A small plan
  makes its models dearer. On near-ties the router picks the cheaper model.
- **`use`** and **`avoid`** are what the router judges fit on. Always say what a model is worse at:
  if every entry sounds good at everything, the router can't tell them apart.
- **Without a router**, each spawn takes the first model per role. **With
  [agent-router](https://github.com/nourhelmi/agent-router)**, run `agent-router roster use --file
  ~/.config/crew/roster.json` (or `agent-router init --roster …`) and it routes from the same file.

| Model id | Runs in |
|---|---|
| `claude/…`, `anthropic/…`, `claude-bridge/…`, `claude-*`, `opus`, `sonnet` | **Claude Code** |
| `codex/…`, `openai/…`, `openai-codex/…`, `gpt-*` | **Codex** |
| `opencode/<provider>/<model>`, e.g. `opencode/opencode-go/kimi-k3` | **OpenCode** (experimental) |

Efforts a CLI lacks are clamped to the nearest one it has (Claude Code has no `minimal`).

| To turn routing off… | Run | Applies to |
|---|---|---|
| inside a session | `/crew:router off` (Claude Code), `$router off` (Codex) | that session and every child it spawns |
| from a terminal, before launching | `crew router off` | every session started from that shell, until it exits |
| for one launch | `CREW_ROUTER=off claude` | that launch; beats every other setting |
| everywhere | `crew router off --global` | the config |

With routing off, spawns use the role `defaults`, and `--model` still pins.

### Routing learns

A maker's own DONE says little, so crew learns from reviewed verdicts instead:

- **A checker's verdict.** A checker spawned with `--checks <run>` adds `As found: HELD`, `FIXED` or
  `BROKEN` under its status, judging that run's work before its own repairs. HELD counts for that
  run's model in its role; FIXED and BROKEN count against it.
- **The parent's grade.** `crew grade <run> good|bad "<why>"` records the parent's verdict on any
  child, including checkers and child advisors. Agents grade only their own children; you can grade
  any run from a plain terminal. Grading a run again replaces the earlier grade.

Every outcome is appended to `~/.crew/outcomes.jsonl` and sent to the router's `outcomes record`.
agent-router keeps a per-model, per-role track record that fades with age and shifts task fit once
evidence builds up (`agent-router outcomes stats` shows it). The advisor skill does both steps as
part of normal review.

Retained members use `idle` after DONE; BLOCKED and FAIL keep their attention states.
A submitted result is not accepted automatically. `crew ls --json` and `crew read <run> --json`
show the current assignment, immutable submission refs and prior assignment history.
`crew accept <run> <submission-ref>` is parent-only and rejects stale refs after amendments,
drafts or replacement results. `crew grade` remains routing quality. Use `crew assign <run>
--packet <file>` for a distinct outcome and `crew amend` for a revision of the current outcome.
`crew read <run> --submission <ref>` reads historical submitted Markdown, including after
a later assignment replaces `result.md`. Idle retained names remain reserved until `crew stop`.


## Configuration

`~/.config/crew/config.json`:

```json
{
  "defaults": { "advisor": "claude-opus-5-5@high", "builder": "gpt-6.1-sol@high", "checker": "gpt-6.1-sol@xhigh" },
  "router":   { "enabled": true, "command": "agent-router", "timeoutMs": 90000 },
  "args":     { "claude": ["--permission-mode", "auto"], "codex": [] },
  "trust":    { "roots": [] }
}
```

- **`defaults`** are the per-role models used when routing is off or fails. A role you leave out
  falls back to your roster's first launchable model for it, then to the built-in default.
  The console's launch form starts on the host of `defaults.advisor`.
- **`args`** are appended to every child of that host. Codex children otherwise inherit your Codex
  config (approvals and sandbox). crew never adds bypass flags; put them here if you want them.
Legacy `capacity` config is ignored without changing the user's config. Routing selects models;
crew imposes no team-size or capacity limit.

<a id="dashboard"></a>

## Console

```sh
crew console
crew console --port 0          # choose an available port
```

Open the printed local URL (default `http://127.0.0.1:4317`). `crew dashboard` remains
a compatible entry point. Run it from an ordinary terminal or either desktop app; Herdr
is optional. The installed Codex and Claude CLIs supply authentication and model execution.

Launch a **CoS** for coordinated advisor-owned outcomes, or an **advisor** for a workstream
whose lead chooses how much to do directly. Select the project, host and model, then send
the task. The conversation stays with that root. Public assistant messages, tool activity,
supported approvals and questions appear alongside the team's delegation tree.

The page has two views of the same work:

- **Canvas.** You are on the left and every root is a lane flowing right into its leads and
  members. Links flow forward where an agent is working and back toward you where one is
  waiting. Selecting a root opens its conversation; selecting a member opens its output,
  mission, result and mail. "Only what needs me" folds lanes with nothing waiting.
- **Queue.** Every pending approval and question across all open roots, plus failed, blocked,
  stalled or disconnected members, in one list you clear in order. Requests are answered in
  place. `J` and `K` move through it. Accepting a submitted result stays the root's call, so
  results are not queued.

A project filter in the header narrows both views to one project. Faults and host-only waits
you will not act on can be dismissed: one at a time (`D` in the queue, or "Mark as seen" on
the agent), everything older than a day in one click, or a whole external stream with "Hide
this stream". Dismissals are console view state in `~/.crew/console/seen.json`; they change
no run, and a new fault on the same run is raised again. Pending approvals and questions
cannot be dismissed. The Sessions menu brings dismissed items and hidden streams back.

| Action | Codex root | Claude root |
| --- | --- | --- |
| Message while idle | Starts a turn | Starts a turn |
| Message while working | Steers the active turn | Queues the next input |
| Interrupt and send | Interrupts, then sends new input | Interrupts, then sends new input |
| Approvals and questions | Answer supported host requests | Answer supported host requests |
| Resume after disconnection | Uses the recorded owned thread | Uses the recorded owned session |

Delivery states distinguish queued, delivered, failed and uncertain input. A lost connection
does not mean the provider never received a message; ambiguous delivery is not automatically
replayed. Retrying a request uses its existing ID. Access defaults to the host's configuration.
Codex also supports an explicit workspace sandbox. Claude's permission modes do not provide
equivalent filesystem confinement, so its workspace option is unavailable. Full access is
an explicit choice on either host.

Each console root has its own supervisor and provider connection. Closing the browser or
restarting the web listener leaves those sessions running; reconnecting restores their
conversation and pending requests. Interrupt stops the root's turn and suspends automatic mail
wakes until you continue; its children can finish their work. Closing a session deliberately
stops the root and its Crew descendants, retaining their files and history. The console only
resumes identities it created and recorded.

Codex and Claude children launched by `crew spawn` from a console-owned root or managed child
also get their own supervisor and native pipe. Select a child to read its structured public stream,
allow or deny native approval requests, answer questions, interrupt, resume or stop it. The team
view collects pending requests with their exact run targets. Interrupting the root cannot cancel
a child's question; stopping a child retires its descendants. Provider activity, run lifecycle and
assignment submission/acceptance are separate states. Routing, packets, amendments and retained
assignment identities still follow the Crew CLI contract. Child launches preserve configured
host permissions and the root's explicit access policy; resumes reject changed host arguments.
Claude children cannot run under a Codex root's explicit workspace confinement policy.

```mermaid
flowchart LR
    U[You in the browser] --> W[Local web console]
    W --> S[Owned root supervisor]
    S <--> H[Codex or Claude root]
    H --> A[Advisor outcome owners]
    A --> B[Optional builders and checkers]
    W <--> C[Owned child supervisors]
    C <--> A
    C <--> B
    H --> F[(Plain files: events, missions, results)]
    A --> F
    B --> F
    F --> O[Read-only team observer]
    O --> W
```

Select any member to inspect public output, its mission or packet, result, accepted submission
and mail history. These reads never consume inboxes or settle runs. The tree shows delegation;
the CoS owns scheduling dependencies in its checkpoint. Raw team output stays in the browser
instead of being copied into the root's context.

Output renders prose, lists, tables and fenced code, with expandable tool calls and a raw view.
Expand a member to focus on its stream; scroll position and expanded tools survive live updates.
Crew-generated child input is labeled separately from your messages to the root.

Work started outside the console remains visible and **view-only**. Pre-existing background or
exec children have no console-owned pipe and need their original host for approvals. They are
never silently adopted. Routed OpenCode children retain their native OpenCode transport and
appear as unmanaged/view-only; console approvals are unavailable for that host. Closing the
root still stops those Crew descendants. External member output comes from recorded
native transcripts or captured exec output, with bounded recent history and explicit source
limitations. Hidden reasoning and injected harness context are omitted.

The listener binds only to `127.0.0.1`. Writes require an exact same-origin request and a
per-server capability; the browser cannot send arbitrary provider RPC, shell arguments or
environment settings. `CREW_HOME`, `CODEX_HOME`, and `CLAUDE_CONFIG_DIR` select local stores.

## Under the hood

- **State** is files: `~/.crew/runs/<id>/{meta.json, packet.md, result.md}` and
  `~/.crew/mail/<mailbox>/inbox.jsonl` with a read cursor. A child's hook and its parent's sweep
  race to report the same event; exclusive-create claim files pick one winner, and launchers merge
  into live metadata instead of overwriting it.
- **Identity:** crew children are their run id, Claude roots are `claude-<session id>`, and Codex
  roots are `codex-<thread id>`.
- **Sandboxes:** Codex's `workspace-write` keeps `.git` read-only, so spawn grants the checkout's git
  dir, `~/.crew` and `~/.advisor` as writable roots, and builders commit without an escalation. Claude children
  get the same dirs, plus crew's skills, via `--add-dir`.
- **herdr:** every call is pinned to the session the run was spawned in, and agents are addressed by
  pane. Children split *away* from their parent: the first takes the right side, and each later
  one subdivides the newest child pane, so the parent keeps its column. Parallel spawns are
  serialized. Panes are named `role · name`, and finished children close their own pane.
- **Native subagents:** a Claude Code subagent can only run opus, sonnet, haiku or fable, and it
  inherits its parent's model by default. So inside a crew run, crew's hook refuses native
  subagents except the read-only `Explore` and `Plan`, and work goes through `crew spawn`, where it
  is routed and graded. In the first sweep, Opus child advisors had run 60 native makers,
  every one on Opus. Codex children, whose native agents inherit Sol, are asked but not forced.
  To keep Claude's native subagents off Opus everywhere, set `CLAUDE_CODE_SUBAGENT_MODEL=sonnet` and
  `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` in the `env` of `~/.claude/settings.json`. The variable
  alone misses `Explore` and `Plan`, which pin `inherit`.
- **Dialogs:** a child stuck on an approval, question or trust dialog wakes its parent with a
  `waiting` notice that says where to answer it.
- **Background tasks:** in Claude Code, children show up as a background task only while the
  parent holds `crew wait` as a background Bash command. `crew spawn` (and every `crew wait` that
  returns with children still live) says so and names them whenever nothing is waiting.
- **Compaction:** Claude Code and Codex keep a summary, not what a session read from files, so an
  advisor loses its workflow (a `/crew:cos` session keeps only a pointer to it) and a child its
  brief. On `SessionStart` with source `compact`, crew sends an advisor back to its skill and
  checkpoint, and a child back to its brief and packet, before the next prompt.
- **Prompt cache:** a parent idle past its cache's life pays to rewrite its whole context on wake
  (Claude Code keeps 1-hour entries; OpenAI's current models, 30 minutes). A read refreshes the
  timer, so a Claude root in `crew wait` stays warm through the wait's 30-minute timeout, and the
  watcher nudges any other idle parent just before expiry. It stops after a few hours of quiet,
  when one cold rewrite becomes cheaper than more nudges.
- **Codex's background server** keeps the working directory of whichever process started it, and a
  deleted worktree there breaks every Codex session. Spawn starts it from your home directory
  first. To recover by hand: `cd ~ && codex app-server daemon restart`.

## Battle-tested

crew's first real workout was a CoS team sweeping the test suite of a 180-workspace TypeScript
monorepo: 13 agent runs across both CLIs, 9 pull requests, every test deletion backed by a mutation
check. It also exposed exactly where the glue was weak: launch races, stale message replays, a
Codex root nobody was sweeping for, and five concurrent Opus sessions draining one 5-hour window.
Each became a fix and a test.

Verified end to end on Claude Code 2.1 and Codex 0.157:

- Claude ↔ Codex spawns in every direction, through herdr panes, `claude --bg` and `codex exec`
- a Codex root in herdr: spawn, push wakes, a `waiting` notice from the watcher, settle
- native background wake in Claude Code, and historical `codex queue` idle-thread wakes
  (automatic queue writes were removed in 0.11.1 after stale root notifications were observed)
- a busy child picking up a packet amendment mid-turn, in both CLIs
- a kept CoS teammate taking a second assignment

## FAQ

<details>
<summary><b>Why not just use subagents?</b></summary>

Native subagents are useful for read-only lookups. Makers, checkers and advisor outcome owners
go through `crew spawn` so routing, durable results, retained assignments and cross-host mail
work consistently. An advisor can also implement and verify work directly when delegation
would add overhead.
</details>

<details>
<summary><b>Do I need herdr, Jev or agent-router?</b></summary>

No. Console-owned Codex and Claude children use managed native pipes. Outside the console and
herdr, children run as `claude --bg` sessions and `codex exec` runs. Without a router, spawn uses
the role defaults in your config, and `--model` always pins.
</details>

<details>
<summary><b>Does crew bypass permissions or sandboxes?</b></summary>

Normal launches inherit the configured permissions. The console's **Full access** option is
an explicit bypass choice; it is never the default. The installer pre-approves outside-sandbox
requests for its own `crew` command in Codex, and the git dir,
`~/.crew` and `~/.advisor` as writable roots for children. The installer grants shared state and
checkpoint directories to roots too. An approval rule does not unsandbox an ordinary tool call;
Unix socket IPC still requires the host's permitted outside-sandbox path or user-selected Full access.
</details>

<details>
<summary><b>What does it cost?</b></summary>

Nothing beyond the subscriptions you already have. crew makes no model calls of its own; the
optional router makes one small Jev call per routed spawn. Mind your rate-limit windows when you
run many lanes at once.
</details>

<details>
<summary><b>What about OpenCode or other agent CLIs?</b></summary>

The design is host-agnostic. User entry points are [Agent Skills](https://agentskills.io), which
any compatible host loads, and a new host needs three things: a way to spawn with a first prompt, a
turn-end hook, and a way to wake an idle session. Contributions welcome.
</details>

## Limitations

- A message from Codex to an *idle* Claude session outside herdr waits for that session's next
  `crew wait` or turn. Claude Code "channels" could push it, but they're a research preview.
- A `codex exec` child can't take mail mid-run. Use herdr, or `--keep`, for anything you'll talk to.
- Hooks are the fast path and the parent's sweep is the backstop. Disable both and nothing settles.
- **OpenCode is experimental.** The installer adds crew's plugin (`opencode/crew.js`, standing in
  for the hooks), the skills, and `/advisor` `/cos` `/roster` `/router` commands. It's unit-tested,
  and the plugin loads in OpenCode 1.14, but no model turn has run through it end to end yet.
  OpenCode's TUI serves no port, so the plugin wakes its own session when crew mail lands.
- Native background Claude children run with `--permission-mode auto` by default. A model without
  auto mode (Haiku, in testing) asks instead. Managed console children preserve configured access
  and put supported requests in the web queue. Each pending prompt reaches the parent as a
  `waiting` notice naming where to answer it.

## Contributing

```sh
npm install        # typescript, for the typecheck only
npm test && npm run typecheck && npm run eval
node scripts/install.ts   # after changing skills or hooks, bump `version` in both plugin manifests first
```

`npm run eval` checks behavioral scorers against fixtures and runs in CI. The opt-in
`npm run eval:live` exercises real CoS/advisor workflows in isolated temporary homes;
see [behavior evals](evals/README.md) for setup, evidence and proof boundaries.
Use `--surface console-api` to exercise a real two-turn advisor session through the
console's HTTP/SSE interface. Browser interaction checks remain separate from API proof.

[AGENTS.md](AGENTS.md) lists the invariants: zero runtime dependencies, tests that never touch
your real Claude, Codex or herdr state, and user entry points as skills rather than host-specific
commands.

## License

[MIT](LICENSE) © Nour Helmi
