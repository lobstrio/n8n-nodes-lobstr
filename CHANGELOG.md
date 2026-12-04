# Changelog

## 1.0.0

A new node for lobstr.io's API v2, which replaces the nodes of 0.1.x (Lobstr and Lobstr Trigger) and their credential. Workflows that use them show them as unknown nodes after the update: rebuild them with the **lobstr.io** node, or stay on 0.1.3.

- Run any operation of the catalog: one page, or every page by following `next`. Get an operation's options and record fields, search the catalog, get the balance, send feedback.
- Options as fields generated from each operation's contract, or as JSON. A **Run** node shows its operation under its name on the canvas.
- Waits on `429 concurrency_limit` for `retry_after` (60 seconds at most), with one `Idempotency-Key` per call.
- Usable as a tool by n8n's AI Agent.
- Published from GitHub Actions with an npm provenance statement.
