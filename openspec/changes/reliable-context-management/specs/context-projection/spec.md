# Spec Delta

## Purpose

Pi Context keeps the current task recoverable in long conversations without rewriting the transcript. It checks the complete request before sending, even if summarization fails.

## ADDED Requirements

### Requirement: Reduction pressure and dispatch are separate decisions
Pi Context MUST use the working budget to trigger reduction and a separate final check to admit a request. The input limit is the smaller of the family ceiling and the nonnegative model window less the larger of 20,000 tokens and the required output allowance. The full input includes system updates, tool definitions, arguments, results, images, handoff and current input.

#### Scenario: Model switch
- **WHEN** a session switches from a 400,000-token Claude window to a 272,000-token GPT window
- **THEN** the working budget changes from 380,000 to 252,000 tokens before dispatch
- **AND** the previous model's calibration and approval cannot authorize the next request

#### Scenario: Tool and image overhead
- **WHEN** text alone fits but the complete request exceeds the send limit
- **THEN** that candidate is not sent and no ineffective cut is recorded

#### Scenario: Cold estimate overstates the total
- **GIVEN** a 380,000-token send limit after restart or model switch and no useful further reduction
- **WHEN** the preliminary estimate is 386,400 but a trustworthy full count is 345,000
- **THEN** the otherwise valid request is allowed without sacrificing the output reserve

#### Scenario: Cold estimate understates the total
- **GIVEN** the same limit after restart or model switch
- **WHEN** the preliminary estimate is 378,000 and a trustworthy full count is 472,500
- **THEN** the oversized candidate is rejected even though its preliminary estimate fits

#### Scenario: No trustworthy count
- **WHEN** only an uncalibrated character estimate is available and no conservative bound proves a candidate fits
- **THEN** Pi Context tries a bounded alternative or stops with a visible remedy rather than relying on the estimate alone

### Requirement: Reduction follows completed work steps
From 90% of the working budget, Pi Context MUST replace completed steps, including completed parts of an unfinished task, with their saved chapter if this saves enough (see the next requirement). A step is completed only if the main model or the historian reports it and neither contradicts it. Unfinished or uncertain steps keep their original entries until 95%. The active investigation keeps its original entries.

#### Scenario: Older unfinished step between finished ones
- **GIVEN** a request above 90% with steps A and C completed and summarized and the older step B unfinished
- **WHEN** Pi Context reduces the request
- **THEN** chapters replace A and C while B stays in the original

#### Scenario: Long unfinished task
- **WHEN** a debugging task is unfinished, five causes are ruled out in summarized parts and the sixth is under investigation
- **THEN** the request contains the five causes with the reasons for ruling them out and the original entries of the current investigation

#### Scenario: Conflicting completion
- **WHEN** the historian reports a step as completed and the main model or a later user correction marks it as open
- **THEN** the step keeps its original entries below 95%

#### Scenario: Emergency with uncertain steps
- **WHEN** the request still exceeds 95% after all completed steps are replaced
- **THEN** the oldest uncertain spans may be shortened and are labelled with their source IDs
- **AND** the current investigation stays in the original

### Requirement: Reopened steps return
A reopened step MUST appear in the original again if the request then stays below 95%. Otherwise its chapter MUST stay, marked as reopened with the entry range to read. Reopening alone MUST NOT trigger a handoff.

#### Scenario: Step reopened after its replacement
- **GIVEN** step A is replaced by its chapter
- **WHEN** A is marked as open and the request is below 95%
- **THEN** the next request contains A's original entries and no longer calls A finished

#### Scenario: Reopened step does not fit
- **WHEN** the original entries of a reopened step would bring the request to 95% or more
- **THEN** its chapter stays, marked as reopened with its entry range, and nothing else is shortened because of it

### Requirement: Few rebuilds of the cached prefix
Below 95%, Pi Context MUST replace steps only when this saves at least 10% of the working budget. When it shortens uncertain spans at 95%, it MUST continue until the request is at or below 75% or no eligible span is left.

#### Scenario: Small saving
- **WHEN** a request is at 91% and the completed steps would save 3% of the working budget
- **THEN** the request stays unchanged and the cached prefix is kept

