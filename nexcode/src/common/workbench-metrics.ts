export const metricsPath = '/services/nexcode/workbench-metrics';
export interface WorkbenchMetrics {
    sample(): Promise<{ rssMiB: number; cpuMicros: number; atMs: number }>;
}
