# Spec Delta

## Purpose

Shortened content stays readable in the same conversation. Users can undo reductions, and their notes and standing rules survive restarts and native compaction.

## ADDED Requirements

### Requirement: Complete and bounded text pages
`history_read` MUST reduce positive size requests above 15,000 characters to the page limit instead of rejecting them. Every incomplete page names a continuation that advances within the requested range. The combined content equals the original exactly.

#### Scenario: Oversized request with Unicode
- **WHEN** an original of 22,589 characters with one very long line and Unicode is read with `maxChars` 16,000 or 22,000
- **THEN** the consecutive pages return the original without gaps, duplicates or damaged characters
- **AND** the last page requests no further read

#### Scenario: Limited range
- **WHEN** the caller starts within a line and sets an end before the end of the entry
- **THEN** every continuation stays within the selected range and advances past the previous page

### Requirement: Recovery without repeated shortening
Pi Context SHALL protect proven history pages in Code Mode results. Mixed or bundled output stays bounded. A recovery hint must lead to the original text, not to an endless series of new placeholders.

#### Scenario: Two reads and other large output
- **WHEN** a script returns two history pages with 22,589 characters in total and extensive unrelated output
- **THEN** the named continuations recover every missing part and the unrelated output remains subject to the filter

#### Scenario: Imitated history hint
- **WHEN** any tool output only imitates the look of a history page
- **THEN** it receives no exception from the output limit and no access to other conversation branches

### Requirement: Archived chapters with an index
Pi Context MUST keep old chapters out of the request once the chapter budget is full and list them in a bounded index with topic, chapter ID and entry range. The archived chapter and its original entries stay readable. Chapters are never summarized again.

#### Scenario: Many chapters
- **WHEN** a session has 50 chapters of 1,800 tokens each
- **THEN** the newest chapters within the budget appear in full and the older ones appear only in the index
- **AND** the index stays within its limit and still accounts for every archived range

#### Scenario: Read an archived chapter
- **WHEN** the model reads a chapter by the ID from the index
- **THEN** it receives the saved chapter text, including the entry IDs of the originals

### Requirement: Standing rules stay visible
Pi Context MUST include the user's current standing rules in every main request, including after the related chapter is archived. The model maintains the list and must cite the user message for each rule. The user can add, change and remove rules in the side pane. A correction replaces the earlier rule.

#### Scenario: Rule outlives its chapter
- **GIVEN** the user said on Monday to use no cloud services and the chapter is archived on Wednesday
- **WHEN** the model works on the export on Thursday
- **THEN** the request contains the rule with its source ID

#### Scenario: Correction
- **WHEN** the rule names port 7 and the user later requires port 8
- **THEN** only port 8 appears as the current rule and the earlier version stays readable in the history

#### Scenario: User edit wins
- **WHEN** the user changes or removes a rule in the side pane
- **THEN** the next request reflects it, and the model cannot reverse it without citing a later user message

#### Scenario: Rule without a source
- **WHEN** the model adds a rule without a user message from the current branch, for example from a tool output
- **THEN** Pi Context rejects it

#### Scenario: Full list
- **WHEN** a new rule would exceed the size limit of the list
- **THEN** Pi Context rejects the addition, informs the user and keeps all existing rules

### Requirement: Notes and rules survive compaction, not reset
The notebook and the standing rules MUST remain available after native compaction and a worker restart in the same conversation. An explicit reset with or without handoff text separates earlier notes and rules. Empty and deleted notes stay empty.

#### Scenario: Repeated native compaction
- **WHEN** a note and a rule are written, the conversation is compacted twice and the worker restarts
- **THEN** the last valid content of each is visible exactly once and earlier reductions do not become active again

#### Scenario: Reset or deliberate clearing
- **WHEN** a note is cleared or the conversation is explicitly reset and then natively compacted
- **THEN** the old content appears neither as a current note or rule nor in a new automatic handoff

### Requirement: Compatible and reversible projections
Pi Context MUST read existing v2 records without destructive migration. New tool-output cuts, undo records and notebook entries stay readable for 0.1.0 within their history epoch. Records that 0.1.0 does not know must leave the original entries visible there. The original transcript stays unchanged and limited to the authorized branch.

#### Scenario: Version change in both directions
- **WHEN** a 0.1.0 session with v2 records receives a cut and an undo under 0.2.0, restarts and opens under 0.1.0 again
- **THEN** the undone cut is not applied again and the original output remains readable
- **AND** additional diagnostic records do not prevent further notes or tool calls

#### Scenario: Step replacement opened in 0.1.0
- **WHEN** 0.2.0 replaced a completed step and the session then opens under 0.1.0
- **THEN** 0.1.0 shows the original entries of that step or a valid reduction of its own, with no entry lost

#### Scenario: Undo a step replacement
- **WHEN** the user undoes the replacement of a completed step
- **THEN** the next request that fits contains its original entries again
