.PHONY: lint levels test

# headless physics acceptance: rest sag, the 0.5 m drop, the roll from 5 m/s
test:
	node scripts/physics-check.mjs

# comment budget + slop scan, document schema, then code lint, format and types. --strict fails warnings.
lint:
	python3 scripts/comment-budget.py
	uv run --with pyyaml python scripts/doc-lint.py
	npm run --silent lint

# the levels of the original game into docs/ref/gravity-defied, not in git
levels:
	node scripts/gravity-defied-levels.mjs
