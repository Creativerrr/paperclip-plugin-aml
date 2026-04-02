import * as crypto from "crypto";
import type { PluginContext } from "@paperclipai/plugin-sdk";
import type { Agent, Issue } from "@paperclipai/shared";
import { STATE_KEYS, ROLE_KEYWORDS, ADAPTER_PRIORITY, DEFAULT_CONFIG } from "./constants.js";
import type { SprintState, AmlConfig, AdapterQuotaState, StandupReport, Bottleneck, ImprovementAction, SprintMetrics } from "./types.js";

export function generateSprintId(): string {
  return `sprint-${crypto.randomUUID().slice(0, 8)}`;
}

export async function getConfig(ctx: PluginContext): Promise<AmlConfig> {
  const config = await ctx.config.get();
  return {
    ...DEFAULT_CONFIG,
    ...(config as Partial<AmlConfig>),
  };
}

export async function getCurrentSprint(ctx: PluginContext, companyId: string): Promise<SprintState | null> {
  const state = await ctx.state.get({
    scopeKind: "company",
    scopeId: companyId,
    stateKey: STATE_KEYS.currentSprint,
  });
  return state as SprintState | null;
}

export async function saveSprint(ctx: PluginContext, sprint: SprintState): Promise<void> {
  await ctx.state.set(
    {
      scopeKind: "company",
      scopeId: sprint.companyId,
      stateKey: STATE_KEYS.currentSprint,
    },
    sprint
  );
}

export async function getSprintHistory(ctx: PluginContext, companyId: string): Promise<SprintState[]> {
  const history = await ctx.state.get({
    scopeKind: "company",
    scopeId: companyId,
    stateKey: STATE_KEYS.sprintHistory,
  });
  return (history as SprintState[] | null) ?? [];
}

export async function archiveSprint(ctx: PluginContext, sprint: SprintState): Promise<void> {
  const history = await getSprintHistory(ctx, sprint.companyId);
  history.unshift(sprint);
  if (history.length > 100) history.length = 100;
  
  await ctx.state.set(
    {
      scopeKind: "company",
      scopeId: sprint.companyId,
      stateKey: STATE_KEYS.sprintHistory,
    },
    history
  );
}

export async function getAdapterQuotas(ctx: PluginContext, companyId: string): Promise<AdapterQuotaState | null> {
  const state = await ctx.state.get({
    scopeKind: "company",
    scopeId: companyId,
    stateKey: STATE_KEYS.adapterQuotas,
  });
  return state as AdapterQuotaState | null;
}

export async function saveAdapterQuotas(ctx: PluginContext, companyId: string, quotas: AdapterQuotaState): Promise<void> {
  await ctx.state.set(
    {
      scopeKind: "company",
      scopeId: companyId,
      stateKey: STATE_KEYS.adapterQuotas,
    },
    quotas
  );
}

export function createNewSprint(companyId: string, sprintNumber: number): SprintState {
  return {
    sprintId: generateSprintId(),
    sprintNumber,
    startedAt: new Date().toISOString(),
    phase: "standup",
    companyId,
    standupReports: [],
    taskAssignments: [],
    metrics: {
      tasksStarted: 0,
      tasksCompleted: 0,
      tasksFailed: 0,
      adapterFailovers: 0,
      qualityFlags: 0,
      avgTimeToCompletionMs: null,
      totalIdleTimeMs: 0,
    },
    bottleneck: null,
    improvement: null,
  };
}

export function findBestTaskForAgent(backlog: Issue[], agent: Agent): Issue | null {
  const agentName = agent.name?.toLowerCase() ?? "";
  const agentRole = agent.role ?? "general";
  const agentCapabilities = agent.capabilities?.toLowerCase() ?? "";
  
  const keywords: string[] = [];
  
  for (const [role, roleKeywords] of Object.entries(ROLE_KEYWORDS)) {
    if (agentRole === role || agentName.includes(role)) {
      keywords.push(...roleKeywords);
    }
  }
  
  const capWords = agentCapabilities.split(/\s+/).filter(w => w.length > 3);
  keywords.push(...capWords);
  
  if (keywords.length === 0) {
    return backlog[0] ?? null;
  }
  
  const scored = backlog.map(task => {
    const title = task.title?.toLowerCase() ?? "";
    const description = task.description?.toLowerCase() ?? "";
    const text = `${title} ${description}`;
    
    const score = keywords.filter(kw => text.includes(kw)).length;
    return { task, score };
  });
  
  scored.sort((a, b) => b.score - a.score);
  
  return scored[0]?.task ?? null;
}

