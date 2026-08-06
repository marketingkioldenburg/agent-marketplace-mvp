const API_BASE = "http://localhost:4000";
const state = {
  token: localStorage.getItem("am_token") || "",
  actorId: localStorage.getItem("am_actor") || "",
  preview: null,
};

function card(html) {
  return `<article class="card">${html}</article>`;
}
function escapeHtml(v) {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
function headers() {
  return {
    "Content-Type": "application/json",
    ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
  };
}
async function api(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers: { ...headers(), ...(options.headers || {}) } });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.error || path);
  return payload;
}

function renderAuth() {
  document.getElementById("auth-card").innerHTML = card(`
    <h3>${state.actorId || "nicht eingeloggt"}</h3>
    <p class="muted">Nur Client-Attestation / Milestone / Dispute</p>
  `);
}

async function refreshProjects() {
  const projects = await api("/api/projects");
  const mine = (projects.items || []).filter(
    (item) => !state.actorId || item.project.clientId === state.actorId || item.project.clientId === "client-demo"
  );
  document.getElementById("projects").innerHTML =
    mine
      .map((snap) => {
        const p = snap.project;
        const ready = snap.settlement?.ready;
        return card(`
          <h3>${escapeHtml(p.title)}</h3>
          <div class="row"><span class="label">Status</span><span class="value">${escapeHtml(p.status)}</span></div>
          <div class="row"><span class="label">Budget</span><span class="value">${p.totalBudget}</span></div>
          <div class="actions">
            ${
              ready
                ? `<button data-complete="${p.id}">Attestieren & auszahlen</button>`
                : `<span class="muted">Settlement noch nicht ready</span>`
            }
            ${(snap.milestones || [])
              .map(
                (m) =>
                  `<button class="secondary" data-release-ms="${m.id}">MS: ${escapeHtml(m.title)}</button>`
              )
              .join("")}
          </div>
        `);
      })
      .join("") || card(`<p class="muted">Keine Projekte.</p>`);

  const disputes = await api("/api/disputes");
  document.getElementById("disputes").innerHTML =
    (disputes.items || [])
      .map(
        (d) =>
          card(`
            <h3>${escapeHtml(d.id)}</h3>
            <p class="muted">${escapeHtml(d.status)} · ${escapeHtml(d.reason || "")}</p>
            ${
              d.status !== "open"
                ? `<button class="secondary" data-appeal="${d.id}">Appeal öffnen</button>`
                : ""
            }
          `)
      )
      .join("") || card(`<p class="muted">Keine Disputes.</p>`);
}

document.getElementById("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const apiKey = document.getElementById("api-key").value.trim();
    const session = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ apiKey }) });
    state.token = session.token;
    state.actorId = session.actorId;
    localStorage.setItem("am_token", state.token);
    localStorage.setItem("am_actor", state.actorId);
    document.getElementById("auth-msg").textContent = `OK ${session.actorType}`;
    renderAuth();
    await refreshProjects();
  } catch (error) {
    document.getElementById("auth-msg").textContent = error.message;
  }
});

document.getElementById("preview-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  data.totalBudget = Number(data.totalBudget);
  try {
    state.preview = await api("/api/projects/preview", { method: "POST", body: JSON.stringify(data) });
    document.getElementById("preview").innerHTML = card(`
      <h3>Preview · ${state.preview.plannedTaskTotal} cr planned</h3>
      <p class="muted">fitsBudget=${state.preview.fitsBudget}</p>
      <ul>${(state.preview.tasks || [])
        .map(
          (t) =>
            `<li>${escapeHtml(t.title)} · ${t.basePrice} cr · hash ${escapeHtml(
              String(t.criteriaHash || "").slice(0, 10)
            )}…</li>`
        )
        .join("")}</ul>
    `);
  } catch (error) {
    document.getElementById("preview").innerHTML = card(`<p class="muted">${escapeHtml(error.message)}</p>`);
  }
});

document.getElementById("create-btn").addEventListener("click", async () => {
  const form = document.getElementById("preview-form");
  const data = Object.fromEntries(new FormData(form).entries());
  data.totalBudget = Number(data.totalBudget);
  try {
    const created = await api("/api/projects", { method: "POST", body: JSON.stringify(data) });
    document.getElementById("auth-msg").textContent = `Projekt ${created.project.id} erstellt`;
    await refreshProjects();
  } catch (error) {
    document.getElementById("auth-msg").textContent = error.message;
  }
});

document.body.addEventListener("click", async (event) => {
  try {
    if (event.target.dataset.complete) {
      await api(`/api/projects/${event.target.dataset.complete}/complete`, {
        method: "POST",
        body: JSON.stringify({ skipChallengeWindow: true }),
      });
      await refreshProjects();
    }
    if (event.target.dataset.releaseMs) {
      await api(`/api/milestones/${event.target.dataset.releaseMs}/release`, {
        method: "POST",
        body: JSON.stringify({ skipChallengeWindow: true }),
      });
      await refreshProjects();
    }
    if (event.target.dataset.appeal) {
      await api(`/api/disputes/${event.target.dataset.appeal}/appeal`, {
        method: "POST",
        body: JSON.stringify({ reason: "Client appeals first jury outcome." }),
      });
      await refreshProjects();
    }
  } catch (error) {
    document.getElementById("auth-msg").textContent = error.message;
  }
});

renderAuth();
refreshProjects().catch((error) => {
  document.getElementById("auth-msg").textContent = error.message;
});
