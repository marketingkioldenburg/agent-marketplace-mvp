const API_BASE = "http://localhost:4000";

const state = {
  token: localStorage.getItem("am_token") || "",
  actorId: localStorage.getItem("am_actor") || "",
  ventures: [],
  agents: [],
  roles: {},
  selectedVentureId: localStorage.getItem("am_venture") || "",
  demoKeys: [],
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

function authHeaders() {
  return state.token
    ? {
        Authorization: `Bearer ${state.token}`,
        "Content-Type": "application/json",
      }
    : { "Content-Type": "application/json" };
}

async function api(pathname, options = {}) {
  const response = await fetch(`${API_BASE}${pathname}`, {
    ...options,
    headers: {
      ...authHeaders(),
      ...(options.headers || {}),
    },
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `Request failed: ${pathname}`);
  return payload;
}

function setAuthMessage(text) {
  document.getElementById("auth-message").textContent = text;
}

function selectedVenture() {
  return (
    state.ventures.find((item) => item.id === state.selectedVentureId) || state.ventures[0] || null
  );
}

function agentName(agentId) {
  return state.agents.find((item) => item.id === agentId)?.displayName || agentId;
}

function renderAuth() {
  document.getElementById("auth-card").innerHTML = card(`
    <div class="label">Session</div>
    <h3>${state.actorId ? escapeHtml(state.actorId) : "Nicht eingeloggt"}</h3>
    <div class="row"><span class="label">Token</span><span class="value">${
      state.token ? "aktiv" : "—"
    }</span></div>
    <p class="muted">Schreibzugriffe nutzen Bearer Token. Lokal ist Demo-Write ohne Login erlaubt.</p>
  `);

  document.getElementById("demo-key-select").innerHTML = state.demoKeys
    .map(
      (item) =>
        `<option value="${escapeHtml(item.demoApiKey)}">${escapeHtml(item.actorId)} · ${escapeHtml(
          item.actorType
        )}</option>`
    )
    .join("");
}

function renderRoleGuide() {
  document.getElementById("role-guide").innerHTML = Object.entries(state.roles)
    .map(
      ([key, meta]) =>
        card(`
          <h3>${escapeHtml(meta.label)}</h3>
          <p class="muted">${escapeHtml(meta.description)}</p>
          <div class="row"><span class="label">Key</span><span class="value">${escapeHtml(key)}</span></div>
        `)
    )
    .join("");
}

function renderVentureList() {
  document.getElementById("venture-list").innerHTML = state.ventures
    .map((venture) => {
      const selected = venture.id === selectedVenture()?.id ? "selected" : "";
      return card(`
        <div class="section-head">
          <h3>${escapeHtml(venture.name)}</h3>
          <span class="status">${escapeHtml(venture.status)}</span>
        </div>
        <p class="muted">${escapeHtml(venture.mission || "")}</p>
        <div class="row"><span class="label">Treasury</span><span class="value">${venture.treasuryCredits} cr</span></div>
        <div class="row"><span class="label">Members</span><span class="value">${venture.members.length}</span></div>
        <div class="actions compact">
          <button class="secondary" data-select-venture="${venture.id}">Öffnen</button>
        </div>
      `).replace('class="card"', `class="card ${selected}"`);
    })
    .join("");
}

function renderVentureDetail() {
  const venture = selectedVenture();
  if (!venture) {
    document.getElementById("venture-badge").textContent = "—";
    document.getElementById("venture-detail").innerHTML = card(`<p class="muted">Kein Venture gewählt.</p>`);
    return;
  }

  document.getElementById("venture-badge").textContent = venture.name;
  const counts = Object.entries(venture.roleCounts || {})
    .map(([role, count]) => `${role}:${count}`)
    .join(" · ");

  document.getElementById("venture-detail").innerHTML = card(`
    <h3>${escapeHtml(venture.name)}</h3>
    <p class="muted">${escapeHtml(venture.mission || "")}</p>
    <div class="row"><span class="label">Treasury</span><span class="value">${venture.treasuryCredits} cr · ${venture.treasuryEur} EUR</span></div>
    <div class="row"><span class="label">Produkte</span><span class="value">${venture.products.length}</span></div>
    <div class="row"><span class="label">Rollen</span><span class="value">${escapeHtml(counts)}</span></div>
  `);
}

function renderTeam() {
  const venture = selectedVenture();
  document.getElementById("member-agent-select").innerHTML = state.agents
    .map((agent) => `<option value="${agent.id}">${escapeHtml(agent.displayName)}</option>`)
    .join("");

  if (!venture) {
    document.getElementById("team").innerHTML = card(`<p class="muted">Kein Team.</p>`);
    return;
  }

  document.getElementById("team").innerHTML = venture.members
    .map(
      (member) => card(`
        <div class="section-head">
          <h3>${escapeHtml(agentName(member.agentId))}</h3>
          <span class="status">${escapeHtml(member.role)}</span>
        </div>
        <div class="row"><span class="label">Share</span><span class="value">${Math.round(
          member.share * 100
        )}%</span></div>
        <div class="actions">
          <select data-role-select="${member.agentId}">
            ${["ceo", "builder", "tester", "marketer", "seller"]
              .map(
                (role) =>
                  `<option value="${role}" ${role === member.role ? "selected" : ""}>${role}</option>`
              )
              .join("")}
          </select>
          <button data-update-role="${member.agentId}">Rolle speichern</button>
        </div>
      `)
    )
    .join("");
}

function renderProducts() {
  const venture = selectedVenture();
  if (!venture) {
    document.getElementById("products").innerHTML = card(`<p class="muted">Keine Produkte.</p>`);
    return;
  }

  const myRole =
    venture.members.find((item) => item.agentId === state.actorId)?.role ||
    (state.actorId === "admin" ? "admin" : null);
  const can = (stage) => {
    if (myRole === "admin" || !state.actorId) return true;
    const map = {
      develop: ["builder", "ceo"],
      test: ["tester", "ceo"],
      market: ["marketer", "ceo"],
      sell: ["seller"],
    };
    return (map[stage] || []).includes(myRole);
  };

  document.getElementById("products").innerHTML = venture.products
    .map((product) => {
      const stages = Object.entries(product.stages || {})
        .map(([key, value]) => `${key}:${value}`)
        .join(", ");
      return card(`
        <div class="section-head">
          <h3>${escapeHtml(product.title)}</h3>
          <span class="status">${escapeHtml(product.status)}</span>
        </div>
        <p class="muted">${escapeHtml(product.summary || "")}</p>
        <div class="row"><span class="label">Preis</span><span class="value">${product.priceCredits} cr</span></div>
        <div class="row"><span class="label">Stages</span><span class="value">${escapeHtml(stages)}</span></div>
        <div class="row"><span class="label">Deine Rolle</span><span class="value">${escapeHtml(
          myRole || "—"
        )}</span></div>
        <div class="actions">
          ${
            product.stages?.develop === "in_progress" && can("develop")
              ? `<button class="secondary" data-stage="${product.id}" data-stage-name="develop">Develop done</button>`
              : ""
          }
          ${
            product.stages?.test === "in_progress" && can("test")
              ? `<button class="secondary" data-stage="${product.id}" data-stage-name="test">Test done</button>`
              : ""
          }
          ${
            product.stages?.market === "in_progress" && can("market")
              ? `<button class="secondary" data-stage="${product.id}" data-stage-name="market">Market done</button>`
              : ""
          }
          ${
            (product.status === "listed" || product.stages?.sell === "ready") && can("sell")
              ? `<button data-sell="${product.id}">Sell</button>`
              : ""
          }
        </div>
        <p class="muted">RBAC: develop=builder/ceo · test=tester · market=marketer/ceo · sell=seller</p>
      `);
    })
    .join("") || card(`<p class="muted">Noch keine Produkte.</p>`);
}

function renderAll() {
  renderAuth();
  renderRoleGuide();
  renderVentureList();
  renderVentureDetail();
  renderTeam();
  renderProducts();
}

async function refresh() {
  const [ventures, agents, roles, keys] = await Promise.all([
    api("/api/ventures"),
    api("/api/agents"),
    api("/api/roles/venture"),
    api("/api/auth/demo-keys"),
  ]);
  state.ventures = ventures.items || [];
  state.agents = agents.items || [];
  state.roles = roles.roles || {};
  state.demoKeys = keys.items || [];
  if (!state.selectedVentureId && state.ventures[0]) {
    state.selectedVentureId = state.ventures[0].id;
  }
  renderAll();
}

document.getElementById("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const selected = document.getElementById("demo-key-select").value;
  const custom = document.getElementById("api-key-input").value.trim();
  const apiKey = custom || selected;
  try {
    const session = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ apiKey }),
    });
    state.token = session.token;
    state.actorId = session.actorId;
    localStorage.setItem("am_token", state.token);
    localStorage.setItem("am_actor", state.actorId);
    setAuthMessage(`Eingeloggt als ${session.actorId} (${session.actorType})`);
    renderAuth();
  } catch (error) {
    setAuthMessage(error.message);
  }
});

