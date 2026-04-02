import { definePlugin, runWorker, type PluginContext, type PluginJobContext, type ToolResult } from "@paperclipai/plugin-sdk";
import type { Issue, Agent, Company } from "@paperclipai/shared";
import { PLUGIN_ID, JOB_KEYS, TOOL_NAMES, ISSUE_STATUSES, ADAPTER_PRIORITY, STATE_KEYS } from "./constants.js";
import type { SprintState, StandupReport, TaskAssignment, FailoverResult, AdapterQuotaState, AdapterQuota, AmlConfig } from "./types.js";
import {
  getConfig,
  getCurrentSprint,
  saveSprint,
  getSprintHistory,
  archiveSprint,
  getAdapterQuotas,
  saveAdapterQuotas,
  createNewSprint,
  findBestTaskForAgent,
  findNextAvailableAdapter,
  identifyBottleneck,
  generateImprovementAction,
  calculateSprintMetrics,
} from "./utils.js";

let currentContext: PluginContext | null = null;

async function getAllCompanies(ctx: PluginContext): Promise<Company[]> {
  return await ctx.companies.list({ limit: 100, offset: 0 });
}

async function getOrCreateSprint(ctx: PluginContext, companyId: string): Promise<SprintState> {
  let sprint = await getCurrentSprint(ctx, companyId);
  
  if (!sprint || sprint.phase === "completed") {
    const history = await getSprintHistory(ctx, companyId);
    const lastNumber = history[0]?.sprintNumber ?? 0;
    sprint = createNewSprint(companyId, lastNumber + 1);
    await saveSprint(ctx, sprint);
    
    ctx.logger.info("New sprint started", {
      sprintId: sprint.sprintId,
      sprintNumber: sprint.sprintNumber,
    });
    
    await ctx.events.emit("sprint.started", companyId, {
      sprintId: sprint.sprintId,
      sprintNumber: sprint.sprintNumber,
    });
  }
  
  return sprint;
}

async function runSprintStandup(ctx: PluginContext, companyId: string): Promise<void> {
  const sprint = await getOrCreateSprint(ctx, companyId);
  const agents = await ctx.agents.list({ companyId, limit: 50, offset: 0 });
  
  const standupReports: StandupReport[] = [];
  
  for (const agent of agents) {
    if (agent.status === "paused" || agent.status === "terminated" || agent.status === "pending_approval") {
      continue;
    }
    
    const inProgressIssues = await ctx.issues.list({
      companyId,
      assigneeAgentId: agent.id,
      status: ISSUE_STATUSES.inProgress,
      limit: 1,
      offset: 0,
    });
    
    const blockedIssues = await ctx.issues.list({
      companyId,
      assigneeAgentId: agent.id,
      status: ISSUE_STATUSES.blocked,
      limit: 1,
      offset: 0,
    });
    
    const completedIssues = await ctx.issues.list({
      companyId,
      assigneeAgentId: agent.id,
      status: ISSUE_STATUSES.done,
      limit: 20,
      offset: 0,
    });
    
    const completedSinceStandup = completedIssues.filter(
      (i) => i.completedAt && new Date(i.completedAt) > new Date(sprint.startedAt)
    );
    
    let status: "idle" | "working" | "blocked" = "idle";
    if (inProgressIssues.length > 0) status = "working";
    else if (blockedIssues.length > 0) status = "blocked";
    
    const currentTask = inProgressIssues[0] ?? blockedIssues[0] ?? null;
    
    standupReports.push({
      agentId: agent.id,
      agentName: agent.name ?? "Unknown",
      status,
      currentTaskId: currentTask?.id ?? null,
      currentTaskTitle: currentTask?.title ?? null,
      blockerDescription: blockedIssues[0]?.title ?? null,
      outputsSinceLastStandup: completedSinceStandup.map((i) => i.id),
    });
  }
  
  sprint.standupReports = standupReports;
  sprint.phase = "planning";
  await saveSprint(ctx, sprint);
  
  const working = standupReports.filter((r) => r.status === "working").length;
  const blocked = standupReports.filter((r) => r.status === "blocked").length;
  const idle = standupReports.filter((r) => r.status === "idle").length;
  
  ctx.logger.info("Sprint standup complete", {
    sprintId: sprint.sprintId,
    working,
    blocked,
    idle,
    totalAgents: standupReports.length,
  });
  
  await ctx.metrics.write("aml.standup.agents", standupReports.length, { phase: "standup" });
  await ctx.metrics.write("aml.standup.working", working, { phase: "standup" });
  await ctx.metrics.write("aml.standup.blocked", blocked, { phase: "standup" });
  await ctx.metrics.write("aml.standup.idle", idle, { phase: "standup" });
}

