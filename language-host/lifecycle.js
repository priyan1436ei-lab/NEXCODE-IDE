'use strict';
// LanguageClient.dispose can reject during initialization. A stop owns cleanup
// even when the start promise resolves after a folder or trust change.
class ServerPool {
    generation = 0;
    clients = new Map();
    draining = Promise.resolve();
    async start(label, epoch, factory) {
        await this.draining;
        if (epoch !== this.generation) return false;
        if (this.clients.has(label)) throw new Error(label + ' already started. Stop language servers before restarting.');
        const client = factory();
        const entry = { client, ready: Promise.resolve().then(() => client.start()) };
        this.clients.set(label, entry);
        try {
            await entry.ready;
            return epoch === this.generation;
        } catch (error) {
            if (this.clients.get(label) !== entry) return false;
            this.clients.delete(label);
            await client.dispose();
            throw error;
        }
    }
    stop() {
        this.generation++;
        const active = [...this.clients.values()];
        this.clients.clear();
        const previous = this.draining;
        const drain = async () => {
            await previous;
            const results = await Promise.allSettled(active.map(async ({client, ready}) => {
                await ready.catch(() => undefined);
                await client.dispose();
            }));
            const failed = results.find(item => item.status === 'rejected');
            if (failed) throw failed.reason;
        };
        const task = drain();
        this.draining = task.catch(() => undefined);
        return task;
    }
}
module.exports = { ServerPool };
