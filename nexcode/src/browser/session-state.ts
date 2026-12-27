// Ordered full URIs distinguish same-named folders and a changed primary root.
export class SessionState {
    epoch = 0;
    key = '';
    private identity = '';
    private readonly running = new Map<symbol, { label: string; start: number }>();
    private readonly recent: string[] = [];
    get count(): number { return this.running.size; }
    get history(): readonly string[] { return this.recent.slice(); }
    clearHistory(): void { this.recent.length = 0; }
    // Rendering cost is bounded even when thousands of operations arrive together.
    summary(): string[] {
        const labels: string[] = [];
        const now = performance.now();
        for (const task of this.running.values()) {
            if (labels.length === 6) break;
            labels.push(task.label + ' (' + Math.floor((now - task.start) / 1000) + 's)');
        }
        if (this.count > labels.length) labels.push('+' + (this.count - labels.length) + ' more');
        return labels;
    }
    switchTo(roots: string[], workspace: string, trust: boolean | undefined): boolean {
        const identity = JSON.stringify([workspace, roots, trust]);
        if (identity === this.identity) return false;
        this.identity = identity;
        this.key = roots.length === 1 ? roots[0] : roots.length ? JSON.stringify([workspace, roots]) : '';
        this.epoch++;
        this.running.clear();
        this.clearHistory();
        return true;
    }
    get tasks(): string[] { return Array.from(this.running.values(), task => task.label); }
    start(label: string): (rejected?: boolean) => boolean {
        const id = Symbol();
        const start = performance.now();
        this.running.set(id, { label, start });
        return rejected => {
            if (!this.running.delete(id)) return false;
            const elapsed = Math.round(performance.now() - start);
            this.recent.unshift(label + (rejected ? ' · rejected · ' : ' · finished · ') + elapsed + ' ms');
            if (this.recent.length > 12) this.recent.pop();
            return true;
        };
    }
}
