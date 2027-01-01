import { StudioWidget } from './studio-widget';
import { SecurityAuditReader } from '../common/security-audit';
import { inject, injectable } from '@theia/core/shared/inversify';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { SecurityService, SecretFinding } from '../common/security-service';
import { PermissionService } from './permission-service';

@injectable()
export class SecurityWidget extends StudioWidget {
    private scanId = 0;
    static readonly ID = 'nexcode.security';

    constructor(
        @inject(SecurityService) private readonly security: SecurityService,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(SecurityAuditReader) private readonly audit: SecurityAuditReader
    ) {
        super();
        this.id = SecurityWidget.ID;
        this.title.label = 'Security';
        this.title.caption = 'Scan workspace files for likely exposed secrets';
        this.title.iconClass = 'codicon codicon-shield';
        this.addClass('nexcode-security-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-security-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Security Studio';
        const note = document.createElement('p');
        note.className = 'nexcode-security-note';
        note.textContent = 'Heuristic secret scan. Results show file, line, and rule only; matched values are never displayed. Large files and generated folders are excluded.';
        const scan = document.createElement('button');
        scan.className = 'theia-button';
        scan.type = 'button';
        scan.textContent = 'Scan Workspace Secrets';
        const status = document.createElement('p');
        status.className = 'nexcode-security-status';
        status.setAttribute('role', 'status');
        const findings = document.createElement('ul');
        findings.className = 'nexcode-security-findings';
        const auditTitle = document.createElement('h3');
        auditTitle.textContent = 'Security activity';
        const refreshAudit = document.createElement('button');
        refreshAudit.className = 'theia-button';
        refreshAudit.textContent = 'Refresh audit history';
        refreshAudit.type = 'button';
        const auditStatus = document.createElement('p');
        auditStatus.setAttribute('role', 'status');
        const auditList = document.createElement('ul');
        auditList.className = 'nexcode-audit-history';
        auditList.setAttribute('aria-label', 'Recent security events');
        this.addEventListener(refreshAudit, 'click', async () => {
            refreshAudit.disabled = true;
            try {
                const events = await this.audit.recent();
                auditList.replaceChildren(...events.map(event => {
                    const item = document.createElement('li');
                    item.textContent = new Date(event.timestamp).toLocaleString() + ' — ' + event.action + ': ' + event.outcome;
                    return item;
                }));
                auditStatus.textContent = events.length ? events.length + ' recent events (local, not tamper-proof).' : 'No security events recorded.';
            } catch { auditStatus.textContent = 'Audit history unavailable.'; }
            finally { refreshAudit.disabled = false; }
        });
        content.append(heading, note, scan, status, findings, auditTitle, refreshAudit, auditStatus, auditList);
        this.node.append(content);

        this.toDispose.push(this.permissions.onDidChange(() => {
            this.scanId++;
            findings.replaceChildren();
            status.textContent = 'Access changed. Run a new scan to see results.';
        }));
        this.addEventListener(scan, 'click', () => {
            void this.scanWorkspace(scan, status, findings);
        });
    }

    private async scanWorkspace(
        scan: HTMLButtonElement,
        status: HTMLElement,
        findingsList: HTMLUListElement
    ): Promise<void> {
        const id = ++this.scanId;
        const current = () => !this.isDisposed && this.scanId === id;
        scan.disabled = true;
        findingsList.replaceChildren();
        status.textContent = 'Scanning workspace files...';
        try {
            if (this.permissions.get('workspace-read') === 'deny') {
                throw new Error('Workspace reads are denied by the Permission Dashboard.');
            }
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (roots.length === 0) {
                throw new Error('Open a workspace before scanning for secrets.');
            }
            if (!current()) return;
            const mode = this.permissions.get('workspace-read');
            if (mode === 'deny') throw new Error('Workspace reads are denied.');
            if (mode === 'ask' && !window.confirm('Read files in the first workspace folder for this secret scan?')) {
                status.textContent = 'Scan cancelled.';
                return;
            }
            const findings = await this.security.scanSecrets(roots[0].resource.path.fsPath());
            if (!current() || this.permissions.get('workspace-read') !== mode) return;
            this.renderFindings(findings, findingsList);
            status.textContent = findings.length === 0
                ? 'Scan complete. No likely secret patterns found in scanned files.'
                : `Scan complete. ${findings.length} likely secret pattern${findings.length === 1 ? '' : 's'} found.`;
        } catch (error) {
            if (current()) status.textContent = `Secret scan failed: ${error instanceof Error ? error.message : String(error)}`;
        } finally {
            scan.disabled = false;
        }
    }

    private renderFindings(findings: SecretFinding[], list: HTMLUListElement): void {
        list.replaceChildren();
        for (const finding of findings) {
            const item = document.createElement('li');
            item.textContent = `${finding.file}:${finding.line} — ${finding.rule}`;
            list.append(item);
        }
    }
}