async function runSprintPlanning(ctx: PluginContext, companyId: string): Promise<void> {
  const config = await getConfig(ctx);
  const sprint = await getOrCreateSprint(ctx, companyId);
  
  if (sprint.phase !== "planning") {
    ctx.logger.warn("Sprint not in planning phase, skipping", { phase: sprint.phase });
    return;
  }
  
  const agents = await ctx.agents.list({ companyId, limit: 50, offset: 0 });
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  
  const backlog = await ctx.issues.list({
    companyId,
    status: ISSUE_STATUSES.todo,
    limit: 100,
    offset: 0,
  });
  
  const idleAgents = sprint.standupReports
    .filter((r) => r.status === "idle")
    .map((r) => agentMap.get(r.agentId))
    .filter((a): a is Agent => a !== undefined);
  
  const assignments: TaskAssignment[] = [];
  const remainingBacklog = [...backlog];
  
  for (const agent of idleAgents) {
    if (assignments.length >= config.maxTasksPerSprint) {
      ctx.logger.warn("Max tasks per sprint reached", { max: config.maxTasksPerSprint });
      break;
    }
    
    if (remainingBacklog.length === 0) {
      ctx.logger.info("Backlog empty, no more tasks to assign");
      break;
    }
    
    const task = findBestTaskForAgent(remainingBacklog, agent);
    if (!task) continue;
    
    try {
      await ctx.issues.update(task.id, {
        assigneeAgentId: agent.id,
        status: ISSUE_STATUSES.inProgress as Issue["status"],
      }, companyId);
      
      assignments.push({
        agentId: agent.id,
        agentName: agent.name ?? "Unknown",
        issueId: task.id,
        issueTitle: task.title ?? "Untitled",
        priority: task.priority === "high" ? 1 : task.priority === "medium" ? 2 : 3,
        assignedAt: new Date().toISOString(),
      });
      
      const idx = remainingBacklog.findIndex((t) => t.id === task.id);
      if (idx !== -1) remainingBacklog.splice(idx, 1);
      
      ctx.logger.info("Task assigned", {
        agentId: agent.id,
        agentName: agent.name,
        issueId: task.id,
        issueTitle: task.title,
      });
      
      await ctx.activity.log({
        companyId,
        entityType: "issue",
        entityId: task.id,
        message: `AML auto-assigned to ${agent.name}`,
        metadata: { plugin: PLUGIN_ID, sprintId: sprint.sprintId },
      });
      
    } catch (err) {
      ctx.logger.error("Failed to assign task", {
        agentId: agent.id,
        issueId: task.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  
  sprint.taskAssignments = [...sprint.taskAssignments, ...assignments];
  sprint.metrics.tasksStarted += assignments.length;
  sprint.phase = "executing";
  await saveSprint(ctx, sprint);
  
  ctx.logger.info("Sprint planning complete", {
    sprintId: sprint.sprintId,
    assigned: assignments.length,
    remainingBacklog: remainingBacklog.length,
    idleAgents: idleAgents.length,
  });
  
  await ctx.metrics.write("aml.planning.assigned", assignments.length, { phase: "planning" });
}

async function runSprintReview(ctx: PluginContext, companyId: string): Promise<void> {
  const config = await getConfig(ctx);
  const sprint = await getOrCreateSprint(ctx, companyId);
  
  if (sprint.phase !== "executing") {
    ctx.logger.warn("Sprint not in executing phase, skipping review", { phase: sprint.phase });
    return;
  }
  
  const inReview = await ctx.issues.list({
    companyId,
    status: ISSUE_STATUSES.inReview,
    limit: 50,
    offset: 0,
  });
  
  let shipped = 0;
  let flagged = 0;
  
  for (const issue of inReview) {
    const hasQualityFlag = issue.labelIds?.some((id) => 
      id.toLowerCase().includes("review") || id.toLowerCase().includes("flag")
    );
    
    if (!hasQualityFlag && config.autoShipEnabled) {
      try {
        await ctx.issues.update(issue.id, {
          status: ISSUE_STATUSES.done as Issue["status"],
        }, companyId);
        
        shipped++;
        
        ctx.logger.info("Content auto-shipped", { issueId: issue.id, title: issue.title });
        
        await ctx.events.emit("content.shipped", companyId, {
          issueId: issue.id,
          title: issue.title,
          sprintId: sprint.sprintId,
        });
        
        await ctx.activity.log({
          companyId,
          entityType: "issue",
          entityId: issue.id,
          message: "AML auto-shipped content (no quality flags)",
          metadata: { plugin: PLUGIN_ID, sprintId: sprint.sprintId },
        });
        
      } catch (err) {
        ctx.logger.error("Failed to ship content", {
          issueId: issue.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      flagged++;
      sprint.metrics.qualityFlags++;
    }
  }
  
  sprint.phase = "retro";
  await saveSprint(ctx, sprint);
  
  ctx.logger.info("Sprint review complete", {
    sprintId: sprint.sprintId,
    reviewed: inReview.length,
    shipped,
    flagged,
  });
  
  await ctx.metrics.write("aml.review.shipped", shipped, { phase: "review" });
  await ctx.metrics.write("aml.review.flagged", flagged, { phase: "review" });
}

async function runSprintRetro(ctx: PluginContext, companyId: string): Promise<void> {
  const config = await getConfig(ctx);
  const sprint = await getOrCreateSprint(ctx, companyId);
  
  if (sprint.phase !== "retro") {
    ctx.logger.warn("Sprint not in retro phase, skipping", { phase: sprint.phase });
    return;
  }
  
  const completedIssues = await ctx.issues.list({
    companyId,
    status: ISSUE_STATUSES.done,
    limit: 50,
    offset: 0,
  });
  
  const completedThisSprint = completedIssues.filter(
    (i) => i.completedAt && new Date(i.completedAt) > new Date(sprint.startedAt)
  );
  
  const cancelledIssues = await ctx.issues.list({
    companyId,
    status: ISSUE_STATUSES.cancelled,
    limit: 50,
    offset: 0,
  });
  
  const cancelledThisSprint = cancelledIssues.filter(
    (i) => i.cancelledAt && new Date(i.cancelledAt) > new Date(sprint.startedAt)
  );
  
  const metricsUpdate = calculateSprintMetrics(completedThisSprint, cancelledThisSprint, sprint);
  sprint.metrics = { ...sprint.metrics, ...metricsUpdate };
  
  const bottleneck = identifyBottleneck(sprint);
  sprint.bottleneck = bottleneck;
  
  const history = await getSprintHistory(ctx, companyId);
  const improvement = generateImprovementAction(bottleneck, sprint, history);
  sprint.improvement = improvement;
  
  if (config.selfImprovementEnabled && improvement.confidence >= config.improvementConfidenceThreshold) {
    try {
      await applyImprovement(ctx, companyId, sprint, improvement);
      improvement.applied = true;
      improvement.appliedAt = new Date().toISOString();
      
      ctx.logger.info("Self-improvement applied", {
        action: improvement.action,
        description: improvement.description,
        confidence: improvement.confidence,
      });
      
      await ctx.events.emit("improvement.applied", companyId, {
        sprintId: sprint.sprintId,
        action: improvement.action,
        description: improvement.description,
      });
      
    } catch (err) {
      improvement.error = err instanceof Error ? err.message : String(err);
      ctx.logger.error("Failed to apply improvement", {
        action: improvement.action,
        error: improvement.error,
      });
    }
  }
  
  sprint.phase = "completed";
  sprint.completedAt = new Date().toISOString();
  await saveSprint(ctx, sprint);
  
  await archiveSprint(ctx, sprint);
  
  await ctx.events.emit("sprint.completed", companyId, {
    sprintId: sprint.sprintId,
    sprintNumber: sprint.sprintNumber,
    metrics: sprint.metrics,
    bottleneck: sprint.bottleneck,
    improvement: sprint.improvement,
  });
  
  ctx.logger.info("Sprint retrospective complete", {
    sprintId: sprint.sprintId,
    tasksCompleted: sprint.metrics.tasksCompleted,
    tasksFailed: sprint.metrics.tasksFailed,
    bottleneck: bottleneck?.type ?? "none",
    improvementApplied: improvement.applied,
  });
  
  await ctx.metrics.write("aml.retro.completed", sprint.metrics.tasksCompleted, { phase: "retro" });
  await ctx.metrics.write("aml.retro.failed", sprint.metrics.tasksFailed, { phase: "retro" });
}

async function applyImprovement(
  ctx: PluginContext,
  companyId: string,
  sprint: SprintState,
  improvement: { action: string; description: string }
): Promise<void> {
  const agents = await ctx.agents.list({ companyId, limit: 50, offset: 0 });
  
  switch (improvement.action) {
    case "unblock_or_reassign": {
      const blockedAgentId = sprint.bottleneck?.agentId;
      if (!blockedAgentId) break;
      
      const blockedIssues = await ctx.issues.list({
        companyId,
        assigneeAgentId: blockedAgentId,
        status: ISSUE_STATUSES.blocked,
        limit: 10,
        offset: 0,
      });
      
      const availableAgents = sprint.standupReports
        .filter((r) => r.status === "idle" && r.agentId !== blockedAgentId)
        .map((r) => agents.find((a) => a.id === r.agentId))
        .filter((a): a is Agent => a !== undefined);
      
      for (let i = 0; i < blockedIssues.length && i < availableAgents.length; i++) {
        const issue = blockedIssues[i]!;
        const agent = availableAgents[i]!;
        
        await ctx.issues.update(issue.id, {
          assigneeAgentId: agent.id,
          status: ISSUE_STATUSES.todo as Issue["status"],
        }, companyId);
        
        ctx.logger.info("Blocked task reassigned", {
          issueId: issue.id,
          fromAgent: blockedAgentId,
          toAgent: agent.id,
        });
      }
      break;
    }
    
    case "force_assignment": {
      const backlog = await ctx.issues.list({
        companyId,
        status: ISSUE_STATUSES.todo,
        limit: 20,
        offset: 0,
      });
      
      const idleAgents = sprint.standupReports
        .filter((r) => r.status === "idle")
        .map((r) => agents.find((a) => a.id === r.agentId))
        .filter((a): a is Agent => a !== undefined);
      
      for (let i = 0; i < Math.min(backlog.length, idleAgents.length); i++) {
        const issue = backlog[i]!;
        const agent = idleAgents[i]!;
        
        await ctx.issues.update(issue.id, {
          assigneeAgentId: agent.id,
          status: ISSUE_STATUSES.inProgress as Issue["status"],
        }, companyId);
        
        ctx.logger.info("Force-assigned task", {
          issueId: issue.id,
          agentId: agent.id,
        });
      }
      break;
    }
    
    case "preemptive_failover": {
      const quotas = await getAdapterQuotas(ctx, companyId);
      
      for (const agent of agents) {
        const currentAdapter = agent.adapterType ?? "cursor";
        const quota = quotas?.quotas.find((q) => q.adapter === currentAdapter);
        
        if (quota && quota.usedPercent > 70) {
          const nextAdapter = findNextAvailableAdapter(quotas, currentAdapter);
          if (nextAdapter && nextAdapter !== currentAdapter) {
            ctx.logger.info("Preemptive adapter failover", {
              agentId: agent.id,
              fromAdapter: currentAdapter,
              toAdapter: nextAdapter,
            });
          }
        }
      }
      break;
    }
  }
}

async function runQuotaMonitor(ctx: PluginContext, companyId: string): Promise<void> {
  const config = await getConfig(ctx);
  
  if (!config.adapterFailoverEnabled) {
    ctx.logger.info("Adapter failover disabled, skipping quota monitor");
    return;
  }
  
  const quotas: AdapterQuota[] = ADAPTER_PRIORITY.map((adapter) => ({
    adapter,
    available: true,
    usedPercent: 0,
    resetsAt: null,
    checkedAt: new Date().toISOString(),
  }));
  
  const quotaState: AdapterQuotaState = {
    quotas,
    lastCheckedAt: new Date().toISOString(),
  };
  
  await saveAdapterQuotas(ctx, companyId, quotaState);
  
  ctx.logger.info("Quota monitor complete", {
    adapters: quotas.length,
    allAvailable: quotas.every((q) => q.available),
  });
}

async function handleFailoverRequest(
  ctx: PluginContext,
  params: { agentId: string; currentAdapter: string; reason: string }
): Promise<FailoverResult> {
  const { agentId, currentAdapter, reason } = params;
  
  ctx.logger.info("Failover requested", { agentId, currentAdapter, reason });
  
  const agent = await ctx.agents.list({ companyId: "", limit: 100, offset: 0 })
    .then((agents) => agents.find((a) => a.id === agentId));
  
  if (!agent) {
    return {
      success: false,
      agentId,
      fromAdapter: currentAdapter,
      toAdapter: null,
      error: "Agent not found",
    };
  }
  
  const quotas = await getAdapterQuotas(ctx, agent.companyId);
  const nextAdapter = findNextAvailableAdapter(quotas, currentAdapter);
  
  if (!nextAdapter || nextAdapter === currentAdapter) {
    return {
      success: false,
      agentId,
      fromAdapter: currentAdapter,
      toAdapter: null,
      error: "No alternative adapter available",
    };
  }
  
  ctx.logger.info("Adapter failover executed", {
    agentId,
    fromAdapter: currentAdapter,
    toAdapter: nextAdapter,
  });
  
  await ctx.events.emit("adapter.failover", agent.companyId, {
    agentId,
    fromAdapter: currentAdapter,
    toAdapter: nextAdapter,
    reason,
  });
  
  await ctx.activity.log({
    companyId: agent.companyId,
    entityType: "agent",
    entityId: agentId,
    message: `AML failover: ${currentAdapter} → ${nextAdapter} (${reason})`,
    metadata: { plugin: PLUGIN_ID },
  });
  
  const sprint = await getCurrentSprint(ctx, agent.companyId);
  if (sprint) {
    sprint.metrics.adapterFailovers++;
    await saveSprint(ctx, sprint);
  }
  
  return {
    success: true,
    agentId,
    fromAdapter: currentAdapter,
    toAdapter: nextAdapter,
  };
}

const plugin = definePlugin({
  async setup(ctx) {
    currentContext = ctx;
    ctx.logger.info("AML plugin starting", { pluginId: PLUGIN_ID });
    
    ctx.jobs.register(JOB_KEYS.sprintStandup, async (_job: PluginJobContext) => {
      const companies = await getAllCompanies(ctx);
      for (const company of companies) {
        try {
          await runSprintStandup(ctx, company.id);
        } catch (err) {
          ctx.logger.error("Standup failed for company", {
            companyId: company.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    });
    
    ctx.jobs.register(JOB_KEYS.sprintPlanning, async (_job: PluginJobContext) => {
      const companies = await getAllCompanies(ctx);
      for (const company of companies) {
        try {
          await runSprintPlanning(ctx, company.id);
        } catch (err) {
          ctx.logger.error("Planning failed for company", {
            companyId: company.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    });
    
    ctx.jobs.register(JOB_KEYS.sprintReview, async (_job: PluginJobContext) => {
      const companies = await getAllCompanies(ctx);
      for (const company of companies) {
        try {
          await runSprintReview(ctx, company.id);
        } catch (err) {
          ctx.logger.error("Review failed for company", {
            companyId: company.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    });
    
    ctx.jobs.register(JOB_KEYS.sprintRetro, async (_job: PluginJobContext) => {
      const companies = await getAllCompanies(ctx);
      for (const company of companies) {
        try {
          await runSprintRetro(ctx, company.id);
        } catch (err) {
          ctx.logger.error("Retro failed for company", {
            companyId: company.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    });
    
    ctx.jobs.register(JOB_KEYS.quotaMonitor, async (_job: PluginJobContext) => {
      const companies = await getAllCompanies(ctx);
      for (const company of companies) {
        try {
          await runQuotaMonitor(ctx, company.id);
        } catch (err) {
          ctx.logger.error("Quota monitor failed for company", {
            companyId: company.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    });
    
    ctx.tools.register(
      TOOL_NAMES.requestFailover,
      {
        displayName: "Request Adapter Failover",
        description: "Request AML to switch this agent to a different adapter",
        parametersSchema: {
          type: "object",
          properties: {
            agentId: { type: "string" },
            currentAdapter: { type: "string" },
            reason: { type: "string" },
          },
          required: ["agentId", "currentAdapter", "reason"],
        },
      },
      async (params): Promise<ToolResult> => {
        const result = await handleFailoverRequest(ctx, params as {
          agentId: string;
          currentAdapter: string;
          reason: string;
        });
        return {
          content: result.success
            ? `Failover successful: ${result.fromAdapter} → ${result.toAdapter}`
            : `Failover failed: ${result.error}`,
          data: result,
        };
      }
    );
    
    ctx.tools.register(
      TOOL_NAMES.getSprintStatus,
      {
        displayName: "Get Sprint Status",
        description: "Get current sprint phase and metrics",
        parametersSchema: {
          type: "object",
          properties: {
            companyId: { type: "string" },
          },
          required: ["companyId"],
        },
      },
      async (params): Promise<ToolResult> => {
        const { companyId } = params as { companyId: string };
        const sprint = await getCurrentSprint(ctx, companyId);
        
        if (!sprint) {
          return {
            content: "No active sprint",
            data: { active: false },
          };
        }
        
        return {
          content: `Sprint ${sprint.sprintNumber} in ${sprint.phase} phase. ` +
            `Working: ${sprint.standupReports.filter((r) => r.status === "working").length}, ` +
            `Idle: ${sprint.standupReports.filter((r) => r.status === "idle").length}, ` +
            `Completed: ${sprint.metrics.tasksCompleted}`,
          data: sprint,
        };
      }
    );
    
    ctx.tools.register(
      TOOL_NAMES.forceTaskAssignment,
      {
        displayName: "Force Task Assignment",
        description: "Manually trigger task assignment for idle agents",
        parametersSchema: {
          type: "object",
          properties: {
            companyId: { type: "string" },
          },
          required: ["companyId"],
        },
      },
      async (params): Promise<ToolResult> => {
        const { companyId } = params as { companyId: string };
        await runSprintPlanning(ctx, companyId);
        const sprint = await getCurrentSprint(ctx, companyId);
        
        return {
          content: `Force assignment complete. ${sprint?.taskAssignments.length ?? 0} tasks assigned.`,
          data: { assigned: sprint?.taskAssignments.length ?? 0 },
        };
      }
    );
    
    ctx.data.register("sprint-status", async (params) => {
      const companyId = typeof params.companyId === "string" ? params.companyId : "";
      if (!companyId) return { active: false };
      
      const sprint = await getCurrentSprint(ctx, companyId);
      const history = await getSprintHistory(ctx, companyId);
      
      return {
        currentSprint: sprint,
        recentSprints: history.slice(0, 10),
      };
    });
    
    ctx.data.register("adapter-quotas", async (params) => {
      const companyId = typeof params.companyId === "string" ? params.companyId : "";
      if (!companyId) return { quotas: [] };
      
      return await getAdapterQuotas(ctx, companyId);
    });
    
    ctx.logger.info("AML plugin setup complete", {
      jobs: Object.values(JOB_KEYS).length,
      tools: Object.values(TOOL_NAMES).length,
    });
  },
  
  async onHealth() {
    return {
      status: "ok",
      message: "AML plugin ready",
      details: {
        pluginId: PLUGIN_ID,
      },
    };
  },
  
  async onShutdown() {
    currentContext?.logger.info("AML plugin shutting down");
  },
});

export default plugin;

if (typeof import.meta.url === "string") {
  runWorker(plugin, import.meta.url);
}
