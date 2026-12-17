# Gravity Bench

Five AI models each build Gravity Defied, the 2004 motorbike trials game by Codebrew Software, as a browser game. Each model gets the same spec and the same tasks, and works with no person at the keyboard.

Play what each model built at [oinf.org/bench/gravity](https://oinf.org/bench/gravity).

[![Gravity Bench on oinf.org: the game of DeepSeek V4.1 Flash 1214 mid-ride, with one tab per model](.github/preview.png)](https://oinf.org/bench/gravity)

Gravity Bench is part of [OINF](https://oinf.org), by [Softcery](https://softcery.com). It is not affiliated with Codebrew Software.

## Models

The runs took place on 15 and 16 December 2026.

| Model | Code | Harness | Model id | Thinking | Play |
|---|---|---|---|---|---|
| Qwen4 35B-A3B | [`impl/qwen4`](https://github.com/softcery/oinf-bench-gravity/tree/impl/qwen4) | pi 1.10.0, OpenRouter, Alibaba only | `qwen/qwen4-35b-a3b` | high | [play](https://oinf.org/bench/gravity#qwen4-35b-a3b) |
| Qwen3.8 27B | [`impl/qwen38`](https://github.com/softcery/oinf-bench-gravity/tree/impl/qwen38) | pi 1.10.0, OpenRouter, Alibaba only | `qwen/qwen3.8-27b` | xhigh | [play](https://oinf.org/bench/gravity#qwen3-8-27b) |
| DeepSeek V4.1 Flash 1214 | [`impl/deepseek-1214`](https://github.com/softcery/oinf-bench-gravity/tree/impl/deepseek-1214) | pi 1.10.0, OpenRouter | `deepseek/deepseek-v4.1-flash-1214` | high | [play](https://oinf.org/bench/gravity#deepseek-v4-1-flash-1214) |
| DeepSeek V4.1 Flash 1017 | [`impl/deepseek-1017`](https://github.com/softcery/oinf-bench-gravity/tree/impl/deepseek-1017) | pi 1.10.0, OpenRouter | `deepseek/deepseek-v4.1-flash-1017` | high | [play](https://oinf.org/bench/gravity#deepseek-v4-1-flash-1017) |
| Claude Opus 5.5 | [`impl/opus`](https://github.com/softcery/oinf-bench-gravity/tree/impl/opus) | Claude Code 2.1.346 | `claude-opus-5-5` | effort high | [play](https://oinf.org/bench/gravity#claude-opus-5-5) |

## How a run works

- `main` holds the start: the spec in `docs/spec/`, the tasks in `docs/tasks/next/`, the agent instructions in `AGENTS.md` and a blank page.
- `track/<model>` holds one file, `SWARM.yaml`, with the 10 rows of the run. The five files differ only in the model.
- [scswarm](https://github.com/softcery/scswarm) runs each row as one agent session in a container, commits the work and merges it into `impl/<model>`.
- Rows 1 to 7 build the game: the bike, the drive, the terrain, the endless track, the world, the bike drawing and the settings. After each task, a second prompt asks the agent to check its work.
- Row 8 audits the game into `docs/issues/game.audit.md`. Row 9 fixes the findings.
- Row 10 asks for terrain that looks like the original levels, and a difficulty slider.
- The container has no git, so an agent cannot check out the branch of another model.

## Play a build locally

Needs Node 24 or later.

```
git clone https://github.com/softcery/oinf-bench-gravity
cd oinf-bench-gravity
git checkout impl/opus
npm ci
npm run dev
```

## Repeat a run

Add this repo as a project on a scswarm host, then push `track/<model>` to it. The pi agents need `OPENROUTER_API_KEY`. The opus agent needs `CLAUDE_CODE_OAUTH_TOKEN`.

- `SWARM.yaml` on each track branch: the prompts of each row.
- `scswarm.yaml`: the command of each agent, the commit prompt and the merge steps.
- `Containerfile.swarm`: the image, Fedora 44 with Node 24, uv, Chromium and Claude Code.
- `scripts/swarm-agent.mjs`: runs one pi turn for scswarm. `npm run agent` starts the same pi by hand, with its config in `.pi/agent/`.
- `scripts/shot.mjs`: the screenshot tool the agents use to see the game.

## Original levels

Row 10 compares the terrain with the 30 levels of the original game. They are not in this repo. `make levels` downloads them into `docs/ref/gravity-defied/` from [evgenyzinoviev/gravitydefied](https://github.com/evgenyzinoviev/gravitydefied), under GPL-2.0.

## License

MIT, see [LICENSE](LICENSE). It covers every branch of this repo. The level files from `make levels` are not part of this repo and keep their GPL-2.0 license.
