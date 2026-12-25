import { ILogger } from '@theia/core';
import { inject, injectable, named } from '@theia/core/shared/inversify';
import { RawProcess, RawProcessFactory } from '@theia/process/lib/node';
import { SearchInWorkspaceOptions } from '@theia/search-in-workspace/lib/common/search-in-workspace-interface';
import { RipgrepSearchInWorkspaceServer } from '@theia/search-in-workspace/lib/node/ripgrep-search-in-workspace-server';

/** Keep Theia's bundled Rust ripgrep, path resolution, match mapping and cancellation protocol. */
@injectable()
export class NexcodeSearchServer extends RipgrepSearchInWorkspaceServer {
    private readonly active = new Set<RawProcess>();
    private closed = false;

    constructor(
        @inject(ILogger) @named('search-in-workspace:RipgrepSearchInWorkspaceServer') logger: ILogger,
        @inject(RawProcessFactory) factory: RawProcessFactory
    ) {
        super(logger, options => {
            // Path resolution can finish after the renderer has disconnected.
            if (this.closed) throw new Error('Search connection closed.');
            const child = factory(options);
            this.active.add(child);
            const release = (): void => { this.active.delete(child); };
            child.onClose(release);
            child.onError(release);
            // Decode split multibyte characters before Theia assembles newline-delimited JSON.
            child.outputStream.setEncoding('utf8');
            // An unread pipe can block a search on many inaccessible directories.
            child.errorStream.resume();
            return child;
        });
    }

    protected override getArgs(options?: SearchInWorkspaceOptions): string[] {
        const flags = ['--no-config', '--line-buffered'];
        const limit = options?.maxResults;
        // A matching line contributes at least one result. Bound dense files in Rust,
        // retaining Theia's global match cap for repeated matches on the same line.
        if (limit && Number.isSafeInteger(limit) && limit > 0 && !options?.multiline) {
            flags.push('--max-count=' + limit);
        }
        return [...flags, ...super.getArgs(options)];
    }

    override dispose(): void {
        this.closed = true;
        this.setClient(undefined);
        for (const child of this.active) child.kill();
        this.active.clear();
        super.dispose();
    }
}
