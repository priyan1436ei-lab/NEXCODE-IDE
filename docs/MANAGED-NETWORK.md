# Administrator controls for NEXCODE requests

This optional policy limits requests from Agent Studio, Models and API. For a workstation that must keep project code offline, use host-level outbound firewall rules, controlled application installation and restricted child processes as well. A local provider can forward content to another server. The renderer is not a trusted security boundary.

## Install

1. Have an administrator create the policy directory on the backend host. On Windows the path is fixed at `C:\Program Files\NEXCODE\network-policy.json`. On other platforms it is `/etc/nexcode/network-policy.json`. These locations do not depend on workspace settings or environment variables.
2. Keep the directory, its ancestors and the file administrator-owned and writable only by administrators. Standard users need read access. Do not use symlinks, junctions or hard links.
3. Save exactly one JSON property as UTF-8. Choose one of these values.

| Policy file | Agent, Models and API behavior |
| --- | --- |
| `{"mode":"deny"}` | Block all new requests, including local services. |
| `{"mode":"local-only"}` | Allow HTTP(S) only on numeric loopback addresses such as `http://127.0.0.1:11434` or `http://[::1]:11434`. Use a numeric address instead of localhost. |
| Missing file | Existing workspace permission checks apply. |
| Invalid, unreadable or oversized file | Block new requests. |

The backend reads the file on each check. Replace policies atomically. Removing the file restores unmanaged behavior. Requests already sent cannot be recalled. The user can restrict access further in the Permission Dashboard. A user cannot loosen this policy through that panel.

## Validate before deployment

On a disposable workstation, set deny and try an ordinary local model discovery. Verify the policy message and no request in the local server log. Switch to local-only, use a trusted loopback service and verify discovery. Try an external destination using a synthetic request with no keys or project data. Confirm it is refused before a workspace prompt. Confirm workspace denial still wins for loopback.

This policy does not isolate native extensions, terminals, Git, build tools, arbitrary JavaScript or other processes. It cannot certify zero data disclosure. Use external network auditing for deployment acceptance.

## Desktop and extension controls

Restart NEXCODE after changing policy. When a managed policy exists at startup, the Electron main process also filters the default session's HTTP, HTTPS, FTP and WebSocket requests. Only localhost, 127.0.0.1 and ::1 are permitted for the workbench, which needs its own local backend. This is separate from the stricter Agent, Models and API rules. The NEXCODE catalog's remote lookup and the workbench plugin installation wrapper require unmanaged mode. Browsing the offline catalog does not need network access.

Do not rely on this to filter Node network calls, registry backend metadata, other sessions, extension hosts, local proxies, subprocesses or native tools. Configure OS-level controls independently. The installer does not provision this policy.
