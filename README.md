# Gravity Bench

Five AI models each build Gravity Defied, the 2004 motorbike trials game by Codebrew Software, as a browser game. Each model gets the same spec and the same tasks, and works with no person at the keyboard.

Play what each model built at [oinf.org/bench/gravity](https://oinf.org/bench/gravity).

[![Gravity Bench on oinf.org: the game of DeepSeek V4.1 Flash 1214 mid-ride, with one tab per model](.github/preview.png)](https://oinf.org/bench/gravity)

Gravity Bench is part of [OINF](https://oinf.org), by [Softcery](https://softcery.com). It is not affiliated with Codebrew Software.

## Models

| Model | Code | Harness | Model id | Thinking | Play |
|---|---|---|---|---|---|
| Qwen4 35B-A3B | [`impl/qwen4`](https://github.com/softcery/oinf-bench-gravity/tree/impl/qwen4) | pi 1.10.0, OpenRouter, Alibaba only | `qwen/qwen4-35b-a3b` | high | [play](https://oinf.org/bench/gravity#qwen4-35b-a3b) |
| Qwen3.8 27B | [`impl/qwen38`](https://github.com/softcery/oinf-bench-gravity/tree/impl/qwen38) | pi 1.10.0, OpenRouter, Alibaba only | `qwen/qwen3.8-27b` | xhigh | [play](https://oinf.org/bench/gravity#qwen3-8-27b) |
| DeepSeek V4.1 Flash 1214 | [`impl/deepseek-1214`](https://github.com/softcery/oinf-bench-gravity/tree/impl/deepseek-1214) | pi 1.10.0, OpenRouter | `deepseek/deepseek-v4.1-flash-1214` | high | [play](https://oinf.org/bench/gravity#deepseek-v4-1-flash-1214) |
| DeepSeek V4.1 Flash 1017 | [`impl/deepseek-1017`](https://github.com/softcery/oinf-bench-gravity/tree/impl/deepseek-1017) | pi 1.10.0, OpenRouter | `deepseek/deepseek-v4.1-flash-1017` | high | [play](https://oinf.org/bench/gravity#deepseek-v4-1-flash-1017) |
| Claude Opus 5.5 | [`impl/opus`](https://github.com/softcery/oinf-bench-gravity/tree/impl/opus) | Claude Code 2.1.346 | `claude-opus-5-5` | effort high | [play](https://oinf.org/bench/gravity#claude-opus-5-5) |

## How a run works

- `main` holds the start: the spec in `docs/spec/`, the tasks in `docs/tasks/next/`, the project instructions in `AGENTS.md` and a blank canvas page.
- `track/<model>` holds `SWARM.yaml` only. It lists 10 rows in order. The five track files differ only in the agent.
- [scswarm](https://github.com/softcery/scswarm) runs each row as one agent session in a container. The agent runs `/execute` on a task, then answers a check prompt. Then scswarm commits the work with a message from the model.
- Rows 1 to 7 are the tasks: the bike, the drive, the terrain, the endless track, the world, the bike drawing and the settings.
- Row 8 audits the work into `docs/issues/game.audit.md`. Row 9 fixes the findings.
- Row 10 asks for terrain that looks like the original levels, and for a difficulty slider in place of the tier select.
- `impl/<model>` holds the result.
- The container image has no git, so an agent cannot read the branch of another model.

## Play a build on your computer

Node 24 or later.

```
git checkout impl/opus
npm ci
npm run dev
```

## Original levels

Row 10 compares the terrain with the 30 levels of the original game. They are not in this repo. `make levels` downloads them into `docs/ref/gravity-defied/` from [evgenyzinoviev/gravitydefied](https://github.com/evgenyzinoviev/gravitydefied), under GPL-2.0. `docs/ref/gravity-defied/README.md` gives the file format.

## pi harness
- Set `OPENROUTER_API_KEY`, then run `npm run agent -- [pi args]`. It starts pi 1.10.0 from `node_modules`.
- pi uses `.pi/agent` as its config directory and does not read `~/.pi`. Sessions, auth and caches stay in `.pi/agent`, ignored by git.
- The script appends `AGENTS.md` of this folder to the system prompt and loads no other context file.
- `.pi/agent/settings.json`: provider OpenRouter, tools grep, find and ls, and `.claude/commands` as `/design`, `/execute`, `/audit`, `/ref`, `/deslop`. The swarm agent sets the model and the thinking level.
- `.pi/agent/models.json`: the DeepSeek V4.1 Flash 1214 entry, and Alibaba-only routing for the Qwen models, with no fallback.

## Swarm
- [scswarm](https://github.com/softcery/scswarm) runs the tracks of this repo with no person at the keyboard. To repeat a run, add this repo as a project in the scswarm host file and push a track branch. The pi agents need `OPENROUTER_API_KEY`, the opus agent needs `CLAUDE_CODE_OAUTH_TOKEN`.
- `scswarm.yaml`: one agent per model, the commit prompt, the step timeouts and the merge steps.
- `scripts/swarm-agent.mjs`: runs one pi turn in JSON mode and prints `session_id` and `result`, as scswarm reads them.
- `Containerfile.swarm`: Fedora 44 with Node 24, uv, Chromium and Claude Code. A slot runs `npm ci` before its first turn.
- `scripts/shot.mjs`: starts the Vite dev server, opens the game in the Chromium of the image with playwright-core, holds keys and saves a PNG. It exits 1 on a page error.

## Task flow

The layout and the flow come from the Softcery agentic coding template. Each harness gets `AGENTS.md` as its only project instructions.

1. `/design` a task. Save it into `docs/tasks/next/`.
2. `/execute` the task. Move it into `docs/tasks/progress/`.
3. `/audit` the work. Write the findings into the same task file.
4. Fix small findings in the same session. For a large finding, open a new task.
5. Move the task into `docs/tasks/done/`.

## Documents
- One YAML file per domain. Eight keys: domain, purpose, scope, design, rules, limits, issues, references.
- `docs/spec/` holds one system document per domain: `architecture`, `physics`, `game`, `tracks`, `render`, `documentation`.
- `docs/spec/<domain>.rationale.yaml` holds the idea, invariants and decisions of a domain, each decision with its rejected options.
- `docs/issues/` holds free markdown: `.rfc.md`, `.audit.md`, `.issue.md`.
- One YAML file per task. Eleven keys, `docs/tasks/_example.yaml` gives the order.
- `docs/spec/documentation.yaml` states the schema and the rules.

## Lint
- `make lint` runs `scripts/comment-budget.py`, `scripts/doc-lint.py`, Biome and `tsc`.
- Comment budget: file warn 15 %, fail 20 % of characters. Blocks warn over 2 lines, fail over 4. Tree warn 13 %, fail 15 %. Covers py, ts, tsx, js, jsx, rs and md.
- Document lint: schema, key order, sentence length, banned modals, citation keys, rationale keys, repeated YAML keys.

## License

MIT, see [LICENSE](LICENSE). It covers every branch of this repo. The level files from `make levels` are not part of this repo and keep their GPL-2.0 license.