export function findNextAvailableAdapter(
  quotas: AdapterQuotaState | null,
  currentAdapter: string
): string | null {
  if (!quotas) {
    const currentIndex = ADAPTER_PRIORITY.indexOf(currentAdapter as typeof ADAPTER_PRIORITY[number]);
    const nextIndex = (currentIndex + 1) % ADAPTER_PRIORITY.length;
    return ADAPTER_PRIORITY[nextIndex] ?? null;
  }
  
  const currentIndex = ADAPTER_PRIORITY.indexOf(currentAdapter as typeof ADAPTER_PRIORITY[number]);
  
  for (let i = 1; i < ADAPTER_PRIORITY.length; i++) {
    const nextIndex = (currentIndex + i) % ADAPTER_PRIORITY.length;
    const adapter = ADAPTER_PRIORITY[nextIndex];
    const quota = quotas.quotas.find(q => q.adapter === adapter);
    
    if (!quota || quota.available) {
      return adapter ?? null;
    }
  }
  
  return ADAPTER_PRIORITY[0] ?? null;
}

export function identifyBottleneck(sprint: SprintState): Bottleneck | null {
  const blockedAgents = sprint.standupReports.filter(r => r.status === "blocked");
  if (blockedAgents.length > 0) {
    const blocked = blockedAgents[0]!;
    return {
      type: "blocked_agent",
      agentId: blocked.agentId,
      description: blocked.blockerDescription ?? `Agent ${blocked.agentName} is blocked`,
      severity: blockedAgents.length > 1 ? "high" : "medium",
    };
  }
  
  const idleAgents = sprint.standupReports.filter(r => r.status === "idle");
  const workingAgents = sprint.standupReports.filter(r => r.status === "working");
  
  if (idleAgents.length > workingAgents.length && sprint.taskAssignments.length === 0) {
    return {
      type: "assignment_mismatch",
      description: `${idleAgents.length} agents idle but no tasks assigned`,
      severity: "medium",
    };
  }
  
  if (sprint.metrics.adapterFailovers > 2) {
    return {
      type: "adapter_exhausted",
      description: `${sprint.metrics.adapterFailovers} adapter failovers this sprint`,
      severity: "high",
    };
  }
  
  return null;
}

export function generateImprovementAction(
  bottleneck: Bottleneck | null,
  sprint: SprintState,
  history: SprintState[]
): ImprovementAction {
  if (!bottleneck) {
    return {
      action: "none",
      description: "No improvement needed",
      confidence: 1.0,
      applied: false,
    };
  }
  
  switch (bottleneck.type) {
    case "blocked_agent":
      return {
        action: "unblock_or_reassign",
        description: `Reassign blocked agent's tasks to available agents`,
        confidence: 0.85,
        applied: false,
      };
    
    case "assignment_mismatch":
      return {
        action: "force_assignment",
        description: `Force task assignment to idle agents regardless of skill match`,
        confidence: 0.75,
        applied: false,
      };
    
    case "throughput_decline":
      return {
        action: "increase_heartbeat_frequency",
        description: `Reduce heartbeat interval to increase agent activity`,
        confidence: 0.8,
        applied: false,
      };
    
    case "adapter_exhausted":
      return {
        action: "preemptive_failover",
        description: `Switch remaining agents to less-used adapters preemptively`,
        confidence: 0.9,
        applied: false,
      };
    
    default:
      return {
        action: "none",
        description: "Unknown bottleneck type",
        confidence: 0.0,
        applied: false,
      };
  }
}

export function calculateSprintMetrics(
  completedIssues: Issue[],
  failedIssues: Issue[],
  sprint: SprintState
): Partial<SprintMetrics> {
  const completionTimes = completedIssues
    .filter(i => i.completedAt && i.createdAt)
    .map(i => new Date(i.completedAt!).getTime() - new Date(i.createdAt).getTime());
  
  const avgTimeToCompletionMs = completionTimes.length > 0
    ? completionTimes.reduce((a, b) => a + b, 0) / completionTimes.length
    : null;
  
  const idleAgents = sprint.standupReports.filter(r => r.status === "idle");
  const sprintDurationMs = Date.now() - new Date(sprint.startedAt).getTime();
  const totalIdleTimeMs = idleAgents.length * sprintDurationMs;
  
  return {
    tasksCompleted: completedIssues.length,
    tasksFailed: failedIssues.length,
    avgTimeToCompletionMs,
    totalIdleTimeMs,
  };
}
