.PHONY: lint check browser-check

# comment budget + slop scan, document schema, then code lint, format and types. --strict fails warnings.
lint:
	python3 scripts/comment-budget.py
	uv run --with pyyaml python scripts/doc-lint.py
	npm run --silent lint

# headless acceptance checks, no build step.
check:
	node scripts/physics-check.ts
	node scripts/tracks-check.ts

# browser acceptance checks, kept apart from the fast check because render-check runs near twelve minutes.
browser-check:
	node scripts/game-check.mjs
	node scripts/bike-check.mjs
	node scripts/render-check.mjs
