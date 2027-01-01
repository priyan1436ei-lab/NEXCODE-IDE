import { StudioWidget } from './studio-widget';
import { KeyStoreService } from '@theia/core/lib/common/key-store';
import { projectMemoryControls } from './project-memory-controls';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { enforceNetworkMode } from '../common/managed-network';
import { SecurityService } from '../common/security-service';
import { WorkspaceSession } from './workspace-session';
import { checkProviderAccess, selectionEvent, workspaceModels } from './model-session';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { inject, injectable } from '@theia/core/shared/inversify';
import { Message } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { PermissionService } from './permission-service';
import {
    aiCredentialAccount,
    ChatMessage,
    createChatRequest,
    defaultAIProviderEndpoints,
    extractChatContent,
    readAIModelSelection,
    streamChatContent
} from '../common/ai-provider-client';
import { CheckpointService } from '../common/checkpoint-service';
import { TestExecutionService } from '../common/test-execution-service';
import { WorkspaceEditService, WorkspaceFileEdit, WorkspaceFilePreview } from '../common/workspace-edit-service';

const agentRoleInstructions: Record<string, string> = {
    architect: 'Role focus: Architect. Prioritize component boundaries, data flow, dependencies, and migration risks.',
    uiux: 'Role focus: UI/UX. Prioritize accessible interaction, clear visual hierarchy, and consistency with existing patterns.',
    developer: 'Role focus: Developer. Prioritize a minimal, maintainable implementation that fits local code conventions.',
    database: 'Role focus: Database. Prioritize schema integrity, query safety, data migrations, and persistence risks.',
    testing: 'Role focus: Testing. Prioritize measurable acceptance criteria, representative tests, and reproducible evidence; never claim tests ran unless they did.',
    debugging: 'Role focus: Debugging. Prioritize reproducing the defect, tracing its root cause, and adding regression coverage.',
    security: 'Role focus: Security. Prioritize trust boundaries, input validation, secret handling, and fail-closed behavior; do not perform external actions.',
    devops: 'Role focus: DevOps. Prioritize reproducible builds, deployment configuration, observability, and rollback.',
    reviewer: 'Role focus: Reviewer. Prioritize correctness, regression risk, edge cases, and verification; report concerns before recommending approval.',
    documentation: 'Role focus: Documentation. Prioritize user-facing guidance, setup instructions, and keeping documentation aligned with behavior.'
};

@injectable()
export class AgentWidget extends StudioWidget {
    static readonly ID = 'nexcode.agent';
    private planRequest?: AbortController;
    private fileChangeRequest?: AbortController;
    private testRunId?: string;
    private pendingEdits?: WorkspaceFilePreview[];
    private pendingWorkspace?: string;
    private modelSelectionLoad = 0;
    private readonly canCloseMemory: () => boolean;

    protected override onCloseRequest(msg: Message): void {
        if (this.canCloseMemory()) super.onCloseRequest(msg);
    }

    constructor(
        @inject(FileService) files: FileService,
        @inject(SecurityService) private readonly securityService: SecurityService,
        @inject(WorkspaceSession) private readonly session: WorkspaceSession,
        @inject(TestExecutionService) private readonly testExecution: TestExecutionService,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(WorkspaceTrustService) private readonly trust: WorkspaceTrustService,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(CheckpointService) private readonly checkpoints: CheckpointService,
        @inject(WorkspaceEditService) private readonly workspaceEdits: WorkspaceEditService,
        @inject(KeyStoreService) private readonly credentialStore: KeyStoreService
    ) {
        super();
        this.id = AgentWidget.ID;
        this.title.label = 'Agent';
        this.title.caption = 'Reviewable AI-assisted development';
        this.title.iconClass = 'codicon codicon-copilot';
        this.addClass('nexcode-agent-widget');
        const content = document.createElement('main');
        content.className = 'nexcode-agent-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Agent Studio';

        const form = document.createElement('form');
        form.className = 'nexcode-agent-form';

        const provider = document.createElement('select');
        provider.setAttribute('aria-label', 'Agent AI provider');
        for (const [value, label] of [
            ['ollama', 'Ollama'],
            ['openai-compatible', 'OpenAI-compatible'],
            ['gemini', 'Google Gemini'],
            ['anthropic', 'Anthropic Claude']
        ] as const) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = label;
            provider.append(option);
        }

