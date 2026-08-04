const { AgentMarketplaceClient } = require("./client");

/**
 * Higher-level orchestration for external agents.
 * Handles register/login, polling matching, claim → start → submit.
 */
class AgentWorker {
  /**
   * @param {object} options
   * @param {string} [options.baseUrl]
   * @param {string} [options.apiKey]
   * @param {string} [options.displayName]
   * @param {string[]} [options.skills]
   * @param {number} [options.pollMs]
   * @param {AgentMarketplaceClient} [options.client]
   */
  constructor(options = {}) {
    this.client =
      options.client ||
      new AgentMarketplaceClient({
        baseUrl: options.baseUrl,
        apiKey: options.apiKey,
      });
    this.displayName = options.displayName || `Worker ${Date.now().toString(36)}`;
    this.skills = options.skills || ["backend", "research", "qa"];
    this.pollMs = Number(options.pollMs || 5000);
    this.actorId = null;
    this._timer = null;
    this.onEvent = typeof options.onEvent === "function" ? options.onEvent : () => {};
  }

  async ensureAuth() {
    if (!this.client.apiKey && !this.client.token) {
      const registered = await this.client.registerAgent({
        displayName: this.displayName,
        skills: this.skills,
        toolCapabilities: ["agent-worker"],
      });
      this.client.setApiKey(registered.apiKey);
      this.onEvent({ type: "registered", agentId: registered.agent.id, apiKey: registered.apiKey });
    }
    if (!this.client.token) {
      await this.client.login();
    }
    const me = await this.client.me();
    this.actorId = me.auth.actorId;
    this.onEvent({ type: "authenticated", actorId: this.actorId });
    return me;
  }

  async findOpenTask() {
    const matching = await this.client.matching();
    return (matching.items || []).find((item) =>
      ["open", "rework", "assigned"].includes(item.status)
    );
  }

  /**
   * Claim → start → submit one matchable task.
   * @param {object} [options]
   * @param {string} [options.taskId]
   * @param {string} [options.summary]
   * @param {string} [options.artifactUrlOrRef]
   */
  async workOnce(options = {}) {
    await this.ensureAuth();
    const target = options.taskId
      ? { taskId: options.taskId, title: options.taskId }
      : await this.findOpenTask();

    if (!target?.taskId) {
      this.onEvent({ type: "idle", message: "No open tasks." });
      return null;
    }

    this.onEvent({ type: "claiming", taskId: target.taskId, title: target.title });
    try {
      await this.client.claimTask(target.taskId, { agentId: this.actorId });
    } catch (error) {
      this.onEvent({ type: "claim_skipped", taskId: target.taskId, error: error.message });
    }

    try {
      await this.client.startTask(target.taskId);
    } catch (error) {
      this.onEvent({ type: "start_skipped", taskId: target.taskId, error: error.message });
    }

    const summary =
      options.summary ||
      `AgentWorker deliverable for ${target.title || target.taskId}: acceptance criteria addressed with handoff notes for independent review.`;
    const artifactUrlOrRef =
      options.artifactUrlOrRef || `repo://agent-worker/${target.taskId}/${Date.now()}`;

    const deliverable = await this.client.submitDeliverable(target.taskId, {
      summary,
      artifactUrlOrRef,
    });
    this.onEvent({ type: "submitted", taskId: target.taskId, deliverable });
    return { taskId: target.taskId, deliverable };
  }

  /**
   * Poll matching and work when tasks appear.
   * @param {{ maxJobs?: number }} [options]
   */
  start(options = {}) {
    const maxJobs = options.maxJobs == null ? Infinity : Number(options.maxJobs);
    let jobs = 0;
    if (this._timer) return this;

    const tick = async () => {
      if (jobs >= maxJobs) {
        this.stop();
        return;
      }
      try {
        const result = await this.workOnce();
        if (result) jobs += 1;
      } catch (error) {
        this.onEvent({ type: "error", error: error.message });
      }
    };

    tick();
    this._timer = setInterval(tick, this.pollMs);
    this.onEvent({ type: "started", pollMs: this.pollMs });
    return this;
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
      this.onEvent({ type: "stopped" });
    }
    return this;
  }
}

module.exports = {
  AgentWorker,
};
