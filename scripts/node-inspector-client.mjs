// Small protocol client for a caller-owned loopback Node Inspector session.
// This is a qualification utility, not a Debug Adapter Protocol implementation.
export class InspectorClient {
    #socket;
    #nextId = 0;
    #pending = new Map();
    #events = [];
    #waiters = new Map();
    static async connect(url) {
        const parsed = new URL(url);
        if (parsed.protocol !== 'ws:' || parsed.hostname !== '127.0.0.1' || !parsed.port) {
            throw new Error('Inspector must use an explicit local loopback WebSocket.');
        }
        const socket = new WebSocket(url);
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => { socket.close(); reject(new Error('Inspector connection timeout')); }, 5000);
            socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, {once:true});
            socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Inspector connection failed')); }, {once:true});
        });
        return new InspectorClient(socket);
    }
    constructor(socket) {
        this.#socket = socket;
        socket.addEventListener('message', event => {
            const data = JSON.parse(event.data);
            if (data.id !== undefined) {
                const pending = this.#pending.get(data.id);
                if (!pending) return;
                this.#pending.delete(data.id);
                clearTimeout(pending.timer);
                if (data.error) pending.reject(new Error(data.error.message));
                else pending.resolve(data.result);
            } else if (data.method) {
                const waiters = this.#waiters.get(data.method);
                if (waiters?.length) {
                    const waiter = waiters.shift();
                    clearTimeout(waiter.timer);
                    waiter.resolve(data.params);
                } else if (data.method === 'Debugger.paused') {
                    this.#events.push(data);
                    if (this.#events.length > 32) this.#events.shift();
                }
            }
        });
        socket.addEventListener('close', () => {
            for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Inspector closed')); }
            for (const waiters of this.#waiters.values()) for (const waiter of waiters) {
                clearTimeout(waiter.timer); waiter.reject(new Error('Inspector closed'));
            }
            this.#pending.clear();
            this.#waiters.clear();
        });
    }
    send(method, params = {}) {
        return new Promise((resolve, reject) => {
            if (this.#socket.readyState !== WebSocket.OPEN) { reject(new Error('Inspector not open')); return; }
            const id = ++this.#nextId;
            const timer = setTimeout(() => { this.#pending.delete(id); reject(new Error(method+' timed out')); }, 5000);
            this.#pending.set(id, { resolve, reject, timer });
            this.#socket.send(JSON.stringify({id,method,params}));
        });
    }
    waitFor(method) {
        const index = this.#events.findIndex(event => event.method === method);
        if (index >= 0) return Promise.resolve(this.#events.splice(index,1)[0].params);
        return new Promise((resolve,reject) => {
            if (this.#socket.readyState !== WebSocket.OPEN) { reject(new Error('Inspector not open')); return; }
            const waiters = this.#waiters.get(method) ?? [];
            const waiter = {resolve,reject,timer:setTimeout(() => {
                const index = waiters.indexOf(waiter);
                if (index >= 0) waiters.splice(index,1);
                reject(new Error(method+' timed out'));
            },5000)};
            waiters.push(waiter);
            this.#waiters.set(method,waiters);
        });
    }
    close() { this.#socket.close(); }
}
