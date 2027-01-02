import { StudioWidget } from './studio-widget';
import { WorkspaceSession } from './workspace-session';
import { inject, injectable } from '@theia/core/shared/inversify';
import { open, OpenerService } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { PermissionService } from './permission-service';
import { GitService, GitStashEntry, GitStatusEntry } from '../common/git-service';
import { CheckpointService } from '../common/checkpoint-service';

@injectable()
export class GitWidget extends StudioWidget {
    static readonly ID = 'nexcode.git';

    constructor(
        @inject(GitService) private readonly git: GitService,
        @inject(WorkspaceSession) session: WorkspaceSession,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(OpenerService) private readonly openerService: OpenerService,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(CheckpointService) private readonly checkpoints: CheckpointService
    ) {
        super();
        this.id = GitWidget.ID;
        this.title.label = 'Git';
        this.title.caption = 'Status, diff, log and local commits';
        this.title.iconClass = 'codicon codicon-source-control';
        this.addClass('nexcode-git-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-git-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Version Control';
        const newBranchName = document.createElement('input');
        newBranchName.setAttribute('aria-label', 'New Git branch');
        newBranchName.placeholder = 'New branch name';
        const createBranch = document.createElement('button');
        createBranch.className = 'theia-button';
        createBranch.type = 'button';
        createBranch.textContent = 'Create Branch';
        const branch = document.createElement('select');
        branch.setAttribute('aria-label', 'Git branch');
        const switchBranch = document.createElement('button');
        switchBranch.className = 'theia-button';
        switchBranch.type = 'button';
        switchBranch.textContent = 'Switch Branch';
        const deleteBranch = document.createElement('button');
        deleteBranch.className = 'theia-button';
        deleteBranch.type = 'button';
        deleteBranch.textContent = 'Delete Selected Branch';
        const refresh = document.createElement('button');
        refresh.className = 'theia-button';
        refresh.type = 'button';
        refresh.textContent = 'Refresh';
        const filePath = document.createElement('input');
        filePath.setAttribute('aria-label', 'Git file path');
        filePath.placeholder = 'Relative file path';
        filePath.title = 'Path relative to the workspace root';
        const stagedDiffLabel = document.createElement('label');
        const stagedDiff = document.createElement('input');
        stagedDiff.type = 'checkbox';
        stagedDiff.setAttribute('aria-label', 'Review staged diff');
        stagedDiffLabel.append(stagedDiff, document.createTextNode('Review staged diff'));
        const reviewDiff = document.createElement('button');
        reviewDiff.className = 'theia-button';
        reviewDiff.type = 'button';
        reviewDiff.textContent = 'Review Diff';
        const openFile = document.createElement('button');
        openFile.className = 'theia-button';
        openFile.type = 'button';
        openFile.textContent = 'Open Selected File';
        const resolveOurs = document.createElement('button');
        resolveOurs.className = 'theia-button';
        resolveOurs.type = 'button';
        resolveOurs.textContent = 'Resolve with Current Branch';
        const resolveTheirs = document.createElement('button');
        resolveTheirs.className = 'theia-button';
        resolveTheirs.type = 'button';
        resolveTheirs.textContent = 'Resolve with Incoming Branch';
        const stage = document.createElement('button');
        stage.className = 'theia-button';
        stage.type = 'button';
        stage.textContent = 'Stage File';
        const unstage = document.createElement('button');
        unstage.className = 'theia-button';
        unstage.type = 'button';
        unstage.textContent = 'Unstage File';
        const commitInput = document.createElement('input');
        commitInput.setAttribute('aria-label', 'Commit message');
        commitInput.placeholder = 'Commit message';
        const commit = document.createElement('button');
        commit.className = 'theia-button';
        commit.type = 'button';
        commit.textContent = 'Commit Staged';
        const fetch = document.createElement('button');
        fetch.className = 'theia-button';
        fetch.type = 'button';
        fetch.textContent = 'Fetch Remotes';
        const pull = document.createElement('button');
        pull.className = 'theia-button';
        pull.type = 'button';
        pull.textContent = 'Pull (Fast-forward only)';
        const push = document.createElement('button');
        push.className = 'theia-button';
        push.type = 'button';
        push.textContent = 'Push Current Branch';
        const remote = document.createElement('select');
        remote.setAttribute('aria-label', 'Git remote for branch publishing');
        const publish = document.createElement('button');
        publish.className = 'theia-button';
        publish.type = 'button';
        publish.textContent = 'Publish Branch';
        const stashChanges = document.createElement('button');
        stashChanges.className = 'theia-button';
        stashChanges.type = 'button';
        stashChanges.textContent = 'Stash Tracked Changes';
        const stashSelect = document.createElement('select');
        stashSelect.setAttribute('aria-label', 'Saved Git stash');
        stashSelect.append(new Option('No saved stashes', ''));
        const applyStash = document.createElement('button');
        applyStash.className = 'theia-button';
        applyStash.type = 'button';
        applyStash.textContent = 'Apply Stash';
        const tagName = document.createElement('input');
        tagName.setAttribute('aria-label', 'Git tag name');
        tagName.maxLength = 120;
        tagName.placeholder = 'Tag name';
        const tagMessage = document.createElement('input');
        tagMessage.setAttribute('aria-label', 'Git tag annotation');
        tagMessage.maxLength = 500;
        tagMessage.placeholder = 'Tag annotation';
        const createTag = document.createElement('button');
        createTag.className = 'theia-button';
        createTag.type = 'button';
        createTag.textContent = 'Create Annotated Tag';
        const pushTag = document.createElement('button');
        pushTag.className = 'theia-button';
        pushTag.type = 'button';
        pushTag.textContent = 'Push Tag';
        const syncActions = document.createElement('div');
        syncActions.className = 'nx-git-actions';
        syncActions.append(fetch, pull, push, remote, publish, stashChanges, stashSelect, applyStash,
            tagName, tagMessage, createTag, pushTag);
        const status = document.createElement('p');
        status.className = 'nexcode-git-status';
        status.setAttribute('role', 'status');
        const result = document.createElement('pre');
        result.className = 'nexcode-git-result';
        const filter = document.createElement('input');
        filter.type = 'search';
        filter.placeholder = 'Filter paths';
        filter.setAttribute('aria-label', 'Filter changed paths');
        const count = document.createElement('div');
        count.setAttribute('role', 'status');
        const rows = document.createElement('div');
        rows.className = 'nexcode-git-paths';
        rows.setAttribute('role', 'group');
        rows.setAttribute('aria-label', 'Changed files');
        const pager = document.createElement('div');
        const previous = document.createElement('button');
        const next = document.createElement('button');
        previous.type = next.type = 'button';
        previous.className = next.className = 'theia-button';
        previous.textContent = 'Previous paths';
        next.textContent = 'Next paths';
        const range = document.createElement('p');
        range.setAttribute('role', 'status');
        pager.append(range, previous, next);
        const feedback = document.createElement('p');
        feedback.setAttribute('role', 'status');
        const branches = document.createElement('details');
        const branchTitle = document.createElement('summary');
        branchTitle.textContent = 'Manage branches';
        deleteBranch.title = deleteBranch.textContent;
        deleteBranch.setAttribute('aria-label', deleteBranch.textContent);
        deleteBranch.textContent = 'Delete branch';
        branches.append(branchTitle, branch, switchBranch, deleteBranch, newBranchName, createBranch);
        const resolution = document.createElement('div');
        resolution.hidden = true;
        resolution.append(resolveOurs, resolveTheirs);
        const actions = document.createElement('div');
        actions.className = 'nx-git-actions';
        actions.append(reviewDiff, openFile);
        const staging = document.createElement('div');
        staging.className = 'nx-git-actions';
        staging.append(stage, unstage);
        for (const [button, short] of [[openFile, 'Open file'], [resolveOurs, 'Use current'], [resolveTheirs, 'Use incoming'],
            [stage, 'Stage'], [unstage, 'Unstage'], [reviewDiff, 'Diff']] as const) {
            button.title = button.textContent!;
            button.setAttribute('aria-label', button.title);
            button.textContent = short;
        }
        const title = document.createElement('header');
        title.append(heading, refresh);
        heading.textContent = 'Changes';
        feedback.className = 'nx-git-feedback';
        result.tabIndex = 0;
        result.setAttribute('aria-label', 'Git review');
        // Keep the disclosure stationary while the asynchronous status wraps.
        content.append(title, branches, status, filter, count, rows, pager, filePath, stagedDiffLabel,
            actions, resolution, feedback, result, staging, commitInput, commit, syncActions);
        this.node.append(content);

        let generation = 0;
        let action = 0;
        let diffSequence = 0;
        const reflectSelection = () => {
            rows.querySelectorAll<HTMLButtonElement>('.nexcode-git-path').forEach(button => {
                const selected = button.dataset.path === filePath.value && (button.dataset.kind === 'staged') === stagedDiff.checked;
                button.setAttribute('aria-pressed', String(selected));
            });
        };
        let scope: string | undefined;
        let ready = false;
        let writing = false;
        let currentBranch = '';
        let remotes: string[] = [];
        let remoteKey = '';
        let stashes: GitStashEntry[] = [];
        let stashKey = '';
        let tags: string[] = [];
        let outcome = '';
        let preview = false;
        const pageSize = 100;
        let offset = 0;
        let changes: GitStatusEntry[] = [];
        let conflictPaths = new Set<string>();
        let branchKey = '';
        let rowKey = '';
        let inspecting = false;
        let queued = false;
        let readMode = this.permissions.get('workspace-read');
        const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);
        const unlocked = (): void => {
            for (const control of [createBranch, switchBranch, deleteBranch, stage, unstage, resolveOurs,
                resolveTheirs, commit, reviewDiff, openFile, filePath, branch, newBranchName, commitInput, stagedDiff]) {
                control.disabled = !ready || writing;
            }
            for (const control of [fetch, pull, push]) {
                control.disabled = !ready || writing || this.permissions.get('network') === 'deny';
            }
            remote.disabled = !ready || writing || !remotes.length;
            publish.disabled = !ready || writing || this.permissions.get('network') === 'deny'
                || !currentBranch || currentBranch === '(detached HEAD)' || !remotes.includes(remote.value);
            stashChanges.disabled = !ready || writing || this.permissions.get('workspace-edit') === 'deny';
            stashSelect.disabled = !ready || writing || !stashes.length;
            applyStash.disabled = !ready || writing || this.permissions.get('workspace-edit') === 'deny'
                || !stashes.some(entry => entry.oid === stashSelect.value);
            tagName.disabled = tagMessage.disabled = !ready || writing;
            createTag.disabled = !ready || writing || this.permissions.get('workspace-edit') === 'deny'
                || !tagName.value.trim() || !tagMessage.value.trim();
            pushTag.disabled = !ready || writing || this.permissions.get('network') === 'deny'
                || !tagName.value.trim() || !remotes.includes(remote.value);
            refresh.disabled = writing;
            rows.inert = pager.inert = writing;
        };
        const clear = (): void => {
            generation++;
            action++;
            ready = writing = preview = false;
            currentBranch = '';
            remotes = [];
            remoteKey = '';
            stashes = [];
            stashKey = '';
            tags = [];
            remote.replaceChildren();
            stashSelect.replaceChildren(new Option('No saved stashes', ''));
            tagName.value = tagMessage.value = '';
            outcome = '';
            scope = undefined;
            inspecting = queued = false;
            rowKey = branchKey = '';
            changes = [];
            filter.value = count.textContent = '';
            count.hidden = true;
            conflictPaths.clear();
            resolution.hidden = true;
            offset = 0;
            pager.hidden = true;
            range.textContent = '';
            filePath.value = commitInput.value = newBranchName.value = '';
            stagedDiff.checked = false;
            branch.replaceChildren();
            rows.replaceChildren();
            result.textContent = status.textContent = feedback.textContent = '';
            unlocked();
        };
        const request = (background = false): (() => boolean) => {
            // Refreshing a preview must not cancel navigation initiated by a click.
            const id = background ? action : ++action;
            const epoch = session.epoch;
            const folder = scope;
            return () => !this.isDisposed && epoch === session.epoch && folder === scope && id === action;
        };
        const renderPatch = (diff: string): void => {
            // Retain keyboard focus and scroll position when polling unchanged patches.
            if (result.textContent === diff) return;
            const fragment = document.createDocumentFragment();
            const headers = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@[^\n]*/gm;
            let match: RegExpExecArray | null;
            let cursor = 0;
            let count = 0;
            // Keep the remaining patch as text for exceptionally large diffs.
            while (count < 500 && (match = headers.exec(diff))) {
                fragment.append(diff.slice(cursor, match.index));
                cursor = headers.lastIndex;
                let line = Math.max(1, Number(match[1]));
                // The hunk header includes unchanged leading context.
                let offset = cursor + 1;
                while (diff[offset] === ' ') {
                    const end = diff.indexOf('\n', offset);
                    if (end < 0) break;
                    offset = end + 1;
                    line++;
                }
                const jump = document.createElement('button');
                jump.type = 'button';
                jump.className = 'nexcode-git-hunk';
                jump.textContent = match[0];
                jump.title = 'Open working file near line ' + line;
                jump.setAttribute('aria-label', 'Change ' + (++count) + ' — ' + jump.title);
                jump.onclick = () => { void openSelected(line); };
                fragment.append(jump);
            }
            fragment.append(diff.slice(cursor));
            result.replaceChildren(fragment);
            // Show the code before the file headers. Keep the complete patch
            // available by scrolling up, without stealing keyboard focus.
            const first = result.querySelector<HTMLElement>('.nexcode-git-hunk');
            result.scrollTop = first ? first.getBoundingClientRect().top - result.getBoundingClientRect().top
                + result.scrollTop - 8 : 0;
        };
        const review = async (background = false): Promise<void> => {
            if (!ready || writing || !scope) return;
            const access = this.permissions.get('workspace-read');
            if (access === 'deny' || (access === 'ask' && !window.confirm('Read this file diff?'))) return;
            const valid = request(background);
            const sequence = ++diffSequence;
            const current = () => valid() && sequence === diffSequence;
            reflectSelection();
            const path = filePath.value;
            const staged = stagedDiff.checked;
            const mode = staged ? 'staged' : 'unstaged';
            if (!background) {
                result.textContent = '';
                feedback.textContent = 'Loading diff…';
            }
            preview = true;
            try {
                const diff = await this.git.diffFile(scope, path, staged);
                if (!current()) return;
                renderPatch(diff || `No ${mode} diff for ${path}.`);
                if (!background || feedback.textContent === 'Loading diff…') {
                    feedback.textContent = `Reviewed ${mode} diff for ${path}.`;
                    result.scrollIntoView({ block: 'nearest' });
                }
            } catch (error) {
                if (current()) {
                    result.textContent = '';
                    feedback.textContent = 'Diff review failed: ' + errorText(error);
                }
            }
        };
        const appendRow = (fragment: DocumentFragment, path: string, kind: string): void => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'nexcode-git-path';
            const name = document.createElement('strong');
            name.textContent = path;
            const state = document.createElement('span');
            state.textContent = kind;
            button.append(name, state);
            button.title = path;
            button.dataset.path = path;
            button.dataset.kind = kind;
            button.setAttribute('aria-label', 'Review ' + kind + ' diff for ' + path);
            button.onclick = () => {
                filePath.value = path;
                resolution.hidden = !conflictPaths.has(path);
                stagedDiff.checked = kind === 'staged';
                void review();
            };
            fragment.append(button);
        };
        // Bound DOM work even when generated files add thousands of paths.
        const renderPage = (start: number): void => {
            const query = filter.value.trim().toLowerCase().split('\\').join('/');
            const paths = query ? changes.filter(entry => entry.path.toLowerCase().includes(query)) : changes;
            count.hidden = !query;
            count.textContent = query ? paths.length + ' of ' + changes.length + ' paths match' : '';
            const last = Math.max(0, Math.ceil(paths.length / pageSize) - 1);
            offset = Math.max(0, Math.min(start, last * pageSize));
            const end = Math.min(paths.length, offset + pageSize);
            const fragment = document.createDocumentFragment();
            for (const entry of paths.slice(offset, end)) {
                if (conflictPaths.has(entry.path)) appendRow(fragment, entry.path, 'conflict');
                else if (entry.status === '??') appendRow(fragment, entry.path, 'untracked');
                else {
                    if (entry.status[0] !== ' ') appendRow(fragment, entry.path, 'staged');
                    if (entry.status[1] !== ' ') appendRow(fragment, entry.path, 'unstaged');
                }
            }
            rows.replaceChildren(fragment);
            reflectSelection();
            pager.hidden = paths.length <= pageSize;
            range.textContent = pager.hidden ? '' : (offset + 1) + '–' + end + ' of ' + paths.length + ' paths';
            previous.disabled = !offset;
            next.disabled = end === paths.length;
        };
        filter.oninput = () => { renderPage(0); rows.scrollTop = 0; };
        filter.onkeydown = event => {
            if (event.key === 'Enter' && !event.isComposing) {
                event.preventDefault();
                rows.querySelector('button')?.click();
            }
        };
        previous.onclick = () => { renderPage(offset - pageSize); rows.scrollTop = 0; };
        next.onclick = () => { renderPage(offset + pageSize); rows.scrollTop = 0; };
        const refreshGit = async (automatic = false): Promise<void> => {
            if (writing) return;
            if (this.permissions.get('workspace-read') === 'deny') {
                clear();
                status.textContent = 'Workspace read permission denied.';
                return;
            }
            if (this.permissions.get('workspace-read') === 'ask') {
                if (automatic && !outcome) return;
                if (!window.confirm('Inspect Git status and history for this workspace?')) { clear(); return; }
            }
            // Keep one trailing event so slow Git reads can finish during event storms.
            if (automatic && inspecting) { queued = true; return; }
            inspecting = true;
            const epoch = session.epoch;
            const ticket = ++generation;
            const current = (): boolean => !this.isDisposed && epoch === session.epoch && generation === ticket;
            if (!automatic) {
                action++;
                preview = false;
                feedback.textContent = '';
                status.textContent = 'Reading Git state...';
            }
            const initialAction = action;
            try {
                const root = await this.root();
                if (!current()) return;
                if (!root) { clear(); status.textContent = 'Open one Git workspace folder.'; return; }
                if (scope && scope !== root) { clear(); void refreshGit(); return; }
                scope = root;
                const git = await this.git.inspect(root);
                if (!current() || scope !== root) return;
                currentBranch = git.branch;
                remotes = git.remotes;
                stashes = git.stashes;
                tags = git.tags;
                const nextRemoteKey = JSON.stringify(remotes);
                if (remoteKey !== nextRemoteKey) {
                    const options = document.createDocumentFragment();
                    for (const name of remotes) options.append(new Option(name, name));
                    remote.replaceChildren(options);
                    remoteKey = nextRemoteKey;
                }
                if (!remotes.includes(remote.value)) remote.value = remotes[0] ?? '';
                const nextStashKey = JSON.stringify(stashes);
                if (stashKey !== nextStashKey) {
                    const options = stashes.length
                        ? stashes.map(entry => new Option(`${entry.ref}: ${entry.summary}`, entry.oid))
                        : [new Option('No saved stashes', '')];
                    stashSelect.replaceChildren(...options);
                    stashKey = nextStashKey;
                }
                if (!stashes.some(entry => entry.oid === stashSelect.value)) {
                    stashSelect.value = stashes[0]?.oid ?? '';
                }
                const selected = branch.value;
                const nextBranches = JSON.stringify(git.branches);
                if (branchKey !== nextBranches) {
                    const options = document.createDocumentFragment();
                    for (const name of git.branches) options.append(new Option(name, name));
                    branch.replaceChildren(options);
                    branchKey = nextBranches;
                }
                branch.value = git.branches.includes(selected) ? selected : git.branch;
                const conflicts = new Set(git.conflicts.map(entry => entry.path));
                resolution.hidden = !conflicts.has(filePath.value);
                const nextKey = JSON.stringify(git.status);
                if (rowKey !== nextKey) {
                    changes = git.status;
                    conflictPaths = conflicts;
                    renderPage(offset);
                    rowKey = nextKey;
                }
                if (filePath.value && !git.status.some(entry => entry.path === filePath.value)
                    && document.activeElement !== filePath && initialAction === action) {
                    filePath.value = '';
                    reflectSelection();
                    feedback.textContent = '';
                    preview = false;
                    action++;
                }
                if (!preview) {
                    result.textContent = ['BRANCH', git.branch, '', 'CONFLICTS',
                        git.conflicts.map(entry => entry.status + ' ' + entry.path).join('\n') || 'none',
                        '', 'UPSTREAM', git.tracking
                            ? `${git.tracking.name} (ahead ${git.tracking.ahead}, behind ${git.tracking.behind})`
                            : 'not configured',
                        '', 'STAGED DIFF STAT', git.stagedDiff || 'no staged diff', '', 'DIFF STAT', git.diff || 'no unstaged diff', '', 'RECENT COMMITS',
                            git.log.join('\n') || 'no commits', '', 'RECENT HEAD REFLOG',
                            git.reflog.join('\n') || 'no reflog entries',
                            '', 'LOCAL TAGS (latest 100)',
                            tags.join('\n') || 'no tags'].join('\n');
                } else if (automatic && initialAction === action) {
                    await review(true);
                    if (!current()) return;
                }
                const suffix = conflicts.size ? ` • ${conflicts.size} conflict${conflicts.size === 1 ? '' : 's'}` : '';
                const tracking = git.tracking
                    ? ` • ${git.tracking.name} (ahead ${git.tracking.ahead}, behind ${git.tracking.behind})`
                    : '';
                status.textContent = `On ${git.branch} • ${git.status.length} changed path${git.status.length === 1 ? '' : 's'}${tracking}${suffix}`;
                if (outcome) {
                    feedback.textContent = outcome;
                    outcome = '';
                }
                ready = true;
                unlocked();
            } catch (error) {
                if (!current()) return;
                const completed = outcome;
                clear();
                feedback.textContent = completed;
                status.textContent = 'Git inspection failed: ' + errorText(error);
            } finally {
                if (current()) {
                    inspecting = false;
                    if (queued) { queued = false; void refreshGit(true); }
                }
            }
        };
        const mutate = async (
            question: string,
            failure: string,
            run: (root: string, current: () => boolean) => Promise<string>,
            options: { network?: boolean; workspaceEdit?: boolean } = {}
        ): Promise<void> => {
            if (!scope || !ready || writing) return;
            if (options.network && this.permissions.get('network') === 'deny') {
                feedback.textContent = 'Blocked: network permission is denied.';
                return;
            }
            if (options.workspaceEdit !== false && this.permissions.get('workspace-edit') === 'deny') {
                feedback.textContent = 'Blocked: workspace edit permission is denied.';
                return;
            }
            const current = request();
            if (!window.confirm(question)) { feedback.textContent = 'Git action cancelled.'; return; }
            generation++;
            inspecting = queued = false;
            writing = true;
            feedback.textContent = 'Updating Git…';
            preview = false;
            unlocked();
            try {
                if (await this.root() !== scope || !current()) return;
                const root = scope;
                const message = await session.track('Updating Git', () => {
                    if (options.network && this.permissions.get('network') === 'deny') {
                        throw new Error('Network permission was denied.');
                    }
                    if (options.workspaceEdit !== false && this.permissions.get('workspace-edit') === 'deny') {
                        throw new Error('Workspace edit permission was denied.');
                    }
                    return run(root, current);
                });
                // Publish completion together with refreshed branch and file controls.
                // A failed refresh still preserves the write outcome in its error handler.
                if (current()) outcome = message;
            } catch (error) {
                if (current()) outcome = failure + ' failed: ' + errorText(error);
            } finally {
                if (current()) {
                    writing = false;
                    ready = false;
                    unlocked();
                    await refreshGit(true);
                }
            }
        };
        const command = (button: HTMLButtonElement, callback: () => Promise<void>): void => {
            this.addEventListener(button, 'click', () => void callback());
        };
        command(refresh, () => refreshGit());
        command(reviewDiff, review);
        const openSelected = async (line?: number): Promise<void> => {
            if (!ready || writing || !scope) return;
            const access = this.permissions.get('workspace-read');
            if (access === 'deny' || (access === 'ask' && !window.confirm('Inspect Git status and open this file?'))) return;
            const current = request();
            const path = filePath.value;
            try {
                const git = await this.git.inspect(scope);
                if (!current()) return;
                if (!git.status.some(entry => entry.path === path) || /(^[\\/]|^[a-z]:|(?:^|[\\/])\.\.(?:[\\/]|$))/i.test(path)) {
                    throw new Error('Choose a path currently reported by Git status.');
                }
                const roots = await this.workspaceService.roots;
                if (!current() || roots[0]?.resource.path.fsPath() !== scope) return;
                const options = line === undefined ? undefined : {
                    selection: { start: { line: line - 1, character: 0 } },
                    revealOption: 'centerIfOutsideViewport'
                };
                await open(this.openerService, roots[0].resource.resolve(path), options);
                if (current()) feedback.textContent = git.conflicts.some(entry => entry.path === path)
                    ? `Opened conflicted file ${path}. Resolve conflict markers, then stage the file.`
                    : `Opened ${path} in the editor.`;
            } catch (error) {
                if (current()) feedback.textContent = 'Could not open Git file: ' + errorText(error);
            }
        };
        command(openFile, () => openSelected());
        command(createBranch, () => {
            const name = newBranchName.value;
            return mutate('Create and switch to this Git branch?\n\n' + name, 'Branch creation', async (root, current) => {
                const created = await this.git.createBranch(root, name, true);
                if (current()) { branch.selectedIndex = -1; newBranchName.value = ''; }
                return `Created and switched to ${created}.`;
            });
        });
        command(switchBranch, () => {
            const name = branch.value;
            return mutate('Switch to Git branch?\n\n' + name, 'Branch switch',
                async root => `Switched to ${await this.git.switchBranch(root, name, true)}.`);
        });
        command(deleteBranch, () => {
            const name = branch.value;
            return mutate('Delete this merged local Git branch? Unmerged branches will be kept.\n\n' + name, 'Branch deletion',
                async root => `Deleted branch ${await this.git.deleteBranch(root, name, true)}.`);
        });
        for (const side of ['ours', 'theirs'] as const) {
            command(side === 'ours' ? resolveOurs : resolveTheirs, () => {
                const path = filePath.value;
                const version = side === 'ours' ? 'current' : 'incoming';
                return mutate(`Replace the entire conflicted file with the ${version} branch version and stage it?\n\n${path}\n\nA workspace checkpoint will be created first.`,
                    'Conflict resolution', async (root, current) => {
                        const checkpoint = await this.checkpoints.createCheckpoint(root, 'git-conflict-' + Date.now());
                        if (!current() || this.permissions.get('workspace-edit') === 'deny') throw new Error('Workspace or permissions changed.');
                        const resolved = await this.git.resolveMergeConflict(root, path, side, true);
                        return `Resolved ${resolved} with the ${version} branch version and staged it. Checkpoint: ${checkpoint.id}`;
                    });
            });
        }
        command(stage, () => {
            const path = filePath.value;
            return mutate('Stage this workspace-relative file in Git?\n\n' + path, 'Staging',
                async root => `Staged ${await this.git.stageFile(root, path, true)}.`);
        });
        command(unstage, () => {
            const path = filePath.value;
            return mutate('Remove this file from the Git index without changing its working-tree contents?\n\n' + path, 'Unstaging',
                async root => `Unstaged ${await this.git.unstageFile(root, path, true)}.`);
        });
        command(commit, () => {
            const message = commitInput.value;
            return mutate('Commit staged files with message:\n\n' + message, 'Commit', async (root, current) => {
                await this.git.commit(root, message, true);
                if (current()) commitInput.value = '';
                return 'Commit completed.';
            });
        });
        const syncOptions = { network: true, workspaceEdit: false };
        command(fetch, () => mutate(
            'Fetch updates from all configured Git remotes? This updates remote-tracking refs but does not modify working files. Repository hooks may run.',
            'Git fetch',
            root => this.git.fetch(root, true),
            syncOptions
        ));
        command(pull, () => mutate(
            'Pull the current branch from its configured upstream using fast-forward only? Local changes must be committed or stashed. Repository hooks may run.',
            'Git pull',
            root => this.git.pull(root, true),
            syncOptions
        ));
        command(push, () => mutate(
            'Push commits from the current branch using its configured Git push target? Repository hooks may run.',
            'Git push',
            root => this.git.push(root, true),
            syncOptions
        ));
        command(publish, () => {
            const destination = remote.value;
            const branchName = currentBranch;
            return mutate(
                `Publish the current branch "${branchName}" to "${destination}" and configure it as its upstream?`,
                'Git branch publishing',
                root => this.git.publishBranch(root, destination, true),
                syncOptions
            );
        });
        command(stashChanges, () => mutate(
            'Stash tracked staged and unstaged changes? Untracked files will remain in the worktree. Stash contents are stored locally in the repository and are not encrypted.',
            'Git stash',
            root => this.git.stashChanges(root, true)
        ));
        command(applyStash, () => {
            const selected = stashes.find(entry => entry.oid === stashSelect.value);
            if (!selected) return Promise.resolve();
            return mutate(
                `Apply ${selected.ref} (${selected.summary}) to a clean worktree? This may create merge conflicts; the stash entry will be retained.`,
                'Apply Git stash',
                root => this.git.applyStash(root, selected.oid, true)
            );
        });
        command(createTag, () => {
            const name = tagName.value;
            const message = tagMessage.value;
            if (!name.trim() || !message.trim()) {
                feedback.textContent = 'Enter a tag name and annotation before creating a tag.';
                return Promise.resolve();
            }
            return mutate(
                `Create the annotated tag "${name}" at the current HEAD?\n\n${message}\n\nExisting tags will not be overwritten.`,
                'Create Git tag',
                root => this.git.createTag(root, name, message, true)
            );
        });
        command(pushTag, () => {
            const name = tagName.value;
            const destination = remote.value;
            return mutate(
                `Push tag "${name}" to configured remote "${destination}"? This will not force-update an existing remote tag.`,
                'Push Git tag',
                root => this.git.pushTag(root, name, destination, true),
                syncOptions
            );
        });
        const invalidate = (): void => {
            reflectSelection();
            if (writing) return;
            action++;
            resolution.hidden = !conflictPaths.has(filePath.value);
            if (preview) result.textContent = feedback.textContent = '';
            preview = false;
        };
        this.addEventListener(filePath, 'input', invalidate);
        this.addEventListener(stagedDiff, 'change', invalidate);
        this.addEventListener(remote, 'change', unlocked);
        this.addEventListener(stashSelect, 'change', unlocked);
        this.addEventListener(tagName, 'input', unlocked);
        this.addEventListener(tagMessage, 'input', unlocked);
        this.toDispose.push(session.onDidSwitch(() => { readMode = this.permissions.get('workspace-read'); clear(); void refreshGit(); }));
        this.toDispose.push(session.onDidChangeFiles(() => { void refreshGit(true); }));
        this.toDispose.push(this.permissions.onDidChange(() => {
            const next = this.permissions.get('workspace-read');
            unlocked();
            if (next === readMode) return;
            readMode = next;
            clear();
            if (next === 'ask') status.textContent = 'Refresh to approve workspace access.';
            else void refreshGit(true);
        }));
        // External git operations may update only ignored metadata, with no file events.
        const reconcile = window.setInterval(() => {
            if (this.isVisible && !inspecting && !writing && this.permissions.get('workspace-read') === 'allow') {
                void refreshGit(true);
            }
        }, 5000);
        this.toDispose.push({ dispose: () => window.clearInterval(reconcile) });
        clear();
        void refreshGit();
    }

    private async root(): Promise<string | undefined> {
        await this.workspaceService.ready;
        const roots = await this.workspaceService.roots;
        return roots.length === 1 ? roots[0].resource.path.fsPath() : undefined;
    }
}
