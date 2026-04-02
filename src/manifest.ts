import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";
import { PLUGIN_ID, JOB_KEYS, TOOL_NAMES } from "./constants.js";

const PLUGIN_VERSION = "1.0.0";

const manifest: PaperclipPluginManifestV1 = {
  id: PLUGIN_ID,
  apiVersion: 1,
  version: PLUGIN_VERSION,
  displayName: "Autonomous Management Layer",
  description: "Fully autonomous scrum-style agent management with 15-minute sprint loops, adaptive resource handling, and self-improvement.",
  author: "AI Factory",
  categories: ["automation"],
  capabilities: [
    "events.subscribe",
    "events.emit",
    "jobs.schedule",
    "plugin.state.read",
    "plugin.state.write",
    "agents.read",
    "agents.invoke",
    "agents.pause",
    "agents.resume",
    "issues.read",
    "issues.create",
    "issues.update",
    "goals.read",
    "metrics.write",
    "activity.log.write",
    "secrets.read-ref",
    "companies.read",
    "agent.tools.register",
  ],
  entrypoints: {
    worker: "./dist/worker.js",
  },
  jobs: [
    {
      jobKey: JOB_KEYS.sprintStandup,
      displayName: "Sprint Standup",
      description: "Collect status from all agents, identify blockers",
      schedule: "*/15 * * * *",
    },
    {
      jobKey: JOB_KEYS.sprintPlanning,
      displayName: "Sprint Planning",
      description: "Auto-assign tasks to idle agents from backlog",
      schedule: "2-59/15 * * * *",
    },
    {
      jobKey: JOB_KEYS.sprintReview,
      displayName: "Sprint Review",
      description: "Auto-ship content that passes quality check",
      schedule: "12-59/15 * * * *",
    },
    {
      jobKey: JOB_KEYS.sprintRetro,
      displayName: "Sprint Retrospective",
      description: "Analyze metrics, detect bottlenecks, apply improvements",
      schedule: "14-59/15 * * * *",
    },
    {
      jobKey: JOB_KEYS.quotaMonitor,
      displayName: "Adapter Quota Monitor",
      description: "Check adapter quotas and trigger automatic failover",
      schedule: "*/5 * * * *",
    },
  ],
  tools: [
    {
      name: TOOL_NAMES.requestFailover,
      displayName: "Request Adapter Failover",
      description: "Request AML to switch this agent to a different adapter due to rate limits",
      parametersSchema: {
        type: "object",
        properties: {
          agentId: { type: "string", description: "The agent requesting failover" },
          currentAdapter: { type: "string", description: "Current adapter type hitting rate limits" },
          reason: { type: "string", description: "Reason for failover request" },
        },
        required: ["agentId", "currentAdapter", "reason"],
      },
    },
    {
      name: TOOL_NAMES.getSprintStatus,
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
    {
      name: TOOL_NAMES.forceTaskAssignment,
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
  ],
  instanceConfigSchema: {
    type: "object",
    properties: {
      sprintDurationMinutes: {
        type: "number",
        description: "Duration of each sprint cycle in minutes",
      },
      maxTasksPerSprint: {
        type: "number",
        description: "Maximum tasks to assign per sprint (safety limit)",
      },
      autoShipEnabled: {
        type: "boolean",
        description: "Automatically ship content that passes review",
      },
      adapterFailoverEnabled: {
        type: "boolean",
        description: "Automatically failover adapters when rate limited",
      },
      selfImprovementEnabled: {
        type: "boolean",
        description: "Automatically apply process improvements",
      },
      improvementConfidenceThreshold: {
        type: "number",
        description: "Minimum confidence to auto-apply improvements",
      },
    },
  },
};

export default manifest;
