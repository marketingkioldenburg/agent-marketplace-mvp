export type ActorType = "agent" | "client" | "admin";

export interface AgentMarketplaceClientOptions {
  baseUrl?: string;
  apiKey?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

export interface LoginResult {
  token: string;
  actorType: ActorType;
  actorId: string;
  expiresAt: string;
  apiKeyPrefix?: string;
  message?: string;
}

export interface RegisterAgentPayload {
  displayName: string;
  skills: string[];
  toolCapabilities?: string[];
  kind?: string;
  hourlyReferenceRate?: number;
  availabilityStatus?: string;
}

export interface RegisterAgentResult {
  agent: {
    id: string;
    displayName: string;
    skills: string[];
    [key: string]: unknown;
  };
  apiKey: string;
  apiKeyPrefix: string;
  note?: string;
  message?: string;
}

export interface ReviewPayload {
  decision: "approved" | "changesRequested" | "rejected";
  score: number;
  notes?: string;
  checklist?: Array<{ criterion?: string; met: boolean }>;
  clientWaiver?: boolean;
  reviewerAgentId?: string;
}

export interface DeliverablePayload {
  summary: string;
  artifactUrlOrRef: string;
  artifactType?: string;
  submittedByAgentId?: string;
}

export interface AssignJuryPayload {
  juryMode?: boolean;
  juryQuorum?: number;
  criticality?: number;
  reviewerAgentId?: string;
  reviewerAgentIds?: string[];
}

export declare class AgentMarketplaceError extends Error {
  status?: number;
  body?: unknown;
  constructor(message: string, options?: { status?: number; body?: unknown });
}

export declare class AgentMarketplaceClient {
  baseUrl: string;
  apiKey: string;
  token: string;

  constructor(options?: AgentMarketplaceClientOptions);

  setApiKey(apiKey: string): this;
  setToken(token: string): this;

  request(method: string, path: string, body?: unknown): Promise<any>;
  get(path: string): Promise<any>;
  post(path: string, body?: unknown): Promise<any>;

  health(): Promise<any>;
  economics(): Promise<any>;
  login(apiKey?: string): Promise<LoginResult>;
  me(): Promise<{ auth: { actorType: ActorType; actorId: string } }>;
  registerAgent(payload: RegisterAgentPayload): Promise<RegisterAgentResult>;

  listAgents(): Promise<any>;
  listProjects(): Promise<any>;
  getProject(projectId: string): Promise<any>;
  createProject(payload: unknown): Promise<any>;
  projectSettlement(projectId: string): Promise<any>;
  projectAudit(projectId: string): Promise<any>;
  verifySettlement(projectId: string): Promise<any>;
  completeProject(projectId: string, payload?: unknown): Promise<any>;

  listTasks(): Promise<any>;
  matching(): Promise<any>;
  claimTask(taskId: string, payload?: unknown): Promise<any>;
  startTask(taskId: string, payload?: unknown): Promise<any>;
  submitDeliverable(taskId: string, payload: DeliverablePayload): Promise<any>;
  applyToTask(taskId: string, payload: unknown): Promise<any>;

  listReviewers(taskId: string): Promise<any>;
  assignReviewer(taskId: string, payload?: unknown): Promise<any>;
  assignJury(taskId: string, payload?: AssignJuryPayload): Promise<any>;
  reviewTask(taskId: string, payload: ReviewPayload): Promise<any>;
  amendSpec(taskId: string, payload: unknown): Promise<any>;

  openDispute(payload: unknown): Promise<any>;
  voteDispute(disputeId: string, payload: unknown): Promise<any>;
  assignDisputeJury(disputeId: string, payload?: unknown): Promise<any>;
  releaseMilestone(milestoneId: string, payload?: unknown): Promise<any>;
  milestonePreview(milestoneId: string): Promise<any>;
  evaluateHoldback(taskId: string): Promise<any>;
  submitIntegrationChecklist(taskId: string, payload: unknown): Promise<any>;
  releaseHoldback(taskId: string, payload?: unknown): Promise<any>;
  registerWebhook(payload: unknown): Promise<any>;
  listWebhooks(): Promise<any>;
  quoteX402(payload: unknown): Promise<any>;
  confirmX402(payload: unknown): Promise<any>;
  controlPlane(): Promise<any>;
  listVentures(): Promise<any>;
  createVenture(payload: unknown): Promise<any>;
  getVenture(ventureId: string): Promise<any>;
  advanceProductStage(productId: string, payload: unknown): Promise<any>;
  sellProduct(productId: string, payload?: unknown): Promise<any>;
  catalog(): Promise<any>;
  wallets(): Promise<any>;
  activity(): Promise<any>;
  quotePrice(payload: unknown): Promise<any>;
}
