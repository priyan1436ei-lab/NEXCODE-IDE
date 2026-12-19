# NEXCODE Initial Threat Model

**Status:** Initial design baseline; controls are not all implemented.
**Scope:** Windows desktop starter and the planned local project/AI workflows.

## Assets

- Project source, build outputs, and version-control history.
- Provider credentials, local model configuration, and user identity.
- User approval decisions and the evidence attached to requirements.
- Workspace integrity, availability, and user data.

## Trust boundaries

- The user's local workspace is untrusted input. Source files, documentation,
  issue text, and test output can contain instructions intended to manipulate
  an AI agent.
- Remote model providers and model responses are outside the local trust
  boundary. Responses are data, not authorization.
- The Electron renderer, main process, Theia backend, extension host, and
  operating-system processes have different privileges. Their exact isolation
  and IPC guarantees must be verified against the selected Theia release.
- Project code and dependencies may execute with the user's account unless an
  independently validated sandbox is introduced. Git worktrees are not a
  security sandbox.

## Threats and required controls

| Threat | Required control | Current state |
|---|---|---|
| Prompt injection in repository content leads an agent to misuse tools | Treat workspace content and model output as untrusted; enforce tool policy outside the model; require approval for risky actions | Agent tools are not implemented |
| Malicious or mistaken command damages data or accesses secrets | Risk-based command approval, least privilege, command logging, and isolated execution for untrusted code | No agent command execution is implemented |
| Path traversal reads or writes outside the project | Canonicalize paths, enforce workspace boundaries in the backend, and test symlinks/reparse points | Not implemented or tested |
| API keys leak through prompts, logs, renderer state, or crash reports | Use operating-system credential storage; redact secrets; never expose keys to renderer or model context | Provider credentials are not implemented |
| Renderer compromise gains access to filesystem or process APIs | Keep context isolation and renderer sandbox enabled; expose narrow, validated IPC; prohibit unrestricted Node access | Theia 1.78.0 source defaults context isolation on and Node integration off, but sets sandbox off. Its generated app config leaves window options empty. In-page navigation is blocked except Theia's secondary window; HTTP(S) links open externally. Packaged-runtime behavior and whether sandbox can be enabled compatibly remain unverified. |
| Parallel agents overwrite each other's changes | Isolate worktrees, detect stale edits, and serialize writes to shared files | Multi-agent execution is not implemented |
| Requirements appear verified without reproducible execution | Derive status from recorded test/build results; retain command, environment, revision, and artifact identity | Evidence engine is not implemented; fixture tests establish an initial example |
| Dependency or extension introduces malicious code | Lock dependencies, review advisories and licenses, minimize install scripts and extension privileges | Lockfile is present; the latest full audit reports 37 findings (32 moderate, 5 high) after adding packaging dependencies; production-only audit reports 20 moderate and no high. CycloneDX reports 6 full-tree records without license metadata, including the two local workspace packages; legal/license review is pending. See the [foundation validation ledger](FOUNDATION_VALIDATION.md). |

## Security invariants

1. A model response never grants permission to read, modify, execute, install,
   delete, or deploy.
2. Risky actions are authorized by the user or a policy the user configured,
   not by natural-language instructions found in project content.
3. File access is constrained to an explicitly selected workspace unless the
   user approves a specific exception.
4. Verification status is derived from captured execution evidence and is
   invalidated when relevant source or test inputs change.
5. No claim is made that worktrees, renderer separation, or a successful build
   alone safely contain untrusted code.

## Release-blocking validation

- Inspect the packaged Electron runtime settings and verify context isolation,
  renderer sandboxing, navigation restrictions, and IPC exposure.
- Exercise path-boundary and command-approval tests before enabling agent tools.
- Decide and test the isolation boundary for untrusted project code.
- Review dependency advisories, install scripts, extension permissions, and
  third-party license obligations before public distribution.
