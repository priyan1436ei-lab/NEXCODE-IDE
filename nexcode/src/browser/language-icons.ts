import { injectable } from '@theia/core/shared/inversify';
import URI from '@theia/core/lib/common/uri';
import { LabelProviderContribution, URIIconReference } from '@theia/core/lib/browser/label-provider';
import { FileStat } from '@theia/filesystem/lib/common/files';

// This catalog controls presentation only. It does not imply a compiler is installed.
const catalog = [
    ['Ada', 'Ad', 'adb ads'], ['Assembly', 'As', 'asm s nasm'], ['Astro', 'At', 'astro'],
    ['Bash', 'Sh', 'sh bash zsh ksh'], ['Batch', 'Bt', 'cmd bat'],
    ['C', 'C', 'c h', '#a0c9ed'], ['C++', 'C+', 'cpp hpp cc cxx hxx hh', '#649efa'],
    ['C#', 'C#', 'cs csx', '#b599ff'], ['Clojure', 'Cl', 'clj cljs cljc edn'],
    ['CMake', 'Cm', 'cmake'], ['COBOL', 'Cb', 'cob cbl'], ['CoffeeScript', 'Cf', 'coffee'],
    ['CSS', 'Cs', 'css', '#92c2ff'], ['D', 'D', 'd di'], ['Dart', 'Dt', 'dart'],
    ['Elixir', 'Ex', 'ex exs'], ['Elm', 'El', 'elm'], ['Erlang', 'Er', 'erl hrl'],
    ['F#', 'F#', 'fs fsx fsi'], ['Fortran', 'Ft', 'f f90 f95 for f03 f08'],
    ['GDScript', 'Gd', 'gd'], ['GLSL', 'Gl', 'glsl vert frag'], ['Go', 'Go', 'go', '#61dded'],
    ['GraphQL', 'Gq', 'gql graphql'], ['Groovy', 'Gr', 'groovy gradle'], ['Haskell', 'Hs', 'hs lhs'],
    ['HTML', '<>', 'html htm xhtml', '#ff9978'], ['INI', 'In', 'ini cfg conf'],
    ['Java', 'Jv', 'java', '#ff9469'], ['JavaScript', 'JS', 'js mjs cjs', '#f9dd51'],
    ['JSON', '{}', 'json jsonc json5 jsonl', '#f3c570'], ['JSX', 'Jx', 'jsx', '#74d9ff'],
    ['Julia', 'Jl', 'jl'], ['Jupyter', 'Ju', 'ipynb'], ['Kotlin', 'Kt', 'kt kts'],
    ['LaTeX', 'Tx', 'tex sty'], ['Less', 'Ls', 'less'], ['Lua', 'Lu', 'lua luau'],
    ['Markdown', 'Md', 'md markdown mdx', '#adc5f0'], ['MATLAB', 'Mt', 'm mat'],
    ['Nim', 'Nm', 'nim nims'], ['Nix', 'Nx', 'nix'], ['Objective-C++', 'Oc', 'mm'],
    ['OCaml', 'Ml', 'ml mli'], ['Pascal', 'Pa', 'pas pp'], ['Perl', 'Pl', 'pl pm'],
    ['PHP', 'Ph', 'php phtml', '#b9aeff'], ['PowerShell', 'PS', 'ps1 psd1 psm1'],
    ['Protobuf', 'Pb', 'proto'], ['Python', 'Py', 'py pyw pyi pyx', '#86bbff'],
    ['R', 'R', 'r rmd'], ['Ruby', 'Rb', 'rb erb rake', '#ff8a92'],
    ['Rust', 'Rs', 'rs', '#ffaf85'], ['Sass', 'Sa', 'sass scss'], ['Scala', 'Sc', 'scala sc'],
    ['Solidity', 'So', 'sol'], ['SQL', 'Sq', 'sql pgsql'], ['Svelte', 'Sv', 'svelte'],
    ['Swift', 'Sw', 'swift', '#ff9673'], ['Terraform', 'Tf', 'tf tfvars hcl'],
    ['TOML', 'Tm', 'toml'], ['TSX', 'T×', 'tsx', '#68dbff'],
    ['TypeScript', 'TS', 'ts mts cts', '#70aeff'], ['Visual Basic', 'Vb', 'vb vbs'],
    ['Vue', 'Vu', 'vue', '#77e4b8'], ['WebAssembly', 'Wa', 'wat wasm'],
    ['XML', 'Xm', 'xml xsl xsd svg'], ['YAML', 'Ym', 'yaml yml'], ['Zig', 'Zg', 'zig zon']
];
const colors = ['#b5baff', '#fbb571', '#fa9abd', '#6bdfc5', '#8bc2fa', '#e5a8ff'];
const defaults = new Map(catalog.map(([name, label, extensions, color], index) =>
    [extensions.split(' ')[0], { name, label, color: color ?? colors[index % colors.length] }] as const));
