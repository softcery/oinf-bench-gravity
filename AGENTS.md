# Project

This repository builds a browser motorbike trials game in the spirit of Gravity Defied (Codebrew, 2004). The player rides a sprung bike over angular line tracks, with gas, brake and lean.

- Stack: TypeScript, Vite, Canvas 2D, no runtime dependencies. Node runs the `.ts` sources directly for headless runs.
- Screenshots: `node scripts/shot.mjs OUT.png [waitMs] [Key:holdMs ...]`, then read the PNG.
- Lint: `make lint`.
- Spec: `docs/spec/`. Start with `architecture.yaml`. `documentation.yaml` gives the rules for docs and tasks.
- Tasks: `docs/tasks/`. `docs/tasks/README.md` gives the procedure.
- No person plays the game or reads the replies. Confirm each behaviour in headless runs and screenshots.
