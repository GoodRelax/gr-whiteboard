# Fixture specification

The `spec-id` and `open-item` fixtures check their IDs against this file.

- FR-001 The tool shall read all files.
- FR-002 The tool shall read files fast.
- NFR-001 Reading a file shall take less than one second.
- FR-3 The tool shall read a file named on the command line.
- IMPS-1 The tool reads a file as UTF-8.

#### UC-1 Read the files (ReadFiles)

**rejection**

- RJ1 (step 1) If a file is missing, the tool tells the user.

## A.3 Open Items

| ID | Undecided point | Places searched | Decider | Provisional handling (first candidate and reasons) | Tests to fix on reversal |
| -- | --------------- | --------------- | ------- | -------------------------------------------------- | ------------------------ |
| OPI-1 | The order of the files. | 3.1 | Owner | First candidate: by name. Reasons: stable. | The tests of the order. |
| OPI-2 | The name of the output file. | 3.1 | Owner | First candidate: report.txt. Reasons: short. | - |
