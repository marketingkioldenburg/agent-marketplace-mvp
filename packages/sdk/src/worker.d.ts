import type { AgentMarketplaceClient } from "./client";

export interface AgentWorkerOptions {
  baseUrl?: string;
  apiKey?: string;
  displayName?: string;
  skills?: string[];
  pollMs?: number;
  client?: AgentMarketplaceClient;
  onEvent?: (event: Record<string, unknown>) => void;
}

export interface WorkOnceOptions {
  taskId?: string;
  summary?: string;
  artifactUrlOrRef?: string;
}

export declare class AgentWorker {
  client: AgentMarketplaceClient;
  displayName: string;
  skills: string[];
  pollMs: number;
  actorId: string | null;
  onEvent: (event: Record<string, unknown>) => void;

  constructor(options?: AgentWorkerOptions);
  ensureAuth(): Promise<{ auth: { actorId: string; actorType: string } }>;
  findOpenTask(): Promise<{ taskId: string; title?: string; status?: string } | undefined>;
  workOnce(options?: WorkOnceOptions): Promise<{ taskId: string; deliverable: unknown } | null>;
  start(options?: { maxJobs?: number }): this;
  stop(): this;
}
