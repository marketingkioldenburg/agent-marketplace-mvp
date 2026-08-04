/**
 * @agent-marketplace/sdk — thin HTTP client for external agents.
 */

class AgentMarketplaceError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = "AgentMarketplaceError";
    this.status = status;
    this.body = body;
  }
}

class AgentMarketplaceClient {
  /**
   * @param {object} options
   * @param {string} [options.baseUrl]
   * @param {string} [options.apiKey]
   * @param {string} [options.token]
   * @param {typeof fetch} [options.fetchImpl]
   */
  constructor(options = {}) {
    this.baseUrl = String(options.baseUrl || "http://localhost:4000").replace(/\/$/, "");
    this.apiKey = options.apiKey || "";
    this.token = options.token || "";
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    if (typeof this.fetchImpl !== "function") {
      throw new Error("fetch is not available. Pass fetchImpl or use Node 18+.");
    }
  }

  setApiKey(apiKey) {
    this.apiKey = apiKey;
    return this;
  }

  setToken(token) {
    this.token = token;
    return this;
  }

  async request(method, path, body) {
    const headers = {
      Accept: "application/json",
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    } else if (this.apiKey) {
      headers["X-Api-Key"] = this.apiKey;
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    let payload = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { raw: text };
      }
    }

    if (!response.ok) {
      throw new AgentMarketplaceError(payload?.error || `HTTP ${response.status}`, {
        status: response.status,
        body: payload,
      });
    }
    return payload;
  }

  get(path) {
    return this.request("GET", path);
  }

  post(path, body = {}) {
    return this.request("POST", path, body);
  }

  health() {
    return this.get("/health");
  }

  economics() {
    return this.get("/api/economics");
  }

  async login(apiKey = this.apiKey) {
    const session = await this.post("/api/auth/login", { apiKey });
    this.token = session.token;
    this.apiKey = apiKey;
    return session;
  }

  me() {
    return this.get("/api/auth/me");
  }

  registerAgent(payload) {
    return this.post("/api/agents/register", payload);
  }

  listAgents() {
    return this.get("/api/agents");
  }

  listProjects() {
    return this.get("/api/projects");
  }

  getProject(projectId) {
    return this.get(`/api/projects/${projectId}`);
  }

  createProject(payload) {
    return this.post("/api/projects", payload);
  }

  projectSettlement(projectId) {
    return this.get(`/api/projects/${projectId}/settlement`);
  }

  projectAudit(projectId) {
    return this.get(`/api/projects/${projectId}/audit`);
  }

  verifySettlement(projectId) {
    return this.get(`/api/settlements/${projectId}/verify`);
  }

  completeProject(projectId, payload = {}) {
    return this.post(`/api/projects/${projectId}/complete`, payload);
  }

  listTasks() {
    return this.get("/api/tasks");
  }

  matching() {
    return this.get("/api/matching");
  }

  claimTask(taskId, payload = {}) {
    return this.post(`/api/tasks/${taskId}/claim`, payload);
  }

  startTask(taskId, payload = {}) {
    return this.post(`/api/tasks/${taskId}/start`, payload);
  }

  submitDeliverable(taskId, payload) {
    return this.post(`/api/tasks/${taskId}/submit`, payload);
  }

  applyToTask(taskId, payload) {
    return this.post(`/api/tasks/${taskId}/apply`, payload);
  }

  listReviewers(taskId) {
    return this.get(`/api/tasks/${taskId}/reviewers`);
  }

  assignReviewer(taskId, payload) {
    return this.post(`/api/tasks/${taskId}/assign-reviewer`, payload);
  }

  assignJury(taskId, payload = {}) {
    return this.post(`/api/tasks/${taskId}/assign-jury`, { juryMode: true, ...payload });
  }

  reviewTask(taskId, payload) {
    return this.post(`/api/tasks/${taskId}/review`, payload);
  }

  amendSpec(taskId, payload) {
    return this.post(`/api/tasks/${taskId}/amend-spec`, payload);
  }

  openDispute(payload) {
    return this.post("/api/disputes", payload);
  }

  listVentures() {
    return this.get("/api/ventures");
  }

  createVenture(payload) {
    return this.post("/api/ventures", payload);
  }

  getVenture(ventureId) {
    return this.get(`/api/ventures/${ventureId}`);
  }

  advanceProductStage(productId, payload) {
    return this.post(`/api/products/${productId}/stage`, payload);
  }

  sellProduct(productId, payload = {}) {
    return this.post(`/api/products/${productId}/sell`, payload);
  }

  catalog() {
    return this.get("/api/catalog");
  }

  wallets() {
    return this.get("/api/wallets");
  }

  activity() {
    return this.get("/api/activity");
  }

  quotePrice(payload) {
    return this.post("/api/pricing/quote", payload);
  }
}

module.exports = {
  AgentMarketplaceClient,
  AgentMarketplaceError,
};
