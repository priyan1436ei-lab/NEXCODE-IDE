import { CommandRegistry, MessageService } from '@theia/core/lib/common';
import { toolbarTools } from './toolbar-preferences';

const groups = [
    ['Code & test', ['git', 'language', 'requirements', 'parallel']],
    ['Data & services', ['api', 'database', 'deployment']],
    ['Design & AI', ['architecture', 'design', 'agent', 'model']],
    ['Workspace', ['security', 'permissions', 'settings']]
] as const;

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
                if (!(title + ' ' + label + ' ' + id).toLowerCase().includes(query)) continue;
                const item = document.createElement('button');
                const icon = document.createElement('span');
                icon.className = 'codicon codicon-' + (tool?.[2] ?? 'settings-gear');
                icon.setAttribute('aria-hidden', 'true');
                item.append(icon, label);
                item.onclick = () => {
                    dialog.close();
                    void commands.executeCommand('nexcode.open.' + id).catch(() =>
                        messages.error('Could not open ' + label + '. Try reopening the workspace.'));
                };
                section.append(item);
            }
            if (section.childElementCount > 1) list.append(section);
        }
        status.textContent = list.childElementCount ? '' : 'No matching tools. Clear the filter to see all tools.';
    };
    search.oninput = filter;
    search.onkeydown = event => {
        if (event.isComposing) return;
        const first = list.querySelector('button');
        if (event.key === 'Enter') { event.preventDefault(); first?.click(); }
        if (event.key === 'ArrowDown') { event.preventDefault(); first?.focus(); }
    };
    filter();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    search.focus();
}
