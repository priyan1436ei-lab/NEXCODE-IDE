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
      "sourceFiles": ["src/auth.ts"],
      "tests": ["tests/auth.test.ts#rejects-invalid-credentials"]
    }
  ]
}
```

Requirement IDs must be unique within a manifest. `acceptanceCriteria` must
contain at least one non-empty string; `tests` may be empty while a requirement
is being planned. `sourceFiles` may be omitted for compatibility with earlier
manifests. Source paths and test paths must be workspace-relative and must not
use `..` segments. Test selectors use the format
`path/to/test#lowercase-kebab-case-name`.

The manifest does not contain a verification status. The attendance fixture
can generate `.nexcode/evidence.json` with `npm run verify:fixture`. The
Requirements view derives statuses only when the evidence report's manifest,
source, and test hashes match current files; a failed linked test is shown as
**Failed**, and partial results as **Testing**. Local reports are not signed
attestations and must not be used as release or compliance evidence.
