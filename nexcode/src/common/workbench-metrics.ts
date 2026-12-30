export const metricsPath = '/services/nexcode/workbench-metrics';
export interface WorkbenchMetrics {
    sample(): Promise<{ rssMiB: number; heapMiB: number; uptimeSeconds: number; cpuMicros: number; atMs: number; queueMs: number }>;
}
