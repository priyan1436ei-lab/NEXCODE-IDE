# NEXCODE Foundation Validation

This is the Phase 1 evidence ledger, not a declaration that the platform is
release-ready. Results are specific to the locked dependency tree and the
development machine; they do not establish a minimum supported Windows build.

## Environment and observed checks

| Item | Observed value |
|---|---|
| Development OS | Windows 11 Home, build 26300, 64-bit |
| Node.js / npm | 26.14.0 / 11.21.3 |
| Eclipse Theia | 1.78.0 |
| Electron | 45.4.1 |
| Clean dependency install | Passed previously with `npm ci`; repeat on a clean Windows machine remains a release gate |
| Extension TypeScript build | Passed with `npm run prepare --workspace=nexcode` |
| Fixture tests | 16 passed with `npm run test:fixture` |
| Fixture evidence runner | Four linked tests passed with `npm run verify:fixture` |
| Electron bundle | Passed with `npm run build:electron` |
| Desktop startup | Reached Theia's `ready` state on the development machine |
| Windows 10 compatibility | Not tested |
| Installer / update / uninstall | Not implemented or tested |
| Offline editor workflow | Not yet explicitly tested |
| Electron security configuration in packaged output | Not yet inspected and verified |

The observed Windows build is not a supported-version promise. Establish the
minimum Windows release/build only after testing the app and native modules on
clean machines at the proposed floor. The current workflow targets
`windows-2022`, but its existence alone is not evidence that all user-facing
Windows versions work.

## Dependency and license inventory snapshot

Commands used:

```powershell
npm audit --json
npm audit --omit=dev --json
npm sbom --sbom-format=cyclonedx
npm sbom --sbom-format=cyclonedx --omit=dev
```

The full audit reported **29 findings: 24 moderate, 5 high, and 0 critical**.
The production-only audit reported **19 moderate and 0 high**. The high
findings include the build-time Theia CLI/FFmpeg/unzipper chain and `tar` via
`node-gyp`. The audit's proposed Theia CLI remediation changes the Theia CLI
version and has not been applied; the dry-run non-forced audit fix made no
dependency changes. These results are not a security clearance. Review each
advisory's reachability and fix compatibility before release.

The CycloneDX command produced a full-tree SBOM with 775 component records and
a production-only SBOM with 274. The full SBOM has 39 components without a
declared license expression; six records reported by npm are the two local
workspace packages and `buffers@0.1.1`, `chainsaw@0.1.0`, `jsonify@0.0.1`, and
`union@0.5.0`. The production-only output has 21 undeclared-license records.
License metadata is a triage aid, not a legal conclusion. Review actual
license texts, notices, transitive distribution obligations, and
Theia/Electron/native components before distribution. NEXCODE's own license
has not been selected and must not be inferred from dependency licenses.

The repository root now declares version `0.0.0`, matching its work-in-progress
status and allowing npm's SBOM command to represent the root package. This
does not select a distribution license or product version.

## Phase 1 remaining gate

- [ ] Re-run clean install, fixture checks, build, and startup on a clean
  supported Windows environment; preserve the CI run as evidence.
- [ ] Select and test a minimum Windows build, including relevant native
  dependencies.
- [ ] Review and resolve or explicitly scope all high-severity advisories;
  document any accepted residual risk and affected build-time/runtime scope.
- [ ] Review dependency license texts, notices, and redistribution terms;
  decide NEXCODE's own license with the repository owner.
- [ ] Inspect packaged Electron defaults and prove renderer sandbox,
  context isolation, navigation policy, and IPC boundaries.
- [ ] Validate an installable package and offline editor use; define the
  supported update/uninstall path.
- [ ] Agree on MVP requirements and measurable security, accessibility, and
  performance acceptance criteria.

Phase 1 stays **in progress** until these decisions and evidence are reviewed.
