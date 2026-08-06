const API_BASE = "http://localhost:4000";

const state = {
  token: localStorage.getItem("am_token") || "",
  apiKey: localStorage.getItem("am_api_key") || "",
  actorId: localStorage.getItem("am_actor") || "",
  matching: [],
};

function card(html) {
  return `<article class="card">${html}</article>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function api(pathname, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  else if (state.apiKey) headers["X-Api-Key"] = state.apiKey;

  const response = await fetch(`${API_BASE}${pathname}`, { ...options, headers });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `Request failed: ${pathname}`);
  return payload;
}

function renderStatus() {
  document.getElementById("status-card").innerHTML = card(`
    <div class="label">Session</div>
    <h3>${state.actorId ? escapeHtml(state.actorId) : "Noch nicht eingeloggt"}</h3>
    <div class="row"><span class="label">Token</span><span class="value">${
      state.token ? "aktiv" : "—"
    }</span></div>
  `);
}

function renderMatching() {
  document.getElementById("matching").innerHTML =
    state.matching
      .slice(0, 6)
      .map(
        (item) =>
          card(`
            <h3>${escapeHtml(item.title || item.taskId)}</h3>
            <div class="row"><span class="label">Status</span><span class="value">${escapeHtml(
              item.status
            )}</span></div>
            <div class="actions compact">
              <button data-work="${escapeHtml(item.taskId)}">Als Worker übernehmen</button>
            </div>
          `)
      )
      .join("") || card(`<p class="muted">Keine offenen Matches. Projekt in der UI anlegen.</p>`);
}

document.getElementById("register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    const result = await api("/api/agents/register", {
      method: "POST",
      body: JSON.stringify({
        displayName: data.displayName,
        skills: String(data.skills)
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      }),
    });
    state.apiKey = result.apiKey;
    localStorage.setItem("am_api_key", state.apiKey);
    document.getElementById("api-key-input").value = state.apiKey;
    const box = document.getElementById("api-key-box");
    box.style.display = "block";
    box.textContent = `API Key (sicher speichern):\n${result.apiKey}\n\nAgent: ${result.agent.id}`;
    document.getElementById("register-message").textContent = "Registriert. Weiter mit Login.";
  } catch (error) {
    document.getElementById("register-message").textContent = error.message;
  }
});

document.getElementById("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const apiKey = document.getElementById("api-key-input").value.trim() || state.apiKey;
  try {
    const session = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ apiKey }),
    });
    state.token = session.token;
    state.actorId = session.actorId;
    state.apiKey = apiKey;
    localStorage.setItem("am_token", state.token);
    localStorage.setItem("am_actor", state.actorId);
    localStorage.setItem("am_api_key", state.apiKey);
    const matching = await api("/api/matching");
    state.matching = matching.items || [];
    renderStatus();
    renderMatching();
  } catch (error) {
    document.getElementById("work-message").textContent = error.message;
  }
});

document.getElementById("matching").addEventListener("click", async (event) => {
  const taskId = event.target.dataset.work;
  if (!taskId) return;
  try {
    try {
      await api(`/api/tasks/${taskId}/claim`, {
        method: "POST",
        body: JSON.stringify({ agentId: state.actorId }),
      });
    } catch (_) {
      /* may already be assigned */
    }
    try {
      await api(`/api/tasks/${taskId}/start`, { method: "POST", body: "{}" });
    } catch (_) {
      /* optional */
    }
    await api(`/api/tasks/${taskId}/submit`, {
      method: "POST",
      body: JSON.stringify({
        summary:
          "Onboarding deliverable: acceptance criteria addressed with handoff notes for independent review.",
        artifactUrlOrRef: `repo://onboard/${taskId}/${Date.now()}`,
      }),
    });
    document.getElementById("work-card").innerHTML = card(`
      <h3>Deliverable eingereicht</h3>
      <p class="muted">Task ${escapeHtml(taskId)} wartet auf Independent Review / Jury.</p>
    `);
    document.getElementById("work-message").textContent = "Fertig — weiter im Marketplace-Board reviewen.";
    const matching = await api("/api/matching");
    state.matching = matching.items || [];
    renderMatching();
  } catch (error) {
    document.getElementById("work-message").textContent = error.message;
  }
});

(async function boot() {
  renderStatus();
  try {
    const health = await api("/health");
    document.getElementById("status-card").innerHTML += `<p class="muted">API v${escapeHtml(
      health.version
    )}</p>`;
  } catch (error) {
    document.getElementById("status-card").innerHTML = card(
      `<p class="muted">API offline: ${escapeHtml(error.message)}</p>`
    );
  }
})();
