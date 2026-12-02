
# Project engineering guidelines

## Architecture
- Use feature-based modular architecture.
- Keep business logic separate from UI components.
- Keep external API integrations behind provider adapters.
- Separate data fetching, transformation and presentation.
- Avoid circular dependencies.
- Keep solutions simple and avoid premature abstractions.

## Code consistency
- Inspect existing implementations before writing new code.
- Reuse existing utilities, types, hooks and components.
- Do not introduce alternative patterns for solved problems.
- Do not use any without explicit justification.
- Validate external data at system boundaries.
- Avoid unnecessary dependencies and code duplication.

## UI and design
- Use shared design tokens for colors, spacing and typography.
- Reuse existing UI components before creating new ones.
- Maintain consistent loading, error and empty states.
- Do not introduce hardcoded colors or arbitrary spacing.
- Maintain accessibility and responsive layouts.

## Quality assurance
- Run lint, typecheck and tests after implementation.
- Test core business logic and provider integrations.
- Mock external AI providers in automated tests.
- Never expose API keys to the frontend.

## Development workflow
- Review relevant existing code before making changes.
- Prefer small, focused changes.
- Do not refactor unrelated functionality.
- Document significant architectural decisions.
- Use Context7 when working with unfamiliar libraries or version-specific APIs.
- Before implementing functionality, search the existing codebase for similar implementations and reuse established architectural patterns.