#### Scenario: Release at 95%
- **GIVEN** a request at 96% with many old uncertain spans and no completed step left to replace
- **WHEN** Pi Context shortens uncertain spans
- **THEN** the request is at or below 75% afterwards, or no eligible span is left

### Requirement: Emergency handoff independent of chapter availability
Pi Context SHALL consider a bounded fallback under critical pressure if a swap is absent, ineffective or still unsafe. A chapter's existence alone cannot prevent recovery.

#### Scenario: Ineffective chapter after tool pruning
- **GIVEN** a synthetic view of about 406,822 estimated tokens, a 380,000-token budget and previously pruned tool outputs
- **WHEN** the only chapter cannot shrink the view and a fallback fits
- **THEN** only the useful fallback is committed, as in the control run with no chapter

### Requirement: Early native compaction decision
Pi Context MUST assess the projected request and the native summary request before declining automatic compaction. It must include pending system content and each request's output allowance, and recheck the committed result before generation. The following counts exclude historian calls and assume a stable model and branch.

#### Scenario: Projection fits at a blocking threshold
- **WHEN** the complete projection fits without a native summary
- **THEN** the provider receives zero summary requests and one main request

#### Scenario: Only native compaction fits
- **WHEN** the projection is too large but a native summary fits and makes the main request safe
- **THEN** the provider receives one summary request and one main request in that order

#### Scenario: Neither request fits
- **WHEN** even the emergency handoff and the native summary are unsafe because the last input is too large
- **THEN** the provider receives zero summary requests and zero main requests
- **AND** the original history remains available

#### Scenario: Blocking summary fails
- **WHEN** an admitted native summary fails or still leaves no safe projection
- **THEN** one summary attempt produces zero main requests and an actionable failure

#### Scenario: Pending background compaction
- **WHEN** the host starts a background summary without committing its result yet
- **THEN** the current request must independently fit the current branch and cannot rely on the pending summary

#### Scenario: Real overflow despite an admissible estimate
- **WHEN** the provider rejects an admitted request for context overflow
- **THEN** at most one safe native recovery is attempted and a failed recovery or repeated overflow terminates without a loop

### Requirement: Explicit and recoverable cancellation
Pi Context MUST prevent dispatch of an unchecked original if assessment, message binding or cut persistence fails. When re-evaluation cannot establish a safe request, it MUST cancel the generation, preserve an actionable reason separately from the generic host status and avoid committing rejected cuts.

#### Scenario: Failure before sending
- **WHEN** an oversized input, a binding failure or a conflicting change of model or history prevents safe dispatch even after re-evaluation
- **THEN** the failed generation makes zero main calls, records no new cut and shows a sanitized reason and next action
- **AND** correcting the input or state allows one subsequent valid request to produce exactly one main call

#### Scenario: Failure while reporting a stop
- **WHEN** saving the cancellation diagnostic fails
- **THEN** the generation still stops without sending the original, and the user sees the reason through an available fallback channel

### Requirement: Handoffs account for missing history
Pi Context SHALL retain the current goal, latest correction, open work, notebook and relevant sources in both normal and emergency handoffs. Only transmitted chapters or excerpts from the current branch count as coverage. Uncovered ranges must identify recoverable sources instead of inventing claims.

#### Scenario: Missing prefix
- **WHEN** only entries 3 and 4 have a chapter and entries 1 and 2 contain decisions
- **THEN** entries 1 and 2 remain visible or appear as gaps with source IDs and remain eligible for summarization

#### Scenario: Gap affects the next step
- **WHEN** the request contains only a gap label for the database decision and the current task changes the database
- **THEN** the label names the known topic or files and the entry range, and tells the model to read them before changing the database and to ask the user if the decision remains unclear

#### Scenario: Correction supersedes a chapter
- **WHEN** an earlier chapter names port 7, the user requests port 8 and the test remains open
- **THEN** both handoff types present port 8 as current and the test as unfinished

### Requirement: Consistent tool rounds
Pi Context MUST preserve system updates and the association between calls and results. Cuts must not create orphan results or break completed tool rounds.

#### Scenario: Cut inside parallel calls
- **WHEN** results arrive out of order and Roam supplies a synthetic error for a missing result
- **THEN** the main request keeps the related calls and results together or removes the completed round as a unit
- **AND** unresolved errors and system corrections remain understandable
