# Spec Delta

## Purpose

Defines the AI task assistant capabilities for configuring OpenAI-compatible language model providers, generating structured two-level task plans from natural language with confirmation preview, and breaking down existing major tasks into subtasks.

## ADDED Requirements

### Requirement: OpenAI-compatible provider configuration
The system SHALL provide a settings interface allowing users to configure an OpenAI-compatible API Base URL, API Key, and Model Name for AI task generation.

#### Scenario: Saving valid AI provider settings
- **WHEN** the user enters a Base URL, API Key, and Model Name and saves settings
- **THEN** the configuration is persisted locally and becomes immediately active for subsequent AI requests

#### Scenario: Attempting AI generation without configuration
- **WHEN** the user submits an AI generation or breakdown request before configuring a Base URL and Model Name
- **THEN** the system does not send a network request and prompts the user to open the AI settings dialog

### Requirement: Host-side AI request execution
The system SHALL execute outbound AI HTTP requests from the desktop host process rather than the renderer context so OpenAI-compatible cloud and local endpoints operate without browser CORS restrictions.

#### Scenario: Calling an OpenAI-compatible endpoint
- **WHEN** an AI task generation request is submitted with valid configuration
- **THEN** the host process sends the request to `<baseUrl>/chat/completions` with the configured model and authorization header (when an API key is provided) and returns parsed task proposals to the UI

### Requirement: Global natural-language task generation with preview
The system SHALL allow users to enter a natural-language goal in the left sidebar AI dock to generate proposed major tasks and subtasks, presenting a confirmation preview before modifying the active board.

#### Scenario: Previewing generated tasks
- **WHEN** the user submits a goal prompt and the AI returns valid major tasks with subtasks
- **THEN** the system displays a preview listing each proposed major task and its subtasks where the user can toggle items off before insertion

#### Scenario: Confirming generated tasks
- **WHEN** the user confirms the AI generation preview
- **THEN** all selected major tasks and subtasks are added to the active board, positioned cleanly without overlapping existing nodes, and reflected immediately in the progress dashboard

#### Scenario: Canceling generated preview
- **WHEN** the user dismisses or cancels the AI generation preview
- **THEN** no tasks are added to the active board and existing board state remains unchanged

### Requirement: Per-major-task AI subtask breakdown
The system SHALL allow users to request AI-generated subtasks for a specific existing major task while sending its title and existing subtasks as context to avoid duplicates.

#### Scenario: Breaking down an existing major task
- **WHEN** the user triggers the AI breakdown action on a major task node
- **THEN** the system requests new concrete subtasks tailored to that major task and displays a confirmation preview before appending the selected subtasks under that major task

### Requirement: Resilient AI output parsing and error handling
The system SHALL validate and normalize AI responses into a strict two-level structure and surface clear errors without mutating board data when requests fail.

#### Scenario: Extracting JSON wrapped in markdown code fences
- **WHEN** the AI provider returns valid task JSON wrapped inside markdown code fences
- **THEN** the system strips the fences, validates the two-level schema, discards blank titles, and presents the valid items in the preview

#### Scenario: Handling network, authentication, or schema errors
- **WHEN** an AI request fails due to network timeout, HTTP error status, or unparseable non-task output
- **THEN** the system exits the loading state, displays a readable error message explaining the failure, and leaves the active board completely unchanged
