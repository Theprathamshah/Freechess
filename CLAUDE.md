# Freechess

## Code graph (graphify)

A knowledge graph of `src/` lives in `src/graphify-out/`, not in the repo root,
so always pass its path when querying from the root:

```
graphify query "<question>" --graph src/graphify-out/graph.json
graphify explain "<symbol>" --graph src/graphify-out/graph.json
```

- Use it for questions that span files; use plain search for simple lookups.
- Overview: `src/graphify-out/GRAPH_REPORT.md`
- Refresh after code changes: `graphify update src` (no LLM needed)
- If the graph is missing (e.g. a fresh clone), search the code directly.

## Design docs

- `high_level_design.md`
- `low_level_design.md`