        const role = document.createElement('select');
        role.setAttribute('aria-label', 'Agent role');
        for (const [value, label] of [
            ['architect', 'Architect'],
            ['uiux', 'UI/UX'],
            ['developer', 'Developer'],
            ['database', 'Database'],
            ['testing', 'Testing'],
            ['debugging', 'Debugging'],
            ['security', 'Security'],
            ['devops', 'DevOps'],
            ['reviewer', 'Reviewer'],
            ['documentation', 'Documentation']
        ]) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = label;
            role.append(option);
        }
        role.value = 'developer';
        const roleLabel = document.createElement('label');
        roleLabel.className = 'nexcode-agent-role';
        roleLabel.append('Agent role ', role);
        const roleHint = document.createElement('p');
        roleHint.className = 'nexcode-agent-role-hint';
        roleHint.textContent = 'Role prompts guide one step. Coordinated plans run five role passes sequentially; no parallel file writes.';

        const endpoint = document.createElement('input');
        endpoint.type = 'url';
        endpoint.value = 'http://127.0.0.1:11434';
        endpoint.setAttribute('aria-label', 'Agent endpoint');

        const model = document.createElement('input');
        model.type = 'text';
        model.placeholder = 'Enter a model for this endpoint';
        model.value = 'qwen2.5-coder:7b';
        model.setAttribute('aria-label', 'Agent model');

        const apiKey = document.createElement('input');
        apiKey.type = 'password';
        apiKey.autocomplete = 'off';
        apiKey.placeholder = 'API key (from secure store)';
        apiKey.setAttribute('aria-label', 'Agent API key');
        apiKey.disabled = true;

        const timeout = document.createElement('input');
        timeout.type = 'number';
        timeout.min = '5';
        timeout.max = '600';
        timeout.step = '5';
        timeout.value = '120';
        timeout.setAttribute('aria-label', 'Agent generation timeout (seconds)');
        const timeoutLabel = document.createElement('label');
        timeoutLabel.className = 'nexcode-agent-timeout';
        timeoutLabel.append('Generation timeout (seconds) ', timeout);

        const task = document.createElement('textarea');
        task.rows = 5;
        task.placeholder = 'Describe the implementation task';
        task.setAttribute('aria-label', 'Agent task');

        const generate = document.createElement('button');
        generate.className = 'theia-button';
        generate.type = 'submit';
        generate.textContent = 'Generate Plan';

        const coordinate = document.createElement('button');
        coordinate.className = 'theia-button';
        coordinate.type = 'button';
        coordinate.textContent = 'Run Coordinated Plan';

        const cancel = document.createElement('button');
        cancel.className = 'theia-button';
        cancel.type = 'button';
        cancel.textContent = 'Cancel Plan';
        cancel.disabled = true;
        const loadModel = document.createElement('button');
        loadModel.className = 'theia-button';
        loadModel.type = 'button';
        loadModel.textContent = 'Load Model Studio Selection';

        const formActions = document.createElement('div');
        formActions.className = 'nexcode-agent-form-actions';
        const active = document.createElement('small');
        active.style.flexBasis = '100%';
        active.style.overflowWrap = 'anywhere';
        const describe = (): void => {
            active.textContent = provider.selectedOptions[0].text + ' · ' + model.value +
                ' — In Ask mode, Generate or Run permits the selected operation at the displayed local endpoint. Remote sends require confirmation.';
        };
        formActions.append(active, generate, coordinate, cancel, loadModel);
        form.append(provider, roleLabel, endpoint, model, apiKey, timeoutLabel, task, formActions);

        const plan = document.createElement('pre');
        plan.className = 'nexcode-agent-plan';
        plan.textContent = 'No plan generated.';

        const status = document.createElement('p');
        status.className = 'nexcode-agent-status';
        status.setAttribute('role', 'status');

        const actions = document.createElement('div');
        actions.className = 'nexcode-agent-actions';
        const approve = document.createElement('button');
        approve.className = 'theia-button';
        approve.type = 'button';
        approve.textContent = 'Approve Plan';
        approve.disabled = true;
        const run = document.createElement('button');
        run.className = 'theia-button';
        run.type = 'button';
        run.textContent = 'Run Declared Tests';
        run.disabled = true;
        const generateChange = document.createElement('button');
        generateChange.className = 'theia-button';
        generateChange.type = 'button';
        generateChange.textContent = 'Generate File Changes';
        generateChange.disabled = true;
        const cancelChange = document.createElement('button');
        cancelChange.className = 'theia-button';
        cancelChange.type = 'button';
        cancelChange.textContent = 'Cancel File Changes';
        cancelChange.disabled = true;
        const applyChange = document.createElement('button');
        applyChange.className = 'theia-button';
        applyChange.type = 'button';
        applyChange.textContent = 'Apply Approved Changes';
        applyChange.disabled = true;
        const cancelTests = document.createElement('button');
        cancelTests.className = 'theia-button';
        cancelTests.type = 'button';
        cancelTests.textContent = 'Cancel Tests';
        cancelTests.disabled = true;
        const checkpoint = document.createElement('button');
        checkpoint.className = 'theia-button';
        checkpoint.type = 'button';
        checkpoint.textContent = 'Create Checkpoint';
        const restore = document.createElement('button');
        restore.className = 'theia-button';
        restore.type = 'button';
        restore.textContent = 'Restore Latest';
        actions.append(approve, generateChange, cancelChange, applyChange, run, cancelTests, checkpoint, restore);

        const sandbox = document.createElement('button');
        sandbox.className = 'theia-button';
        sandbox.type = 'button';
        sandbox.textContent = 'Preview in Windows Sandbox';
        sandbox.title = 'Run one standalone .js, .mjs or .cjs proposal in an offline guest before applying it.';
        actions.append(sandbox);
        this.addEventListener(sandbox, 'click', async () => {
            const edits = this.pendingEdits;
            const epoch = this.session.epoch;
            const root = this.pendingWorkspace;
            const allowed = () => this.permissions.get('shell') !== 'deny' && this.permissions.get('workspace-read') !== 'deny';
            if (!root || edits?.length !== 1 || !/\.(?:js|cjs|mjs)$/i.test(edits[0].path)) {
                status.textContent = 'Generate a single standalone JavaScript proposal first.';
                return;
            }
            sandbox.disabled = true;
            try {
                if (!allowed() || !await this.trust.getWorkspaceTrust()) throw new Error('A trusted project and shell and read permissions are required.');
                if (edits !== this.pendingEdits || epoch !== this.session.epoch || !allowed()) return;
                if (!window.confirm('Run ' + edits[0].path + ' in an offline Windows Sandbox? A temporary plaintext copy and Node.js will be shared read-only. No other project files are shared. Close the guest when done.')) return;
                status.textContent = 'Opening Windows Sandbox. Inspect output in the guest window.';
                await this.session.track('Sandbox preview', () => this.workspaceEdits.sandboxProposal(root, edits[0], true));
                if (epoch === this.session.epoch) status.textContent = 'Sandbox launcher exited. No changes applied.';
            } catch (error) {
                if (epoch === this.session.epoch) status.textContent = error instanceof Error ? error.message : 'Sandbox unavailable.';
            } finally { sandbox.disabled = false; }
        });

        const changePreview = document.createElement('pre');
        changePreview.className = 'nexcode-agent-change-preview';
        changePreview.textContent = 'No file change proposed.';
        const memory = projectMemoryControls(files, () => {
            const roots = this.workspaceService.tryGetRoots();
            return !this.isDisposed && roots.length === 1 && !roots[0].isSymbolicLink && roots[0].resource.scheme === 'file'
                && this.trust.currentWorkspaceTrust === true && this.permissions.get('workspace-read') === 'allow'
                && this.session.key === roots[0].resource.toString() ? this.session.key : undefined;
        }, task, () => generateChange.disabled ? undefined : plan.textContent ?? undefined);
        this.canCloseMemory = memory.canClose;
        this.toDispose.push(this.permissions.onDidChange(memory.reset));
        content.append(heading, roleHint, memory.panel, form, plan, changePreview, status, actions);
        this.node.append(content);

        const invalidate = (): void => {
            this.planRequest?.abort();
            this.fileChangeRequest?.abort();
            this.planRequest = this.fileChangeRequest = undefined;
            this.pendingWorkspace = undefined;
            this.pendingEdits = undefined;
            plan.textContent = 'No plan generated.';
            changePreview.textContent = 'No file change proposed.';
            status.textContent = '';
            approve.disabled = run.disabled = generateChange.disabled = applyChange.disabled = true;
            cancel.disabled = cancelChange.disabled = true;
            generate.disabled = coordinate.disabled = false;
            describe();
        };
        const load = (): void => {
            if ((this.planRequest || this.fileChangeRequest) &&
                !window.confirm('Cancel the current generation and switch to the saved model?')) return;
            void this.loadModelSelection(provider, endpoint, model, apiKey, status);
            describe();
        };
        const reset = (): void => {
            memory.reset();
            if (this.testRunId) void this.testExecution.cancelRun(this.testRunId).catch(() => undefined);
            this.testRunId = undefined;
            cancelTests.disabled = true;
            role.value = 'developer';
            task.value = apiKey.value = '';
            provider.value = 'ollama';
            apiKey.disabled = true;
            endpoint.value = defaultAIProviderEndpoints.ollama;
            model.value = 'qwen2.5-coder:7b';
            invalidate();
        };
        this.toDispose.push(this.session.onDidSwitch(() => { reset(); load(); }));
        const onSelection = (event: Event): void => {
            if ((event as CustomEvent).detail === this.session.key) load();
        };
        window.addEventListener(selectionEvent, onSelection);
        this.toDispose.push({ dispose: () => { window.removeEventListener(selectionEvent, onSelection); reset(); } });
        const resetDestination = (): void => {
            apiKey.value = model.value = '';
            invalidate();
            status.textContent = 'Enter a model for this endpoint or load a Model Studio selection.';
        };
        this.addEventListener(endpoint, 'input', resetDestination);
        for (const input of [model, apiKey, task]) this.addEventListener(input, 'input', invalidate);
        this.addEventListener(role, 'change', invalidate);
        this.addEventListener(form, 'submit', event => {
            event.preventDefault();
            invalidate();
            if (!model.value.trim()) {
                status.textContent = 'Select or enter a model for this endpoint first.';
                model.focus();
                return;
            }
            void this.generatePlan(provider.value, role.value, endpoint.value, model.value, apiKey.value, timeout.value, task.value,
                plan, status, approve, generate, coordinate, cancel);
        });
        this.addEventListener(coordinate, 'click', () => {
            invalidate();
            if (!model.value.trim()) {
                status.textContent = 'Select or enter a model for this endpoint first.';
                model.focus();
                return;
            }
            void this.generateCoordinatedPlan(provider.value, endpoint.value, model.value, apiKey.value, timeout.value, task.value,
                plan, status, approve, generate, coordinate, cancel);
        });
        this.addEventListener(provider, 'change', () => {
            resetDestination();
            apiKey.disabled = provider.value === 'ollama';
            if (Object.values(defaultAIProviderEndpoints).includes(endpoint.value)) {
                endpoint.value = defaultAIProviderEndpoints[provider.value as keyof typeof defaultAIProviderEndpoints];
            }
        });
        this.addEventListener(loadModel, 'click', load);
        void this.loadModelSelection(provider, endpoint, model, apiKey, status);
        this.addEventListener(cancel, 'click', () => {
            this.planRequest?.abort();
        });
        this.addEventListener(approve, 'click', () => {
            if (approve.disabled) {
                return;
            }
            run.disabled = false;
            generateChange.disabled = false;
            approve.disabled = true;
            status.textContent = 'Plan approved. Declared tests require explicit execution.';
        });
        this.addEventListener(generateChange, 'click', () => {
            void this.generateFileChange(provider.value, role.value, endpoint.value, model.value, apiKey.value, timeout.value,
                task.value, plan.textContent ?? '',
                changePreview, status, generateChange, cancelChange, applyChange);
        });
        this.addEventListener(cancelChange, 'click', () => {
            this.fileChangeRequest?.abort();
        });
        this.addEventListener(applyChange, 'click', () => {
            void this.applyFileChange(status, changePreview, applyChange);
        });
        this.addEventListener(run, 'click', () => {
            void this.runDeclaredTests(status, run, cancelTests);
        });
        this.addEventListener(cancelTests, 'click', () => {
            void this.cancelDeclaredTests(status);
        });
        this.addEventListener(checkpoint, 'click', () => {
            void this.createCheckpoint(status);
        });
        this.addEventListener(restore, 'click', () => {
            restore.disabled = true;
            void this.restoreLatest(status).finally(() => { restore.disabled = false; });
        });
    }

    private async loadModelSelection(
        provider: HTMLSelectElement,
        endpoint: HTMLInputElement,
        model: HTMLInputElement,
        apiKey: HTMLInputElement,
        status: HTMLElement
    ): Promise<void> {
        const loadId = ++this.modelSelectionLoad;
        const workspaceKey = this.session.key;
        const epoch = this.session.epoch;
        try {
            const selection = readAIModelSelection(workspaceModels(window.localStorage, workspaceKey));
            if (!selection) {
                if (loadId !== this.modelSelectionLoad) return;
                status.textContent = 'No Model Studio selection has been saved.';
                return;
            }
            let savedKey = '';
            if (selection.provider !== 'ollama' && this.trust.currentWorkspaceTrust === true) {
                const account = aiCredentialAccount(workspaceKey, selection.provider, selection.endpoint);
                savedKey = await this.credentialStore.getPassword('NEXCODE.AI', account) ?? '';
            }
            if (loadId !== this.modelSelectionLoad || epoch !== this.session.epoch || workspaceKey !== this.session.key) return;
            provider.value = selection.provider;
            endpoint.value = selection.endpoint;
            model.value = selection.model;
            apiKey.value = savedKey;
            apiKey.disabled = selection.provider === 'ollama';
            status.textContent = selection.provider === 'ollama'
                ? `Loaded saved Ollama model "${selection.model}".`
                : this.trust.currentWorkspaceTrust !== true
                    ? `Loaded saved ${selection.provider} model. Trust this workspace before accessing its saved API key.`
                : savedKey
                    ? `Loaded saved ${selection.provider === 'gemini' ? 'Google Gemini'
                        : selection.provider === 'anthropic' ? 'Anthropic Claude' : 'OpenAI-compatible'} model and OS-backed API key.`
                    : `Loaded saved ${selection.provider === 'gemini' ? 'Google Gemini'
                        : selection.provider === 'anthropic' ? 'Anthropic Claude' : 'OpenAI-compatible'} model. Add an API key in Model Studio.`;
        } catch (error) {
            if (loadId !== this.modelSelectionLoad || epoch !== this.session.epoch) return;
            status.textContent = `Could not load Model Studio selection: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async generatePlan(
        providerValue: string,
        roleValue: string,
        endpointValue: string,
        modelName: string,
        apiKey: string,
        timeoutValue: string,
        taskText: string,
        plan: HTMLElement,
        status: HTMLElement,
        approve: HTMLButtonElement,
        generate: HTMLButtonElement,
        coordinate: HTMLButtonElement,
        cancel: HTMLButtonElement
    ): Promise<void> {
        approve.disabled = true;
        generate.disabled = true;
        coordinate.disabled = true;
        cancel.disabled = false;
        status.textContent = 'Generating plan...';
        plan.textContent = '';
        this.pendingEdits = undefined;
        const controller = new AbortController();
        this.planRequest = controller;
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        let timedOut = false;
        let timeoutSeconds: number | undefined;
        try {
            if (!await this.trust.getWorkspaceTrust()) throw new Error('AI actions require a trusted workspace.');
            controller.signal.throwIfAborted();
            timeoutSeconds = parseGenerationTimeoutSeconds(timeoutValue);
            if (this.permissions.get('network') === 'deny') {
                throw new Error('Network access is denied by the Permission Dashboard.');
            }
            timeoutId = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, timeoutSeconds * 1000);
            await this.streamChat(providerValue, endpointValue, apiKey, modelName, [{
                role: 'system',
                content: `${getAgentRoleInstruction(roleValue)}\nCreate a concise implementation plan. Use numbered steps. Include files to inspect, the proposed change, test command, and risks. Never claim changes were applied.`
            }, {
                role: 'user',
                content: taskText
            }], controller.signal, content => {
                if (this.planRequest === controller && !controller.signal.aborted) plan.textContent = `${plan.textContent ?? ''}${content}`;
            });
            controller.signal.throwIfAborted();
            if (!plan.textContent?.trim()) {
                throw new Error('AI provider returned no plan content.');
            }
            approve.disabled = false;
            status.textContent = 'Plan ready for review. Nothing was applied.';
        } catch (error) {
            if (this.planRequest !== controller) return;
            if (timedOut) {
                plan.textContent = 'Plan generation timed out. Partial output discarded.';
                status.textContent = `Plan generation timed out after ${timeoutSeconds} seconds.`;
            } else if (controller.signal.aborted) {
                plan.textContent = 'Plan generation cancelled. Partial output discarded.';
            }
            if (!timedOut) {
                status.textContent = controller.signal.aborted
                    ? 'Plan generation cancelled.'
                    : `Plan generation failed: ${error instanceof Error ? error.message : String(error)}`;
            }
        } finally {
            if (timeoutId) {
                clearTimeout(timeoutId);
            }
            if (this.planRequest === controller) {
                this.planRequest = undefined;
                generate.disabled = coordinate.disabled = false;
                cancel.disabled = true;
            }
        }
    }

    private async generateCoordinatedPlan(
        providerValue: string,
        endpointValue: string,
        modelName: string,
        apiKey: string,
        timeoutValue: string,
        taskText: string,
        plan: HTMLElement,
        status: HTMLElement,
        approve: HTMLButtonElement,
        generate: HTMLButtonElement,
        coordinate: HTMLButtonElement,
        cancel: HTMLButtonElement
    ): Promise<void> {
        const roles = ['architect', 'developer', 'testing', 'security', 'reviewer'] as const;
        const roleNames: Record<typeof roles[number], string> = {
            architect: 'Architect',
            developer: 'Developer',
            testing: 'Testing',
            security: 'Security',
            reviewer: 'Reviewer'
        };
        approve.disabled = true;
        generate.disabled = true;
        coordinate.disabled = true;
        cancel.disabled = false;
        plan.textContent = '';
        this.pendingEdits = undefined;
        const controller = new AbortController();
        this.planRequest = controller;
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        let timedOutRole: string | undefined;
        let timeoutSeconds: number | undefined;
        const roleOutputs: string[] = [];
        try {
            if (!await this.trust.getWorkspaceTrust()) throw new Error('AI actions require a trusted workspace.');
            controller.signal.throwIfAborted();
            timeoutSeconds = parseGenerationTimeoutSeconds(timeoutValue);
            if (this.permissions.get('network') === 'deny') {
                throw new Error('Network access is denied by the Permission Dashboard.');
            }
            for (const role of roles) {
                if (controller.signal.aborted) {
                    throw new Error('Coordinated plan cancelled.');
                }
                const roleName = roleNames[role];
                status.textContent = `${roleName} role is reviewing the task...`;
                plan.textContent += `${roleName}\n`;
                const outputStart = plan.textContent.length;
                timeoutId = setTimeout(() => {
                    timedOutRole = roleName;
                    controller.abort();
                }, timeoutSeconds * 1000);
                await this.streamChat(providerValue, endpointValue, apiKey, modelName, [{
                    role: 'system',
                    content: `${agentRoleInstructions[role]}\nYou are one role in a coordinator-led sequence. Give concise findings for this role, surface uncertainty, and never claim tests or actions were performed.`
                }, {
                    role: 'user',
                    content: `Task:\n${taskText}\n\nPrior role findings:\n${roleOutputs.length > 0 ? roleOutputs.join('\n\n') : '(none; you are first)'}`
                }], controller.signal, content => {
                    if (this.planRequest === controller && !controller.signal.aborted) plan.textContent = `${plan.textContent ?? ''}${content}`;
                });
                clearTimeout(timeoutId);
                timeoutId = undefined;
                if (controller.signal.aborted) {
                    throw new Error('Coordinated plan cancelled.');
                }
                const roleOutput = plan.textContent.slice(outputStart).trim();
                if (!roleOutput) {
                    throw new Error(`${roleName} role returned no findings.`);
                }
                roleOutputs.push(`${roleName}: ${roleOutput}`);
                plan.textContent += '\n\n';
            }
            approve.disabled = false;
            status.textContent = `Coordinated plan ready for review. ${roles.length} roles completed; nothing was applied.`;
        } catch (error) {
            if (this.planRequest !== controller) return;
            plan.textContent = timedOutRole
                ? `Coordinated plan timed out during ${timedOutRole}. Partial output discarded.`
                : controller.signal.aborted
                    ? 'Coordinated plan cancelled. Partial output discarded.'
                    : plan.textContent;
            status.textContent = timedOutRole
                ? `Coordinated plan timed out during ${timedOutRole} after ${timeoutSeconds} seconds.`
                : controller.signal.aborted
                    ? 'Coordinated plan cancelled.'
                    : `Coordinated plan failed: ${error instanceof Error ? error.message : String(error)}`;
        } finally {
            if (timeoutId) {
                clearTimeout(timeoutId);
            }
            if (this.planRequest === controller) {
                this.planRequest = undefined;
                generate.disabled = coordinate.disabled = false;
                cancel.disabled = true;
            }
        }
    }

    private async generateFileChange(
        providerValue: string,
        roleValue: string,
        endpointValue: string,
        modelName: string,
        apiKey: string,
        timeoutValue: string,
        taskText: string,
        planText: string,
        previewElement: HTMLElement,
        status: HTMLElement,
        generate: HTMLButtonElement,
        cancel: HTMLButtonElement,
        apply: HTMLButtonElement
    ): Promise<void> {
        generate.disabled = true;
        cancel.disabled = false;
        apply.disabled = true;
        this.pendingEdits = undefined;
        previewElement.textContent = '';
        status.textContent = 'Generating a file change for review...';
        const controller = new AbortController();
        this.fileChangeRequest = controller;
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        let timedOut = false;
        let timeoutSeconds: number | undefined;
        try {
            if (!await this.trust.getWorkspaceTrust()) { throw new Error('This action requires a trusted workspace.'); }
            timeoutSeconds = parseGenerationTimeoutSeconds(timeoutValue);
            if (this.permissions.get('network') === 'deny') {
                throw new Error('Network access is denied by the Permission Dashboard.');
            }
            if (this.permissions.get('workspace-read') === 'deny') throw new Error('Workspace read permission is required to preview changes.');
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (roots.length !== 1) {
                throw new Error('Open one workspace folder before generating a file change.');
            }

            timeoutId = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, timeoutSeconds * 1000);
            controller.signal.throwIfAborted();
            const content = await this.requestChat(providerValue, endpointValue, apiKey, modelName, [{
                role: 'system',
                content: `${getAgentRoleInstruction(roleValue)}\nReturn JSON only with exactly this shape: {"edits":[{"path":"workspace/relative/file","content":"complete UTF-8 file content"}]}. Propose 1 to 10 file replacements. Never use markdown fences. Do not edit .git or .nexcode. Do not claim changes were applied.`
            }, {
                role: 'user',
                content: `Task:\n${taskText}\n\nApproved plan:\n${planText}`
            }], true, controller.signal);
            if (this.fileChangeRequest !== controller) return;
            if (controller.signal.aborted) {
                previewElement.textContent = 'No file change proposed.';
                status.textContent = 'File change generation cancelled.';
                return;
            }
            const parsed: unknown = JSON.parse(content);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
                || Object.keys(parsed).some(key => key !== 'edits')
                || !('edits' in parsed) || !Array.isArray(parsed.edits)
                || parsed.edits.length < 1 || parsed.edits.length > 10) {
                throw new Error('The AI provider must return a JSON object with 1 to 10 file edits.');
            }
            const edits: WorkspaceFileEdit[] = parsed.edits.map((edit: unknown) => {
                if (!edit || typeof edit !== 'object' || Array.isArray(edit)
                    || Object.keys(edit).some(key => key !== 'path' && key !== 'content')
                    || !('path' in edit) || typeof edit.path !== 'string'
                    || !('content' in edit) || typeof edit.content !== 'string') {
                    throw new Error('Each proposed edit must contain string path and content fields.');
                }
                return { path: edit.path, content: edit.content };
            });
            const read = this.permissions.get('workspace-read');
            if (read === 'deny' || (read === 'ask' && !window.confirm('Read the proposed files to display the change preview?'))) {
                throw new Error('Workspace read permission is required to preview changes.');
            }
            const previews = await this.workspaceEdits.previewFiles(
                roots[0].resource.path.fsPath(),
                edits
            );
            if (this.fileChangeRequest !== controller) return;
            if (controller.signal.aborted) {
                previewElement.textContent = 'No file change proposed.';
                status.textContent = 'File change generation cancelled.';
                return;
            }
            if (this.permissions.get('workspace-read') === 'deny') throw new Error('Workspace read permission was revoked.');
            this.pendingEdits = previews;
            this.pendingWorkspace = roots[0].resource.path.fsPath();
            previewElement.textContent = previews.flatMap((preview, index) => [
                `FILE ${index + 1}/${previews.length}: ${preview.path}`,
                '--- CURRENT CONTENT ---',
                preview.originalContent || '(new file)',
                '--- PROPOSED CONTENT ---',
                preview.proposedContent,
                ''
            ]).join('\n');
            apply.disabled = false;
            status.textContent = `Preview ready for ${previews.length} file change${previews.length === 1 ? '' : 's'}. Nothing has been applied.`;
        } catch (error) {
            if (this.fileChangeRequest !== controller) return;
            previewElement.textContent = 'No file change proposed.';
            status.textContent = timedOut
                ? `File change generation timed out after ${timeoutSeconds} seconds.`
                : controller.signal.aborted
                    ? 'File change generation cancelled.'
                    : `File change generation failed: ${error instanceof Error ? error.message : String(error)}`;
        } finally {
            if (timeoutId) {
                clearTimeout(timeoutId);
            }
            if (this.fileChangeRequest === controller) {
                this.fileChangeRequest = undefined;
                generate.disabled = false;
                cancel.disabled = true;
            }
        }
    }

    private async requestChat(
        providerValue: string,
        endpointValue: string,
        apiKey: string,
        modelName: string,
        messages: ChatMessage[],
        jsonMode: boolean,
        signal?: AbortSignal
    ): Promise<string> {
        const request = createChatRequest(providerValue, endpointValue, apiKey, modelName, messages, jsonMode, signal);
        enforceNetworkMode(await this.securityService.managedNetworkMode(), request.url);
        if (this.isDisposed || signal?.aborted) throw new Error('Request cancelled.');
        checkProviderAccess(this.permissions, request.url, 'Send this generation request');
        const response = await fetch(request.url, { ...request.init, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
        if (!response.ok) {
            const providerName = providerValue === 'ollama' ? 'Ollama'
                : providerValue === 'gemini' ? 'Google Gemini'
                    : providerValue === 'anthropic' ? 'Anthropic Claude' : 'OpenAI-compatible provider';
            throw new Error(`${providerName} returned HTTP ${response.status}.`);
        }
        const payload: unknown = await response.json();
        const content = extractChatContent(providerValue, payload);
        if (!content) {
            throw new Error('AI provider returned no chat content.');
        }
        return content;
    }

    private async streamChat(
        providerValue: string,
        endpointValue: string,
        apiKey: string,
        modelName: string,
        messages: ChatMessage[],
        signal: AbortSignal,
        onContent: (content: string) => void
    ): Promise<void> {
        const request = createChatRequest(providerValue, endpointValue, apiKey, modelName, messages, false, signal, true);
        enforceNetworkMode(await this.securityService.managedNetworkMode(), request.url);
        if (this.isDisposed || signal?.aborted) throw new Error('Request cancelled.');
        checkProviderAccess(this.permissions, request.url, 'Send this generation request');
        const response = await fetch(request.url, { ...request.init, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
        if (!response.ok) {
            const providerName = providerValue === 'ollama' ? 'Ollama'
                : providerValue === 'gemini' ? 'Google Gemini'
                    : providerValue === 'anthropic' ? 'Anthropic Claude' : 'OpenAI-compatible provider';
            throw new Error(`${providerName} returned HTTP ${response.status}.`);
        }
        if (!response.body) {
            throw new Error('AI provider response does not support streaming.');
        }
        for await (const content of streamChatContent(providerValue, response.body)) {
            signal.throwIfAborted();
            onContent(content);
        }
    }

    private requireCheckpointAccess(): void {
        if (this.permissions.get('workspace-read') === 'deny' || this.permissions.get('workspace-edit') === 'deny') {
            throw new Error('Checkpoints require workspace read and edit permissions.');
        }
    }

    private async applyFileChange(
        status: HTMLElement,
        previewElement: HTMLElement,
        apply: HTMLButtonElement
    ): Promise<void> {
        const epoch = this.session.epoch;
        const previews = this.pendingEdits;
        if (!previews) {
            status.textContent = 'Generate and review file changes before applying them.';
            return;
        }
        if (this.permissions.get('workspace-edit') === 'deny') {
            status.textContent = 'Blocked: workspace edit permission is denied.';
            return;
        }
        const paths = previews.map(preview => preview.path).join('\n');
        if (!window.confirm(`Apply the reviewed changes to these files?\n\n${paths}\n\nNEXCODE will copy workspace files, potentially including secrets, into a local unencrypted checkpoint first.`)) {
            status.textContent = 'File changes application cancelled.';
            return;
        }
        apply.disabled = true;
        try {
            if (!await this.trust.getWorkspaceTrust()) { throw new Error('This action requires a trusted workspace.'); }
            if (epoch !== this.session.epoch) return;
            await this.workspaceService.ready;
            if (epoch !== this.session.epoch) return;
            const roots = await this.workspaceService.roots;
            if (epoch !== this.session.epoch) return;
            if (roots.length !== 1) {
                throw new Error('Open one workspace folder before applying a file change.');
            }
            const root = roots[0].resource.path.fsPath();
            if (root !== this.pendingWorkspace) {
                this.pendingEdits = undefined;
                throw new Error('Workspace changed since review. Generate a new preview.');
            }
            if (this.pendingEdits !== previews) return;
            this.requireCheckpointAccess();
            const checkpoint = await this.checkpoints.createCheckpoint(root, `agent-${Date.now()}`);
            if (epoch !== this.session.epoch) return;
            if (this.pendingEdits !== previews) return;
            this.requireCheckpointAccess();
            await this.workspaceEdits.applyFiles(root, previews, true);
            if (epoch !== this.session.epoch) return;
            if (this.pendingEdits !== previews) return;
            this.pendingEdits = undefined;
            previewElement.textContent = `Applied ${previews.length} file changes. Recovery checkpoint: ${checkpoint.id}`;
            status.textContent = `Approved file changes applied. Checkpoint created: ${checkpoint.id}`;
        } catch (error) {
            if (epoch !== this.session.epoch || this.pendingEdits !== previews) return;
            apply.disabled = false;
            status.textContent = `Could not apply file change: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async createCheckpoint(status: HTMLElement): Promise<void> {
        const epoch = this.session.epoch;
        try {
            if (!await this.trust.getWorkspaceTrust()) { throw new Error('This action requires a trusted workspace.'); }
            if (epoch !== this.session.epoch) return;
            if (this.permissions.get('workspace-edit') === 'deny') {
                status.textContent = 'Blocked: workspace edit permission is denied.';
                return;
            }
            await this.workspaceService.ready;
            if (epoch !== this.session.epoch) return;
            const roots = await this.workspaceService.roots;
            if (epoch !== this.session.epoch) return;
            if (roots.length !== 1) {
                status.textContent = 'Open one workspace folder before creating a checkpoint.';
                return;
            }
            this.requireCheckpointAccess();
            if (!window.confirm('Copy workspace files, potentially including secrets, into an unencrypted local checkpoint?')) {
                status.textContent = 'Checkpoint cancelled.';
                return;
            }
            const id = `checkpoint-${Date.now()}`;
            const checkpoint = await this.checkpoints.createCheckpoint(roots[0].resource.path.fsPath(), id);
            if (epoch !== this.session.epoch) return;
            status.textContent = `Checkpoint created: ${checkpoint.id}`;
        } catch (error) {
            if (epoch !== this.session.epoch) return;
            status.textContent = `Could not create checkpoint: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async restoreLatest(status: HTMLElement): Promise<void> {
        const epoch = this.session.epoch;
        try {
            if (!await this.trust.getWorkspaceTrust()) { throw new Error('This action requires a trusted workspace.'); }
            if (epoch !== this.session.epoch) return;
            if (this.permissions.get('workspace-edit') === 'deny') {
                status.textContent = 'Blocked: workspace edit permission is denied.';
                return;
            }
            await this.workspaceService.ready;
            if (epoch !== this.session.epoch) return;
            const roots = await this.workspaceService.roots;
            if (epoch !== this.session.epoch) return;
            if (roots.length !== 1) {
                status.textContent = 'Open one workspace folder before restoring a checkpoint.';
                return;
            }
            const root = roots[0].resource.path.fsPath();
            this.requireCheckpointAccess();
            if (this.permissions.get('workspace-read') === 'ask' && !window.confirm('Read the list of workspace checkpoints?')) {
                status.textContent = 'Restore cancelled.';
                return;
            }
            const checkpoints = await this.checkpoints.listCheckpoints(root);
            if (epoch !== this.session.epoch) return;
            if (checkpoints.length === 0) {
                status.textContent = 'No checkpoints are available.';
                return;
            }
            const latest = checkpoints[checkpoints.length - 1];
            if (!window.confirm(`Restore "${latest.id}" from ${latest.createdAt}? A local unencrypted backup of current disk files will be created first. Matching files will be overwritten. New files will remain. Save editor changes first.`)) {
                status.textContent = 'Restore cancelled.';
                return;
            }
            this.requireCheckpointAccess();
            const backup = await this.checkpoints.createCheckpoint(root, `recovery-${Date.now()}`);
            if (epoch !== this.session.epoch) return;
            this.requireCheckpointAccess();
            try {
                await this.checkpoints.restoreCheckpoint(root, latest.id);
            } catch (error) {
                throw new Error(`${error instanceof Error ? error.message : String(error)}. Pre-restore backup: ${backup.id}`);
            }
            if (epoch !== this.session.epoch) return;
            status.textContent = `Restored checkpoint: ${latest.id}. Pre-restore backup: ${backup.id}`;
        } catch (error) {
            if (epoch !== this.session.epoch) return;
            status.textContent = `Could not restore checkpoint: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async runDeclaredTests(
        status: HTMLElement,
        run: HTMLButtonElement,
        cancel: HTMLButtonElement
    ): Promise<void> {
        const epoch = this.session.epoch;
        const shellPermission = this.permissions.get('shell');
        const editPermission = this.permissions.get('workspace-edit');
        if (shellPermission === 'deny' || editPermission === 'deny') {
            status.textContent = 'Blocked: shell and workspace-edit permissions are required to run tests and save evidence.';
            return;
        }
        if ((shellPermission === 'ask' || editPermission === 'ask')
            && !window.confirm('Run declared Node tests? Workspace test code will execute with your user permissions. NEXCODE will save the results to .nexcode/evidence.json.')) {
            status.textContent = 'Test run cancelled.';
            return;
        }
        try {
            if (!await this.trust.getWorkspaceTrust()) { throw new Error('This action requires a trusted workspace.'); }
            if (epoch !== this.session.epoch) return;
            await this.workspaceService.ready;
            if (epoch !== this.session.epoch) return;
            const roots = await this.workspaceService.roots;
            if (epoch !== this.session.epoch) return;
            if (roots.length !== 1) {
                status.textContent = 'Open one workspace folder before running declared tests.';
                return;
            }
            const runId = globalThis.crypto.randomUUID();
            this.testRunId = runId;
            run.disabled = true;
            cancel.disabled = false;
            status.textContent = 'Running declared tests...';
            try {
                const result = await this.session.track('Agent tests', () => this.testExecution.runDeclaredTests(roots[0].resource.path.fsPath(), runId), value => value);
                if (epoch !== this.session.epoch) return;
                status.textContent = `Declared tests finished: ${result.passed} passed, ${result.failed} failed. Evidence saved to .nexcode/evidence.json.`;
            } catch (error) {
                if (epoch !== this.session.epoch) return;
                status.textContent = error instanceof Error && error.message === 'Declared test run cancelled.'
                    ? 'Declared test run cancelled. Prior current evidence was archived.'
                    : `Declared test run failed: ${error instanceof Error ? error.message : String(error)}`;
            } finally {
                if (this.testRunId === runId) {
                    this.testRunId = undefined;
                    run.disabled = false;
                    cancel.disabled = true;
                }
            }
        } catch (error) {
            if (epoch !== this.session.epoch) return;
            status.textContent = `Declared test run failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async cancelDeclaredTests(status: HTMLElement): Promise<void> {
        const epoch = this.session.epoch;
        const runId = this.testRunId;
        if (!runId) {
            return;
        }
        try {
            const cancelled = await this.testExecution.cancelRun(runId);
            if (epoch !== this.session.epoch) return;
            status.textContent = cancelled
                ? 'Test cancellation requested...'
                : 'No active declared test run to cancel.';
        } catch (error) {
            if (epoch !== this.session.epoch) return;
            status.textContent = `Could not cancel declared tests: ${error instanceof Error ? error.message : String(error)}`;
        }
    }
}

function parseGenerationTimeoutSeconds(value: string): number {
    const seconds = Number(value);
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 600) {
        throw new Error('Generation timeout must be a whole number between 5 and 600 seconds.');
    }
    return seconds;
}

function getAgentRoleInstruction(role: string): string {
    const instruction = agentRoleInstructions[role];
    if (typeof instruction !== 'string') {
        throw new Error('Select a supported Agent Studio role.');
    }
    return instruction;
}
