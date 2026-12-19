.PHONY: lint levels test

# headless acceptance: physics rest sag, drop and roll; track determinism, growth and solo passes;
# render pose, camera and draw calls on a stub context
test:
	node scripts/physics-check.mjs
	node scripts/tracks-check.mjs
	node scripts/render-check.mjs

# comment budget + slop scan, document schema, then code lint, format and types. --strict fails warnings.
lint:
	python3 scripts/comment-budget.py
	uv run --with pyyaml python scripts/doc-lint.py
	npm run --silent lint

# the levels of the original game into docs/ref/gravity-defied, not in git
levels:
	node scripts/gravity-defied-levels.mjs
