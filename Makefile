.PHONY: lint test

# comment budget + slop scan, document schema, then code lint, format and types. --strict fails warnings.
lint:
	python3 scripts/comment-budget.py
	uv run --with pyyaml python scripts/doc-lint.py
	npm run --silent lint

# headless physics, track and browser checks.
test:
	node scripts/verify-physics.mjs
	node scripts/verify-tracks.mjs
	node scripts/verify-browser.mjs
