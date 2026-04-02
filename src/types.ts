export interface AmlConfig {
  sprintDurationMinutes: number;
  maxTasksPerSprint: number;
  autoShipEnabled: boolean;
  adapterFailoverEnabled: boolean;
  selfImprovementEnabled: boolean;
  improvementConfidenceThreshold: number;
}

export interface StandupReport {
  agentId: string;
  agentName: string;
  status: "idle" | "working" | "blocked";
  currentTaskId: string | null;
  currentTaskTitle: string | null;
  blockerDescription: string | null;
  outputsSinceLastStandup: string[];
}

export interface TaskAssignment {
  agentId: string;
  agentName: string;
  issueId: string;
  issueTitle: string;
  priority: number;
  assignedAt: string;
}

export interface SprintMetrics {
  tasksStarted: number;
  tasksCompleted: number;
  tasksFailed: number;
  adapterFailovers: number;
  qualityFlags: number;
  avgTimeToCompletionMs: number | null;
  totalIdleTimeMs: number;
}

export interface Bottleneck {
  type: "blocked_agent" | "assignment_mismatch" | "throughput_decline" | "adapter_exhausted";
  agentId?: string;
  description: string;
  severity: "low" | "medium" | "high";
}

export interface ImprovementAction {
  action: string;
  description: string;
  confidence: number;
  applied: boolean;
  appliedAt?: string;
  error?: string;
}

export interface SprintState {
  sprintId: string;
  sprintNumber: number;
  startedAt: string;
  phase: "standup" | "planning" | "executing" | "review" | "retro" | "completed";
  companyId: string;
  
  standupReports: StandupReport[];
  taskAssignments: TaskAssignment[];
  metrics: SprintMetrics;
  
  bottleneck: Bottleneck | null;
  improvement: ImprovementAction | null;
  
  completedAt?: string;
}

export interface AdapterQuota {
  adapter: string;
  available: boolean;
  usedPercent: number;
  resetsAt: string | null;
  checkedAt: string;
}

export interface AdapterQuotaState {
  quotas: AdapterQuota[];
  lastCheckedAt: string;
}

export interface FailoverRequest {
  agentId: string;
  currentAdapter: string;
  reason: string;
  requestedAt: string;
}

export interface FailoverResult {
  success: boolean;
  agentId: string;
  fromAdapter: string;
  toAdapter: string | null;
  error?: string;
}
