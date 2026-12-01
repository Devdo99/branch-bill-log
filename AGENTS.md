# Project architecture rules

- Keep cashier invoice drafts in browser IndexedDB, scoped to the verified user and branch; stable invoice IDs make retries idempotent.
- Use cached cashier identity only as an offline UI fallback after server verification; backend row-level permissions remain authoritative.