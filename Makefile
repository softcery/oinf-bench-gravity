.PHONY: lint test rides

# comment budget + slop scan, document schema, then code lint, format and types. --strict fails warnings.
lint:
	python3 scripts/comment-budget.py
	uv run --with pyyaml python scripts/doc-lint.py
	npm run --silent lint

# headless physics runs
test:
	npm run --silent test

# ride values of tracks.rationale tests; takes minutes
rides:
	node test/tracks.rides.ts
