# Spec Delta

## Purpose

The historian summarizes original entries without blocking generation. The Inspector distinguishes possible work, paid attempts, confirmed saves and chapters used in answered requests.

## ADDED Requirements

### Requirement: Early preparation
The historian MUST start preparing chapters once the request reaches 50% of the working budget. Preparing a chapter must not change the main request.

#### Scenario: Start for Claude and GPT
- **WHEN** a request reaches 190,000 tokens on Claude or 126,000 tokens on GPT with the default windows
- **THEN** the historian may start, and the main request keeps the original entries until a reduction rule applies

### Requirement: Bounded attempts without a usage total
The historian MUST check the selected model window including output and a 120-second deadline for each attempt, and make at most three attempts per run. A run repeats a shorter model list in order until it succeeds or three attempts have failed. There is no hourly or token total. No background call is allowed when disabled.

#### Scenario: Many successful chapters
- **WHEN** a long session produces more than twelve valid chapters within an hour
- **THEN** no usage limit withholds the next chapter and each source range is summarized at most once

#### Scenario: Disabled summarization
- **WHEN** the historian is disabled and the conversation reaches critical pressure
- **THEN** no historian calls occur and emergency projection remains available

### Requirement: Pause after repeated failures
Three consecutive failed attempts MUST start a pause that grows with further failures up to one hour. The failures and the pause survive restarts, including a restart during a call. Successful chapters do not count toward the pause.

#### Scenario: Persistent failure
- **WHEN** a provider fails every attempt across three handoffs and a restart
- **THEN** each run makes at most three calls, no call starts during a pause and the Inspector shows when the pause ends
- **AND** the main conversation continues with the emergency handoff

#### Scenario: Hanging stream and restart
- **WHEN** a provider ignores cancellation and the worker restarts after the deadline
- **THEN** the main request does not wait for the background job, and the failure and pause survive the restart
- **AND** untrustworthy saved state prevents further paid attempts

### Requirement: User-ordered models
The user MUST be able to order up to three historian models per provider in the Pi Context settings. The historian tries them in that order and calls no other model. An unreadable configuration or an invalid list turns the historian off instead of falling back to other models. Without a list it uses the session's main model.

#### Scenario: First model unavailable
- **GIVEN** the order Sonnet, then Haiku, while the session runs on Opus
- **WHEN** Sonnet is unavailable or its window is too small
- **THEN** the historian tries Haiku, and if three attempts fail it pauses without calling Opus

#### Scenario: No list
- **WHEN** the user has not set an order for the provider
- **THEN** the historian uses only the session's main model and the Inspector names it

### Requirement: Valid chapters from original sources
The historian SHALL accept only complete, nonempty summaries of original entries on the current branch. Earlier summaries are not sources. A chapter records decisions with their reasons, rejected approaches, user corrections, open work and the state of its work steps, with source IDs. Stale or duplicate responses must not create additional chapters.

#### Scenario: Decision with its reason
- **WHEN** the source entries choose SQLite because the app must work offline and reject PostgreSQL for that reason
- **THEN** the chapter names the choice, the reason and the rejected option with their entry IDs

#### Scenario: Late result after model switch or reset
- **WHEN** a cancelled job returns after a model, branch or history change invalidates its input
- **THEN** it cannot affect coverage or the next handoff on the new state

#### Scenario: Duplicate or truncated result
- **WHEN** the same valid response arrives twice or the provider truncates a response
- **THEN** the same source range produces at most one saved chapter and truncated responses do not count as coverage

### Requirement: Evidence of chapter use
The Inspector MUST distinguish candidates, started calls, validated responses, committed chapters and use in answered requests. It must identify the reporting interval, the model used, consecutive failures and the provider-reported usage.

#### Scenario: Chapter survives restart
- **WHEN** a saved chapter survives a worker restart and appears in the next eligible request
- **THEN** it counts as used only after the request receives a successful response
- **AND** a referenced but omitted chapter or an aborted request does not increase the usage count

#### Scenario: Candidate without provider contact
- **WHEN** there are 87 eligible situations but no actual starts
- **THEN** the Inspector reports zero starts and no provider usage attributed to those candidates

### Requirement: Bounded and private diagnostics
Pi Context MUST limit the recent diagnostic history and expose only sanitized model identifiers, phases, durations, outcomes, counters and error classes. Prompts, answers, raw errors and credentials must remain private. Diagnostics must not block safe projection.

#### Scenario: Save fails after a valid response
- **WHEN** storage fails for a valid chapter
- **THEN** the Inspector distinguishes this failure from timeout, provider rejection and invalid content without reporting a successful save
- **AND** the emergency handoff remains available without the chapter

#### Scenario: Secret in a provider error
- **WHEN** a simulated provider returns an error containing a unique secret marker
- **THEN** the marker is absent from stored diagnostics, the Inspector and `inspect`
