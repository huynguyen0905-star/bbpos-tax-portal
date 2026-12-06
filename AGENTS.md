# Working on this extracted package

This is a source-only extraction of the BBPOS tax portal connector. Read README.md,
docs/integration.md and docs/extraction-notes.md before changing behavior.

- Never add live credentials, cookies, tokens, certificates, taxpayer identities,
  invoices, database dumps, production logs or private deployment configuration.
- Use explicitly synthetic fixtures only. The source upstream history is excluded.
- Run npm run build, npm test and npm run privacy:check before committing.
- Tests must remain offline. A live portal login or synchronization is a separate,
  explicitly configured operation performed by the host application.
- integrations/ contains non-buildable references, not an application server.
- Keep external dependencies pinned by package-lock.json. Do not add a backend,
  hosted service or deployment to this package without a separate task.
- Preserve original ownership. No public redistribution license is granted here.
