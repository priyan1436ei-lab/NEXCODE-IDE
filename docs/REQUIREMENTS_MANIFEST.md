# Requirements Manifest

Projects can define requirements in `.nexcode/requirements.json`. The NEXCODE
Requirements view reads this file from each open workspace root and displays
the requirement ID, statement, acceptance criteria, and linked test selectors.

The initial format uses `schemaVersion: 1`:

```json
{
  "schemaVersion": 1,
  "project": "Example project",
  "requirements": [
    {
      "id": "REQ-AUTH-001",
      "statement": "A registered user can sign in.",
      "acceptanceCriteria": ["Invalid credentials are rejected."],
      "tests": ["tests/auth.test.ts#rejects-invalid-credentials"]
    }
  ]
}
```

Requirement IDs must be unique within a manifest. `acceptanceCriteria` must
contain at least one non-empty string; `tests` may be empty while a requirement
is being planned. The manifest does not contain a verification status. The
view currently labels every requirement **Unverified**; only a future
test-execution and evidence integration may derive a verified status from
recorded results.
