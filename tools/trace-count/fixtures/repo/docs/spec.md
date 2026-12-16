# Fixture spec

The trace-count fixture: each gap below is planned, and `expected.json` holds the counts.

## 1.2 Purposes

| ID | Sentence |
| --- | -------- |
| PUR-1 | Help the user. |

## 1.4 Issues

| ID | Parent ID | Sentence |
| --- | --------- | -------- |
| ISS-1 | PUR-1 | How can the tool help the user? |
| ISS-2 | - | Why does the user wait? |

## 1.5 Challenges

| ID | Parent ID | Sentence |
| --- | --------- | -------- |
| CH-1 | ISS-1 | Build the tool. |

## 1.6 Goals

| ID | Parent ID | Goal | Measure |
| --- | --------- | ---- | ------- |
| GL-1 | CH-1 | The user does a thing. | - |
| GL-2 | CH-1 | The user does a thing fast. | - |

## 1.10 Limitations

| ID | Limit |
| --- | ----- |
| LM-1 | FR-5 waits for a later version. |

## 2.1 Use Cases

#### UC-1 Do a thing (DoThing)

| Field | Content |
| -- | ---- |
| intent | The user does a thing. traces: GL-1 |

**rejection**

- RJ1 (step 1) If the thing is missing, the system tells the user.

#### UC-2 Do another thing (DoOtherThing)

| Field | Content |
| -- | ---- |
| intent | The user does another thing. |

## 3.1 Functional Requirements

| ID | Requirement sentence | traces | Basis |
| --- | -------------------- | ------ | ----- |
| FR-1 | When the user asks, the system shall do the thing. | UC-1.OK | - |
| FR-2 | If the thing is missing, then the system shall tell the user. | UC-1.RJ1 | - |
| FR-3 | When the system does the thing, the system shall log the thing. | UC-1.OK | - |
| FR-4 | When the user asks, the system shall show the thing. | FR-1 | - |
| FR-5 | The system should do the thing twice. |  | - |
| FR-6 | When the user asks, the system shall name the thing. | UC-9.OK | - |
| FR-7 | When the user asks, the system shall count the thing. | UC-1.OK | - |

## 5.1 Implementation Specifications

| ID | Specification | traces |
| --- | ------------- | ------ |
| IMPS-1 | The log line holds the time and the thing. | FR-3 |

## 6.1 Test Strategy

| Requirement ID | Verification method | Verifier |
| -------------- | ------------------- | -------- |
| FR-2 | Inspection | Reviewer |

## 6.2 Use Case Tests

```gherkin
Feature: Things

  @FR-4
  Scenario: SCN-1 The thing shows

  Scenario: SCN-2 The thing has no parent

  Scenario: SC-001 The earlier form (traces: FR-1)
```
