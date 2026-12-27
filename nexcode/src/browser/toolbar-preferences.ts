// Store only known identifiers. Never use stored values as command names.
export const toolbarTools = [
    ['git', 'Git', 'source-control'],
    ['agent', 'Agent', 'copilot'],
    ['requirements', 'Requirements', 'checklist'],
    ['language', 'Languages', 'symbol-namespace'],
    ['api', 'API', 'globe'],
    ['database', 'Database', 'database'],
    ['design', 'Design', 'preview'],
    ['model', 'AI models', 'circuit-board'],
    ['architecture', 'Architecture', 'organization'],
    ['parallel', 'Parallel Reality', 'git-branch'],
    ['deployment', 'Deployment', 'cloud-upload'],
    ['security', 'Security', 'shield'],
    ['permissions', 'Permissions', 'lock']
] as const;

type Tool = typeof toolbarTools[number][0];
type Toolbar = { density: 'comfortable' | 'compact'; pinned: Tool[] };
const key = 'nexcode.toolbar.v1';

export function parseToolbar(raw: string | null): Toolbar {
    const defaults: Toolbar = { density: 'comfortable', pinned: ['git', 'agent', 'requirements'] };
    try {
        const data = JSON.parse(raw || 'null');
        if (!Array.isArray(data?.pinned)) return defaults;
        const known = toolbarTools.map(([id]) => id).filter(id => data.pinned.includes(id));
        return {
            density: data.density === 'compact' ? 'compact' : 'comfortable',
            pinned: known.length || !data.pinned.length ? known : defaults.pinned
        };
    } catch { return defaults; }
}

export function configureToolbar(
    bar: HTMLElement, trigger: HTMLButtonElement, buttons: Map<Tool, HTMLButtonElement>, fit: () => void
): void {
    let current: Toolbar;
    try { current = parseToolbar(localStorage.getItem(key)); }
    catch { current = parseToolbar(null); }
    const apply = (): void => {
        bar.dataset.density = current.density;
        buttons.forEach((button, id) => { button.hidden = !current.pinned.includes(id); });
        fit();
    };
    apply();
    window.addEventListener('storage', event => {
        if (event.key === key || event.key === null) {
            current = parseToolbar(event.newValue);
            apply();
        }
    });
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.onclick = () => {
        const dialog = document.createElement('dialog');
        dialog.className = 'nx-toolbar-options';
        dialog.setAttribute('aria-labelledby', 'nx-toolbar-title');
        const title = document.createElement('h2');
        title.textContent = 'Workspace toolbar';
        title.id = 'nx-toolbar-title';
        const hint = document.createElement('p');
        hint.textContent = 'Pin tools here or open them from View. Changes apply immediately.';
        const row = document.createElement('label');
        row.append('Toolbar density');
        const density = document.createElement('select');
        density.setAttribute('aria-label', 'Toolbar density');
        density.append(new Option('Comfortable', 'comfortable'), new Option('Compact', 'compact'));
        row.append(density);
        const choices = document.createElement('div');
        const inputs = new Map<Tool, HTMLInputElement>();
        const status = document.createElement('small');
        status.setAttribute('role', 'status');
        const sync = (): void => {
            density.value = current.density;
            inputs.forEach((input, id) => { input.checked = current.pinned.includes(id); });
        };
        const save = (): void => {
            current = {
                density: density.value === 'compact' ? 'compact' : 'comfortable',
                pinned: [...inputs.keys()].filter(id => inputs.get(id)!.checked)
            };
            apply();
            try {
                localStorage.setItem(key, JSON.stringify(current));
                status.textContent = 'Saved on this device.';
            } catch {
                status.textContent = 'Storage unavailable. These changes last until reload.';
            }
        };
        density.onchange = save;
        for (const [id, label] of toolbarTools) {
            const field = document.createElement('label');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.setAttribute('aria-label', 'Show ' + label + ' shortcut');
            input.onchange = save;
            inputs.set(id, input);
            field.append(input, label);
            choices.append(field);
        }
        sync();
        const footer = document.createElement('footer');
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.textContent = 'Reset toolbar';
        reset.onclick = () => { current = parseToolbar(null); sync(); save(); };
        const done = document.createElement('button');
        done.type = 'button';
        done.className = 'theia-button';
        done.textContent = 'Done';
        done.onclick = () => dialog.close();
        footer.append(reset, done);
        dialog.append(title, hint, row, choices, status, footer);
        dialog.onclose = () => { dialog.remove(); trigger.focus(); };
        document.body.append(dialog);
        dialog.showModal();
    };
}
