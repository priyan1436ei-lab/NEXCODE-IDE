import { injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser';
import { initialLanguageSupport } from './language-support';

@injectable()
export class LanguageWidget extends BaseWidget {
    static readonly ID = 'nexcode.language';

    constructor() {
        super();
        this.id = LanguageWidget.ID;
        this.title.label = 'Languages';
        this.title.caption = 'Initial language intelligence support matrix';
        this.title.iconClass = 'codicon codicon-symbol-namespace';
        this.addClass('nexcode-language-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-language-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Language Intelligence';
        const note = document.createElement('p');
        note.textContent = 'Built-in entries describe Theia/Monaco capabilities already present in the starter. Planned entries are not treated as healthy support.';
        const table = document.createElement('table');
        table.className = 'nexcode-language-table';
        const head = document.createElement('thead');
        head.innerHTML = '<tr><th>Language</th><th>LSP</th><th>DAP</th><th>Completion</th><th>Formatting</th></tr>';
        table.append(head);
        const body = document.createElement('tbody');
        for (const entry of initialLanguageSupport) {
            const row = document.createElement('tr');
            for (const value of [
                entry.language,
                entry.lsp,
                entry.dap,
                entry.completion,
                entry.formatting
            ]) {
                const cell = document.createElement('td');
                cell.textContent = value;
                row.append(cell);
            }
            body.append(row);
        }
        table.append(body);
        content.append(heading, note, table);
        this.node.append(content);
    }
}
