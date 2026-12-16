# Gravity Defied, web

A browser motorbike trials game in the spirit of Gravity Defied (Codebrew, 2004). TypeScript, Vite, Canvas 2D.

The spec is in `docs/spec/`: `architecture`, `physics`, `game`, `tracks`, `render`. Work follows the template flow below.

From the Softcery agentic coding template. Each harness gets `AGENTS.md` as its only project instructions.

## pi harness
- Set `OPENROUTER_API_KEY`, then run `npm run agent -- [pi args]`. It starts pi 1.10.0 from `node_modules`.
- pi uses `.pi/agent` as its config directory and does not read `~/.pi`. Sessions, auth and caches stay in `.pi/agent`, ignored by git.
- The script appends `AGENTS.md` of this folder to the system prompt and loads no other context file.
- `.pi/agent/settings.json`: provider OpenRouter, tools grep, find and ls, and `.claude/commands` as `/design`, `/execute`, `/audit`, `/ref`, `/deslop`. The swarm agent sets the model and the thinking level.
- `.pi/agent/models.json`: the DeepSeek V4.1 Flash 1214 entry, and Alibaba-only routing for the Qwen models, with no fallback.

## Swarm
- `scswarm` runs the tracks of this repo with no person at the keyboard. One track per model, `track/<model>`, writes `impl/<model>`. Each row is one agent session of that model.
- `scswarm.yaml`: one agent per model (`qwen4`, `qwen38`, `deepseek-1214`, `deepseek-1017` on pi, `opus` on Claude Code), the commit prompt, the step timeouts and the merge steps.
- `scripts/swarm-agent.mjs`: runs one pi turn in JSON mode and prints `session_id` and `result`, as scswarm reads them.
- `Containerfile.swarm`: Fedora 44 with Node 24, uv, Chromium and Claude Code. A slot runs `npm ci` before its first turn. The image has no git, so an agent cannot read the branches of another model.
- `scripts/shot.mjs`: starts the Vite dev server, opens the game in the Chromium of the image with playwright-core, holds keys and saves a PNG. It exits 1 on a page error.

## Structure
```
- README.md
- AGENTS.md            project instructions
- Makefile
- index.html           the game page
- package.json
- tsconfig.json
- biome.json
- scswarm.yaml
- Containerfile.swarm
- src
    - inputs.ts        physical inputs
    - physics.ts       physics layer and the run-in
    - tracks.ts        tracks layer
    - render.ts        render layer
    - shell.ts         shell layer
- scripts
    - shot.mjs         screenshot tool
    - physics-check.ts
    - physics-sweep.ts
    - tracks-check.ts
    - tracks-sweep.ts
    - render-check.mjs
    - bike-check.mjs
    - game-check.mjs
    - comment-budget.py
    - doc-lint.py
    - swarm-agent.mjs
- .claude
    - settings.json
    - commands/
        - design.md
        - execute.md
        - audit.md
        - ref.md
        - deslop.md
- docs
    - README.md
    - issues/
    - spec/
        - architecture.yaml
        - physics.yaml
        - tracks.yaml
        - render.yaml
        - game.yaml
        - documentation.yaml
        - <domain>.rationale.yaml
        - _example-api.yaml
        - _example-returns.yaml
    - tasks/
        - README.md
        - _example.yaml
        - backlog/
        - next/
        - progress/
        - done/
```

## Flow
1. `/design` a task with the user. Save it into `docs/tasks/next/`.
2. `/execute` the task. Move it into `docs/tasks/progress/`.
3. `/audit` the work. Write the findings into the same task file.
4. Fix small findings in the same session. For a large finding, open a new task.
5. Move the task into `docs/tasks/done/`.

Split a large task into phases in one file, or into several files linked by `after`.

## Documents
- One YAML file per domain. Eight keys: domain, purpose, scope, design, rules, limits, issues, references.
- `docs/spec/` holds one system document per domain, product and technical alike. The architecture and the documentation rules are domains too.
- `docs/spec/<domain>.rationale.yaml` holds the idea, invariants and decisions of a domain, each decision with its rejected options.
- `docs/issues/` holds free markdown: `.rfc.md`, `.audit.md`, `.issue.md`.
- One YAML file per task. Eleven keys, `docs/tasks/_example.yaml` gives the order.
- `docs/spec/documentation.yaml` states the schema and the rules.
- A rule has no id. Another document states the rule in its own words.

## Lint
- `make lint` runs `scripts/comment-budget.py` and `scripts/doc-lint.py`.
- Comment budget: file warn 15 %, fail 20 % of characters. Blocks warn over 2 lines, fail over 4. Tree warn 13 %, fail 15 %. Covers py, ts, tsx, js, jsx, rs and md.
- Document lint: schema, key order, sentence length, banned modals, citation keys, rationale keys, repeated YAML keys.
- `--strict` fails on a warning. The repository ships no pre-commit hook. Add one that runs `make lint`.
- `/deslop` rewrites docs to the style. Facts, numbers, sources and code stay unchanged.

## Notes
- After `/audit`, ask the model whether it reviewed the whole scope. It stops early.
- A large task needs several `/execute` and `/audit` sessions.
- Two agents on one repo need separate branches or separate worktrees.
