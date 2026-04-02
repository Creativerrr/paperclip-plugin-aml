export const PLUGIN_ID = "paperclip-aml";

export const JOB_KEYS = {
  sprintStandup: "sprint-standup",
  sprintPlanning: "sprint-planning",
  sprintReview: "sprint-review",
  sprintRetro: "sprint-retro",
  quotaMonitor: "quota-monitor",
} as const;

export const TOOL_NAMES = {
  requestFailover: "aml-request-failover",
  getSprintStatus: "aml-get-sprint-status",
  forceTaskAssignment: "aml-force-task-assignment",
} as const;

export const STATE_KEYS = {
  currentSprint: "aml-current-sprint",
  adapterQuotas: "aml-adapter-quotas",
  sprintHistory: "aml-sprint-history",
  improvements: "aml-improvements",
} as const;

export const ADAPTER_PRIORITY = [
  "cursor",
  "claude_local", 
  "codex_local",
  "gemini_local",
  "opencode_local",
  "pi_local",
] as const;

export const ISSUE_STATUSES = {
  backlog: "backlog",
  todo: "todo",
  inProgress: "in_progress",
  inReview: "in_review",
  blocked: "blocked",
  done: "done",
  cancelled: "cancelled",
} as const;

export const AGENT_ROLES = {
  ceo: "ceo",
  cmo: "cmo",
  general: "general",
} as const;

export const ROLE_KEYWORDS: Record<string, string[]> = {
  ceo: ["strategy", "decision", "board", "hire", "fire", "budget", "approve", "delegate", "directive"],
  cmo: ["marketing", "brand", "campaign", "trend", "research", "content", "social", "viral", "audience"],
  video: ["video", "reel", "tiktok", "short", "edit", "template", "visual", "animation", "logo"],
  copywriter: ["copy", "caption", "hook", "script", "text", "write", "translate", "localize", "mongolian"],
  sales: ["sales", "lead", "prospect", "deal", "revenue", "client", "pitch"],
};

export const DEFAULT_CONFIG = {
  sprintDurationMinutes: 15,
  maxTasksPerSprint: 20,
  autoShipEnabled: true,
  adapterFailoverEnabled: true,
  selfImprovementEnabled: true,
  improvementConfidenceThreshold: 0.8,
};
