# AGENTS

Rules for working on this repository:

- Use no frameworks and no runtime dependencies. The extension stays plain ES modules with no build step.
- Never use `innerHTML` or `eval`.
- Keep existing storage data readable. Add migrations whenever a schema changes.
- Do not add permissions or third-party services without asking the user first.
- Keep diffs small and focused.
- Finish and commit each phase before starting the next.
- Never claim something works in Firefox unless the user has tested it in Firefox.

## Working agreement

- Run `npm test` after every phase. Run `npm run lint` when web-ext is available in Termux; if it is not, record that in `PROGRESS.md`.
- Write tests first when a phase asks for bug fixes.
- Never delete or weaken a test to make it pass.
- Record unapproved permission, service, and `data_collection_permissions` changes in `PROGRESS.md` and wait for approval instead of applying them.
