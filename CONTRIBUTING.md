# Contributing

## Set up

Follow **Develop** in the [README](README.md). `pnpm demo` gives you a clinic with data to work against.

## Before you open a pull request

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e
```

- Add a test for behaviour you change. API tests use a real database (`clinic_test`), not mocks.
- Database changes need a Prisma migration (`pnpm --filter api exec prisma migrate dev`). A new table that holds clinic data needs a `tenant_id` and a row-level security policy; copy an existing migration.
- For a change to the assistant, also run `pnpm --filter api eval` and include the score before and after. If you change a scoring rule, raise `EVALUATOR_VERSION` and score saved results with both versions.
- Update [Environment variables](docs/ENVIRONMENT_VARIABLES.md) and the `.env.example` files if you add a setting.

## Rules that are not up for negotiation

- **No real patient data**, anywhere: tests, screenshots, issues or commits. Use `.example` email addresses and numbers from +1 202 555 0100 to 0199.
- **The assistant never gives medical advice.** Emergency handling, the confirmation step and the output check stay in code, not only in the prompt.
- **IDs come from the server.** A tool must not accept a clinic or patient ID from the model.
- **No secrets in Git.** Keys belong in `.env` files, which are ignored.

Keep pull requests to one topic. For something large, open an issue first.
