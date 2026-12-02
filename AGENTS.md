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

## Code quality enforcement

- Run `npm run check` after completing an implementation.
- Resolve all newly introduced linting and TypeScript errors.
- Follow the configured Prettier formatting rules.
- Follow Dependency Cruiser architectural constraints.
- Investigate unused files, exports and dependencies reported
  by Knip.
- Do not suppress quality checks to make an implementation pass.
- Do not modify ESLint, TypeScript, Knip or Dependency Cruiser
  configurations merely to bypass existing restrictions.
- Do not use eslint-disable, @ts-ignore or @ts-nocheck without
  explicit justification.
- Do not delete code based solely on static analysis results
  without verifying its usage.
- Report unresolved quality issues before completing a task.

## Implementation consistency

- Inspect the existing codebase before implementing solutions.
- Reuse established patterns, utilities and abstractions.
- Do not create alternative implementations of existing features.
- Avoid premature abstractions and unnecessary wrapper functions.
- Avoid speculative functionality outside the requested scope.
- Do not introduce dependencies without a concrete justification.
- Prefer readable, predictable and testable implementations.
- Preserve existing public contracts unless a change is required.
- Keep changes focused on the requested task.

# UI and Design System

## Core principles

- Ant Design is the primary UI component library.
- Maintain a professional, clean and consistent SaaS dashboard.
- Prioritize usability, information density and readability.
- Inspect existing pages and components before implementing UI.
- Do not introduce alternative UI libraries without approval.
- Do not recreate functionality already provided by Ant Design.

## Theme and styling

- Use the centralized Ant Design ConfigProvider configuration.
- Treat theme tokens as the single source of truth for styling.
- Use Ant Design's theme.useToken() when accessing theme values
  inside custom components.
- Prefer global and component-level theme tokens over CSS overrides.
- Never hardcode colors, font sizes, shadows or border radii
  when corresponding theme tokens exist.
- Do not override internal Ant Design CSS selectors unnecessarily.
- Avoid !important declarations.
- Use CSS Modules for custom styles where necessary.
- Use inline styles only for dynamic styling or simple layout values.
- Maintain a consistent 4px-based spacing scale.

## Component usage

- Prefer native Ant Design components over custom implementations.
- Use @ant-design/icons as the primary icon library.
- Use Flex, Space, Row and Col for layouts where appropriate.
- Use Typography for text and headings.
- Use Form for form state, validation and error presentation.
- Use Table for structured tabular data.
- Use Statistic for numerical metrics.
- Use Card for logically grouped content.
- Use Alert for contextual warnings and errors.
- Use Skeleton and Spin for loading states.
- Use Empty for empty states.
- Use Result for operation outcomes.
- Use Tag and Badge for meaningful statuses.
- Use App.useApp() for messages, notifications and modal actions
  to preserve theme context.

## Component architecture

- Reuse existing application components before creating new ones.
- Do not create wrapper components around Ant Design primitives
  unless they provide meaningful reusable behavior.
- Prefer component composition over inheritance.
- Keep business logic outside presentational components.
- Avoid duplicating component configurations across features.
- Extract shared patterns only when there is a concrete need.
- Use public Ant Design APIs instead of internal implementations.

## Layout

- Maintain consistent page headers and content alignment.
- Keep page and card padding consistent across views.
- Avoid unnecessary nested cards.
- Use responsive layouts and established breakpoints.
- Avoid fixed widths and heights unless necessary.
- Preserve layout stability during asynchronous operations.
- Maintain consistent placement of primary and secondary actions.

## Data visualization

- Use one charting library throughout the application.
- Assign each AI provider a consistent semantic color.
- Store provider names, icons and colors centrally.
- Use consistent chart legends, tooltips and axis formatting.
- Clearly distinguish mentions, citations and visibility.
- Do not use decorative charts without analytical value.
- Use tabular numerals for numerical statistics.
- Never represent missing or unavailable data as zero.
- Never present simulated data as real analysis results.

## Interaction states

- Every asynchronous operation must support loading, success,
  error and empty states.
- Support partial results when individual AI providers fail.
- Prevent duplicate submissions.
- Preserve existing results while refreshing where appropriate.
- Provide actionable error messages.
- Use consistent confirmation patterns for destructive actions.
- Do not rely exclusively on notifications to display important
  persistent errors.

## Accessibility

- Target WCAG 2.2 AA.
- Preserve keyboard accessibility of Ant Design components.
- Provide accessible names for icon-only buttons.
- Maintain visible keyboard focus.
- Do not rely exclusively on color to communicate information.
- Preserve sufficient text and background contrast.
- Respect reduced-motion preferences.

## Implementation workflow

Before completing any UI task:

1. Inspect existing UI components and theme configuration.
2. Identify appropriate Ant Design components.
3. Reuse existing application-level abstractions.
4. Implement all relevant interaction states.
5. Verify responsive behavior.
6. Review the rendered result for visual consistency.
7. Run project quality checks.

Do not change the global design system to solve an isolated
component-level problem without explicit justification.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
