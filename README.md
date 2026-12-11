# NEXCODE

**Think. Design. Build. Verify. Deploy.**

NEXCODE is a Windows-first, local-first development environment planned around a
Theia desktop foundation. Its defining goal is to connect project requirements
to implementation and reproducible test evidence, rather than treating generated
code as proof that a feature works.

The product is in Phase 1 (foundation). The Theia desktop starter and NEXCODE
extension build successfully, and the Windows Electron app launches to the
ready state. A Windows CI workflow, initial threat model, and deterministic
requirement fixture are in place. The Requirements view reads
`.nexcode/requirements.json`; the attendance fixture can generate local
test-run evidence tied to current manifest, source, and test hashes. Generic
test-framework integration and signed attestations remain unimplemented.
Dependency security review, license inventory, and Windows support-floor
validation remain pending.

See the [master development plan](docs/MASTER_DEVELOPMENT_PLAN.md) for product
scope, architecture, security requirements, phase gates, and release criteria.
The [foundation validation ledger](docs/FOUNDATION_VALIDATION.md) records
observed platform/build results and the remaining Phase 1 release gates.

## Development

The Windows desktop build requires Node.js 24 or newer, Python 3, Visual Studio
Build Tools with the C++ workload, and a Windows SDK. Run install/build
commands from a Visual Studio Developer Command Prompt so native dependencies
can find the compiler and SDK.

```powershell
npm ci
npm run test:fixture
npm run verify:fixture
npm run build:electron
npm run start:electron
```