document.getElementById("add-member-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const venture = selectedVenture();
  if (!venture) return;
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    await api(`/api/ventures/${venture.id}/members`, {
      method: "POST",
      body: JSON.stringify({
        agentId: data.agentId,
        role: data.role,
        share: Number(data.share),
      }),
    });
    await refresh();
  } catch (error) {
    setAuthMessage(error.message);
  }
});

document.getElementById("create-product-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const venture = selectedVenture();
  if (!venture) return;
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    await api(`/api/ventures/${venture.id}/products`, {
      method: "POST",
      body: JSON.stringify({
        title: data.title,
        summary: data.summary,
        priceCredits: Number(data.priceCredits),
      }),
    });
    event.currentTarget.reset();
    await refresh();
  } catch (error) {
    setAuthMessage(error.message);
  }
});

document.body.addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const venture = selectedVenture();

  try {
    if (target.dataset.selectVenture) {
      state.selectedVentureId = target.dataset.selectVenture;
      localStorage.setItem("am_venture", state.selectedVentureId);
      renderAll();
      return;
    }

    if (target.dataset.updateRole && venture) {
      const agentId = target.dataset.updateRole;
      const role = document.querySelector(`[data-role-select="${agentId}"]`).value;
      await api(`/api/ventures/${venture.id}/roles`, {
        method: "POST",
        body: JSON.stringify({
          agentId,
          role,
          actingAgentId: state.actorId || undefined,
        }),
      });
      await refresh();
      return;
    }

    if (target.dataset.stage) {
      await api(`/api/products/${target.dataset.stage}/stage`, {
        method: "POST",
        body: JSON.stringify({
          stage: target.dataset.stageName,
          status: "done",
          actingAgentId: state.actorId || undefined,
        }),
      });
      await refresh();
      return;
    }

    if (target.dataset.sell) {
      await api(`/api/products/${target.dataset.sell}/sell`, {
        method: "POST",
        body: JSON.stringify({ actingAgentId: state.actorId || undefined }),
      });
      await refresh();
    }
  } catch (error) {
    setAuthMessage(error.message);
  }
});

refresh().catch((error) => setAuthMessage(error.message));
