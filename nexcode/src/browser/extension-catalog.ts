// Fixed registry searches, not package endorsements. Never forward a local search or workspace path.
const topics = {
    Languages: ['Python', 'Rust|rust-analyzer', 'Go|golang', 'Java', 'C and C++|clangd', 'C#|csharp', 'Ruby', 'PHP', 'Kotlin',
        'Swift', 'Dart', 'Scala|metals', 'Lua', 'Elixir', 'Haskell', 'Zig', 'R language|r language', 'Julia', 'PowerShell', 'Bash|shellcheck'],
    Web: ['HTML', 'CSS', 'JavaScript', 'TypeScript', 'React|react snippets', 'Vue|vue language', 'Svelte', 'Angular', 'Tailwind CSS', 'Astro', 'GraphQL', 'SCSS'],
    Quality: ['ESLint', 'Prettier', 'Ruff', 'Biome', 'Stylelint', 'EditorConfig', 'Spell checker', 'Jest', 'Vitest', 'Playwright', 'Code coverage|coverage gutters'],
    Data: ['SQL|sqltools', 'SQLite', 'PostgreSQL', 'MySQL', 'MongoDB', 'CSV|rainbow csv', 'JSON', 'YAML', 'TOML', 'XML', 'Prisma'],
    Infrastructure: ['Docker', 'Kubernetes', 'Terraform', 'Ansible', 'GitHub Actions', 'Git history', 'Makefile', 'CMake', 'REST client', 'OpenAPI'],
    Design: ['Markdown', 'Mermaid', 'PlantUML', 'SVG preview', 'File icons|icon theme', 'Light themes|light theme', 'Dark themes|dark theme', 'High contrast']
};
export const categories = Object.keys(topics);
export const searches: { label: string; category: string; query: string }[] = [];
for (const [category, entries] of Object.entries(topics)) {
    for (const entry of entries) {
        const [label, query = label.toLowerCase()] = entry.split('|');
        searches.push({ label, category, query });
    }
}
export function filterExtensions(input: string, category: string) {
    const words = input.toLowerCase().trim().split(/\s+/);
    return searches.filter(item => (!category || category === item.category) &&
        words.every(word => (item.label + ' ' + item.query + ' ' + item.category).toLowerCase().includes(word)));
}