const aliases = new Map<string, string>();
for (const [, , extensions] of catalog) {
    const names = extensions.split(' ');
    for (const extension of names) aliases.set(extension, names[0]);
}

const storageKey = 'nexcode.icons.v1';
type Badge = { label: string; color: string };
const valid = (value: Badge): boolean => typeof value?.label === 'string' && /^[A-Za-z0-9+#<>×{}]{1,2}$/.test(value.label)
    && typeof value.color === 'string' && /^#[a-f0-9]{6}$/i.test(value.color);

function paint(target: CSSStyleDeclaration, badge: Badge): void {
    const [r, g, b] = [1, 3, 5].map(index => {
        const v = parseInt(badge.color.slice(index, index + 2), 16) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    target.setProperty('--nx-glyph', JSON.stringify(badge.label));
    target.setProperty('--nx-tint', badge.color);
    target.setProperty('--nx-ink', 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff');
}

@injectable()
export class LanguageIcons implements LabelProviderContribution {
    private readonly values = new Map<string, Badge>();
    private readonly styles = new Map<string, CSSStyleDeclaration>();

    constructor() {
        // Stable classes let tab and tree badges update without refreshing either view.
        const style = document.createElement('style');
        document.head.append(style);
        let saved: Record<string, Badge> = {};
        try {
            saved = JSON.parse(localStorage.getItem(storageKey) || '{}') ?? {};
        } catch { /* Use defaults if storage is disabled or corrupt. */ }
        for (const [id, fallback] of defaults) {
            const value = valid(saved[id]) ? saved[id] : fallback;
            this.values.set(id, value);
            const sheet = style.sheet!;
            const rule = sheet.cssRules[sheet.insertRule('.nx-badge-' + id + '{}', sheet.cssRules.length)] as CSSStyleRule;
            this.styles.set(id, rule.style);
            paint(rule.style, value);
        }
    }

    canHandle(element: object): number {
        return element instanceof URI || URIIconReference.is(element) || FileStat.is(element) ? 50 : 0;
    }

    getIcon(element: object): string | undefined {
        const uri = element instanceof URI ? element
            : URIIconReference.is(element) ? (element.id === 'file' ? element.uri : undefined)
            : FileStat.is(element) && element.isFile ? element.resource : undefined;
        const id = uri && aliases.get(uri.path.ext.slice(1).toLowerCase());
        return id ? 'nx-file-badge nx-badge-' + id : undefined;
    }

    controls(): HTMLElement {
        const panel = document.createElement('details');
        panel.className = 'nx-icons';
        const title = document.createElement('summary');
        title.textContent = 'File icons';
        const fields = document.createElement('div');
        const preview = document.createElement('span');
        preview.className = 'nx-file-badge';
        preview.setAttribute('aria-hidden', 'true');
        const language = document.createElement('select');
        for (const [id, value] of defaults) language.add(new Option(value.name, id));
        const label = document.createElement('input');
        label.maxLength = 2;
        label.size = 3;
        const color = document.createElement('input');
        color.type = 'color';
        const save = document.createElement('button');
        save.textContent = 'Save icon';
        const reset = document.createElement('button');
        reset.textContent = 'Reset icon';
        save.className = reset.className = 'theia-button';
        const status = document.createElement('div');
        status.setAttribute('role', 'status');
        const read = (): Badge => ({ label: label.value, color: color.value });
        const refresh = (): void => {
            save.disabled = !valid(read());
            status.textContent = save.disabled ? 'Enter one or two letters, digits or + # < > × { }.' : '';
            if (!save.disabled) paint(preview.style, read());
        };
        const select = (): void => {
            const current = this.values.get(language.value)!;
            label.value = current.label;
            color.value = current.color;
            refresh();
        };
        const apply = (restore: boolean): void => {
            const id = language.value;
            const value = restore ? defaults.get(id)! : read();
            if (!valid(value)) return;
            this.values.set(id, value);
            paint(this.styles.get(id)!, value);
            select();
            try {
                const overrides: Record<string, Badge> = {};
                for (const [key, badge] of this.values) {
                    if (defaults.get(key) !== badge) overrides[key] = { label: badge.label, color: badge.color };
                }
                localStorage.setItem(storageKey, JSON.stringify(overrides));
                status.textContent = defaults.get(id)!.name + (restore ? ' icon reset.' : ' icon saved.');
            } catch { status.textContent = 'Storage unavailable. Applied for this session only.'; }
        };
        language.onchange = select;
        label.oninput = color.oninput = refresh;
        save.onclick = () => apply(false);
        reset.onclick = () => apply(true);
        language.value = 'ts';
        select();
        const field = (text: string, control: HTMLElement): HTMLLabelElement => {
            const wrapper = document.createElement('label');
            control.setAttribute('aria-label', text);
            wrapper.append(text, control);
            return wrapper;
        };
        fields.append(preview, field('Icon language', language), field('Icon label', label), field('Icon color', color), save, reset);
        panel.append(title, fields, status);
        return panel;
    }
}
