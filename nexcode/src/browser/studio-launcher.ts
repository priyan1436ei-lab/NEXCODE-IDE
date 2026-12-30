import { CommandRegistry, MessageService } from '@theia/core/lib/common';
import { toolbarTools } from './toolbar-preferences';

const groups = [
    ['Code & test', ['git', 'language', 'requirements', 'parallel']],
    ['Data & services', ['api', 'database', 'deployment']],
    ['Design & AI', ['architecture', 'design', 'agent', 'model']],
    ['Workspace', ['security', 'permissions', 'settings']]
] as const;

const actions: Record<string, string> = {
    git: 'Branches, commits and diffs', language: 'Diagnostics and code analysis',
    requirements: 'Run tests and review results', parallel: 'Compare project variants',
    api: 'Send HTTP requests', database: 'Explore data and SQL',
    deployment: 'Review deployment plans', architecture: 'Map module dependencies',
    design: 'Preview a local web app', agent: 'Plan and review changes',
    model: 'Configure AI providers', security: 'Review audit activity',
    permissions: 'Manage workspace access', settings: 'Themes, fonts and glass'
};

export function showStudios(commands: CommandRegistry, messages: MessageService): void {
    if (document.querySelector('dialog.nx-studios')) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'nx-studios';
    dialog.setAttribute('aria-label', 'Workspace tools');
    const header = document.createElement('header');
    const heading = document.createElement('h2');
    heading.textContent = 'Workspace tools';
    const close = document.createElement('button');
    close.textContent = 'Close';
    close.onclick = () => dialog.close();
    header.append(heading, close);
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Find a tool';
    search.setAttribute('aria-label', search.placeholder);
    const list = document.createElement('div');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    dialog.append(header, search, list, status);
    const filter = () => {
        list.replaceChildren();
        const query = search.value.trim().toLowerCase();
        for (const [title, ids] of groups) {
            const section = document.createElement('section');
            const group = document.createElement('h3');
            group.textContent = title;
            section.append(group);
            for (const id of ids) {
                const tool = toolbarTools.find(t => t[0] === id);
                const label = tool?.[1] ?? 'Appearance';
                const terms = [title, label, id, actions[id]].join(' ').toLowerCase();
                if (!query.split(/\s+/).every(word => terms.includes(word))) continue;
                const item = document.createElement('button');
                const icon = document.createElement('span');
                icon.className = 'codicon codicon-' + (tool?.[2] ?? 'settings-gear');
                icon.setAttribute('aria-hidden', 'true');
                item.setAttribute('aria-label', label);
                const copy = document.createElement('span');
                copy.textContent = label;
                const hint = document.createElement('small');
                hint.textContent = actions[id];
                copy.append(hint);
                item.append(icon, copy);
                item.onclick = () => {
                    dialog.close();
                    void commands.executeCommand('nexcode.open.' + id).catch(() =>
                        messages.error('Could not open ' + label + '. Try reopening the workspace.'));
                };
                section.append(item);
            }
            if (section.childElementCount > 1) list.append(section);
        }
        const count = list.querySelectorAll('button').length;
        status.textContent = count ? (query ? count + (count === 1 ? ' result' : ' results') : '') : 'No matching tools. Clear the filter to see all tools.';
    };
    search.oninput = filter;
    search.onkeydown = event => {
        if (event.isComposing) return;
        const first = list.querySelector('button');
        if (event.key === 'Enter') { event.preventDefault(); first?.click(); }
        if (event.key === 'ArrowDown') { event.preventDefault(); first?.focus(); }
    };
    list.onkeydown = event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        const buttons = Array.from(list.querySelectorAll('button'));
        const index = buttons.findIndex(button => button === document.activeElement);
        if (index < 0) return;
        event.preventDefault();
        (buttons[index + (event.key === 'ArrowDown' ? 1 : -1)] ?? search).focus();
    };
    filter();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    search.focus();
}
