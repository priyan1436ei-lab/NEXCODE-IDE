import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry } from '@theia/core/lib/common';
import { VSXExtensionsContribution } from '@theia/vsx-registry/lib/browser/vsx-extensions-contribution';
import { VSXExtensionsSearchModel } from '@theia/vsx-registry/lib/browser/vsx-extensions-search-model';
import { VSXEnvironment } from '@theia/vsx-registry/lib/common/vsx-environment';
import { SecurityService } from '../common/security-service';
import { HostedPluginSupport } from '@theia/plugin-ext/lib/hosted/browser/hosted-plugin';
import { categories, filterExtensions } from './extension-catalog';
import { PermissionService } from './permission-service';
import { WorkspaceSession } from './workspace-session';

@injectable()
export class ExtensionDiscovery implements CommandContribution {
    constructor(
        @inject(HostedPluginSupport) private readonly plugins: HostedPluginSupport,
        @inject(VSXExtensionsContribution) private readonly view: VSXExtensionsContribution,
        @inject(VSXExtensionsSearchModel) private readonly search: VSXExtensionsSearchModel,
        @inject(VSXEnvironment) private readonly environment: VSXEnvironment,
        @inject(SecurityService) private readonly security: SecurityService,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(WorkspaceSession) private readonly session: WorkspaceSession
    ) {}

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand({ id: 'nexcode.discoverExtensions', label: 'NEXCODE: Discover Extensions' }, {
            execute: () => this.show()
        });
    }

    private show(): void {
        if (document.querySelector('dialog.nx-discovery')) return;
        const panel = document.createElement('dialog');
        panel.className = 'nx-discovery';
        panel.setAttribute('aria-label', 'Discover Extensions');
        const title = document.createElement('h2');
        title.textContent = 'Discover Extensions';
        title.style.margin = '0';
        const info = document.createElement('p');
        info.textContent = 'Filter topics offline. Search the configured registry (Open VSX by default) to check availability, compatibility and publishers. No extensions are installed here.';
        const toolbar = document.createElement('div');
        toolbar.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
        const filter = document.createElement('input');
        filter.type = 'search';
        filter.placeholder = 'Filter by language or tool';
        filter.maxLength = 100;
        filter.className = 'theia-input';
        filter.style.flex = '1 1 180px';
        filter.setAttribute('aria-label', 'Filter extensions');
        const category = document.createElement('select');
        category.setAttribute('aria-label', 'Extension category');
        category.add(new Option('All categories', ''));
        for (const name of categories) category.add(new Option(name, name));
        const close = document.createElement('button');
        close.className = 'theia-button';
        close.textContent = 'Close';
        close.onclick = () => panel.close();
        const mode = document.createElement('select');
        mode.setAttribute('aria-label', 'Extension source');
        mode.add(new Option('Browse topics', 'topics'));
        mode.add(new Option('Installed', 'local'));
        const reset = document.createElement('button');
        reset.className = 'theia-button';
        reset.textContent = 'Clear filters';
        toolbar.append(mode, filter, category, reset, close);
        const topicInfo = info.textContent;
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        const results = document.createElement('div');
        results.style.cssText = 'max-height:55vh;overflow:auto';
        const epoch = this.session.epoch;
        const onSwitch = this.session.onDidSwitch(() => panel.close());
        const onPermission = this.permissions.onDidChange(() => panel.close());
        panel.onclose = () => { onSwitch.dispose(); onPermission.dispose(); onPlugins.dispose(); panel.remove(); };
        let busy = false;
        const allowed = async () => {
            if (await this.security.managedNetworkMode() !== 'unmanaged' || this.permissions.get('network') === 'deny') {
                status.textContent = 'Registry search blocked by network policy. You can still browse these topics offline.';
                return false;
            }
            return panel.open && this.session.epoch === epoch;
        };
        const lookup = async (query: string) => {
            if (busy) return;
            busy = true;
            results.inert = true;
            filter.disabled = category.disabled = reset.disabled = mode.disabled = true;
            status.textContent = 'Checking registry access…';
            try {
                if (!await allowed()) return;
                const target = new URL(await this.environment.getRegistryUri());
                if (target.protocol !== 'https:' || target.username || target.password) {
                    status.textContent = 'Only HTTPS registries without embedded credentials are supported.';
                    return;
                }
                if (!panel.open) return;
                if (!window.confirm('Search ' + target.origin + ' for “' + query + '”? The Extensions view may fetch registry metadata.')) {
                    status.textContent = 'Registry search cancelled.';
                    return;
                }
                status.textContent = 'Opening Extensions…';
                if (!await allowed()) return;
                await this.view.openView({ activate: true });
                if (!await allowed()) return;
                this.search.query = query;
                panel.close();
            } catch {
                status.textContent = 'Could not verify or open the registry. Check your network policy and registry settings.';
            } finally {
                busy = false;
                results.inert = false;
                filter.disabled = category.disabled = reset.disabled = mode.disabled = false;
            }
        };
        const render = () => {
            const local = mode.value === 'local';
            category.hidden = local;
            info.textContent = local ? 'Loaded extensions reported by this window, including built-ins. Filter by name, publisher or version.' : topicInfo;
            filter.placeholder = local ? 'Name or publisher' : 'Filter by language or tool';
            if (local) {
                results.replaceChildren();
                const words = filter.value.trim().toLowerCase().split(/\s+/);
                const installed = this.plugins.plugins.map(plugin => plugin.model)
                    .filter(m => words.every(word => [m.displayName, m.id, m.version].join(' ').toLowerCase().includes(word)))
                    .sort((a,b) => a.id.localeCompare(b.id));
                status.textContent = installed.length ? installed.length + ' loaded' :
                    filter.value.trim() ? 'No matching extensions. Clear filters to start over.' : 'No loaded extensions reported yet.';
                for (const item of installed) {
                    const row = document.createElement('div');
                    row.className = 'nx-discovery-result';
                    const name = document.createElement('strong');
                    name.textContent = item.displayName || item.name;
                    const version = document.createElement('span');
                    version.textContent = item.id + ' · ' + item.version;
                    row.append(name, version);
                    results.append(row);
                }
                return;
            }
            const matches = filterExtensions(filter.value, category.value);
            status.textContent = matches.length ? matches.length + (matches.length === 1 ? ' topic' : ' topics') : 'No matches. Try a different category or filter.';
            results.replaceChildren();
            results.scrollTop = 0;
            for (const item of matches) {
                const row = document.createElement('div');
                row.className = 'nx-discovery-result';
                const name = document.createElement('span');
                name.textContent = item.label + ' · ' + item.category;
                const button = document.createElement('button');
                button.className = 'theia-button';
                button.textContent = 'Search registry';
                button.setAttribute('aria-label', 'Search registry for ' + item.label);
                button.onclick = () => void lookup(item.query);
                row.append(name, button);
                results.append(row);
            }
        };
        const onPlugins = this.plugins.onDidChangePlugins(() => { if (mode.value === 'local') render(); });
        filter.oninput = category.onchange = render;
        mode.onchange = reset.onclick = () => {
            filter.value = category.value = '';
            render();
            filter.focus();
        };
        filter.onkeydown = event => {
            if (event.key !== 'Enter' || event.isComposing || mode.value !== 'topics') return;
            event.preventDefault();
            const buttons = results.querySelectorAll('button');
            if (buttons.length === 1) buttons[0].click();
            else buttons[0]?.focus();
        };
        panel.append(title, info, toolbar, status, results);
        document.body.append(panel);
        render();
        panel.showModal();
        filter.focus();
    }
}
