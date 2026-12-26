import { parseWorkbenchProfile, WorkbenchProfile } from './workbench-profile';

const key = 'nexcode.saved-profiles.v1';
const limit = 20;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function readProfiles(store: Store): WorkbenchProfile[] {
    const raw = store.getItem(key) ?? '[]';
    if (raw.length > 500000) throw new Error('Local profile list is too large.');
    const items: unknown = JSON.parse(raw);
    if (!Array.isArray(items) || items.length > limit) throw new Error('Invalid local profile list.');
    const profiles = items.map(item => parseWorkbenchProfile(JSON.stringify(item)));
    if (new Set(profiles.map(item => item.name)).size !== profiles.length) throw new Error('Duplicate local profile names.');
    return profiles;
}

export function saveDraft(store: Store, text: string, name: string, confirm: (message: string) => boolean): string | undefined {
    const draft = parseWorkbenchProfile(text);
    const item = parseWorkbenchProfile(JSON.stringify({ ...draft, name }));
    const items = readProfiles(store);
    const index = items.findIndex(p => p.name === item.name);
    if (index >= 0) {
        if (!confirm('Replace saved profile “' + item.name + '”?')) return;
        items[index] = item;
    } else {
        if (items.length >= limit) throw new Error('Remove a saved profile before adding more than 20.');
        items.push(item);
    }
    store.setItem(key, JSON.stringify(items));
    return item.name;
}

export function attachSavedProfiles(section: HTMLElement, json: HTMLTextAreaElement,
    display: (text: string) => void, status: HTMLElement): void {
    const heading = document.createElement('h4');
    heading.textContent = 'My profiles';
    const name = document.createElement('input');
    name.maxLength = 80;
    name.placeholder = 'e.g. Python review';
    const saved = document.createElement('select');
    const actions = document.createElement('div');
    actions.className = 'nexcode-profile-actions';
    const notice = document.createElement('p');
    notice.setAttribute('role', 'status');
    const label = (text: string, control: HTMLElement): HTMLLabelElement => {
        const row = document.createElement('label');
        row.textContent = text;
        control.setAttribute('aria-label', text);
        row.append(control);
        return row;
    };
    const add = (title: string, action: () => void): HTMLButtonElement => {
        const button = document.createElement('button');
        button.className = 'theia-button';
        button.type = 'button';
        button.textContent = title;
        button.onclick = () => {
            notice.textContent = '';
            try { action(); } catch (err) { notice.textContent = String(err); }
        };
        actions.append(button);
        return button;
    };
    add('Save draft locally', () => {
        const selected = saveDraft(localStorage, json.value, name.value, message => window.confirm(message));
        if (selected) {
            refresh(selected);
            notice.textContent = 'Saved locally. Editor settings are unchanged.';
        }
    });
    const load = add('Load saved draft', () => {
        const item = readProfiles(localStorage).find(p => p.name === saved.value);
        if (!item) throw new Error('Saved profile no longer exists.');
        display(JSON.stringify(item, null, 2));
        name.value = item.name;
        status.textContent = '';
        notice.textContent = 'Draft loaded. Review it before choosing Apply profile.';
    });
    const remove = add('Delete saved profile', () => {
        const selected = saved.value;
        if (!selected || !window.confirm('Delete saved profile “' + selected + '”?')) return;
        localStorage.setItem(key, JSON.stringify(readProfiles(localStorage).filter(p => p.name !== selected)));
        refresh();
        notice.textContent = 'Saved profile deleted. Current editor settings are unchanged.';
    });
    function refresh(selected?: string): void {
        const items = readProfiles(localStorage);
        saved.replaceChildren(...items.map(item => new Option(item.name, item.name)));
        saved.disabled = load.disabled = remove.disabled = items.length === 0;
        if (selected) saved.value = selected;
    }
    section.append(heading, label('New profile name', name), label('Saved profiles', saved), actions, notice);
    try { refresh(); } catch (err) { notice.textContent = String(err); }
}
