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

The Requirements view can add, edit, and delete requirements in an existing
manifest. Saving requires workspace-edit permission and validates the updated
manifest before writing; a changed manifest is not overwritten silently.
New or changed requirements remain unverified until matching test evidence is
produced.

The manifest does not contain a verification status. The Requirements view and
Agent Studio can run its declared Node test selectors and save results to
`.nexcode/evidence.json`. Running tests executes workspace code with the user's
permissions and requires confirmation when shell or workspace-edit access is
set to ask. The runner records the Node version, commands, test outcomes, and
SHA-256 hashes of the manifest and referenced source/test files; it rejects
symbolic-link paths and refuses to save evidence when those inputs change
during the run.

The attendance fixture can also generate `.nexcode/evidence.json` with
`npm run verify:fixture`. The Requirements view derives statuses only when the
evidence report's manifest, source, and test hashes match current files; a
failed linked test is shown as **Failed**, and partial results as **Testing**.
Local reports are not signed attestations and must not be used as release or
compliance evidence. Node.js test execution is the initial adapter; other test
frameworks are not yet supported.
