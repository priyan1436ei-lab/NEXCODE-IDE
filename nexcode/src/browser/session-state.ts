// Ordered full URIs distinguish same-named folders and a changed primary root.
export class SessionState {
    epoch = 0;
    key = '';
    private identity = '';
    private readonly running = new Map<symbol, string>();
    switchTo(roots: string[], workspace: string, trust: boolean | undefined): boolean {
        const identity = JSON.stringify([workspace, roots, trust]);
        if (identity === this.identity) return false;
        this.identity = identity;
        this.key = roots.length === 1 ? roots[0] : roots.length ? JSON.stringify([workspace, roots]) : '';
        this.epoch++;
        this.running.clear();
        return true;
    }
    get tasks(): string[] { return [...this.running.values()]; }
    start(label: string): () => boolean {
        const id = Symbol();
        this.running.set(id, label);
        return () => this.running.delete(id);
    }
}
