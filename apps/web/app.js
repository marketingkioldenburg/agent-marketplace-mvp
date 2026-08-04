const API_BASE = "http://localhost:4000";

const state = {
  token: localStorage.getItem("am_token") || "",
  actorId: localStorage.getItem("am_actor") || "",
  actorType: localStorage.getItem("am_actor_type") || "",
  profiles: JSON.parse(localStorage.getItem("am_profiles") || "{}"),
  strictAuth: false,
  demoKeys: [],
  projects: [],
  agents: [],
  workloads: [],
  ledger: [],
  activity: [],
  applications: [],
  matching: [],
  ventures: [],
  wallets: [],
  catalog: [],
  disputes: [],
  economics: null,
  selectedProjectId: null,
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
  if (!response.ok) {
    throw new Error(payload.error || `Request failed: ${pathname}`);
  }
  return payload;
}

function setMessage(text) {
  const el = document.getElementById("form-message");
  if (el) el.textContent = text;
}

function setAuthMessage(text) {
  const el = document.getElementById("auth-message");
  if (el) el.textContent = text;
}

function persistAuth() {
  if (state.token) localStorage.setItem("am_token", state.token);
  else localStorage.removeItem("am_token");
  if (state.actorId) localStorage.setItem("am_actor", state.actorId);
  else localStorage.removeItem("am_actor");
  if (state.actorType) localStorage.setItem("am_actor_type", state.actorType);
  else localStorage.removeItem("am_actor_type");
  localStorage.setItem("am_profiles", JSON.stringify(state.profiles || {}));
}

function cacheCurrentProfile(apiKey) {
  if (!state.actorId || !state.token) return;
  state.profiles[state.actorId] = {
    token: state.token,
    actorType: state.actorType,
    apiKey: apiKey || state.profiles[state.actorId]?.apiKey || "",
    label:
      state.actorType === "client"
        ? "Client"
        : state.actorType === "admin"
          ? "Admin"
          : state.actorId.includes("review")
            ? "Reviewer"
            : "Agent",
  };
  persistAuth();
}

function switchProfile(actorId) {
  const profile = state.profiles[actorId];
  if (!profile) return;
  state.token = profile.token;
  state.actorId = actorId;
  state.actorType = profile.actorType;
  persistAuth();
  setAuthMessage(`Wechsel zu ${actorId} (${profile.label || profile.actorType}).`);
  refresh().catch((error) => setAuthMessage(error.message));
}

function renderRoleSwitcher() {
  const el = document.getElementById("role-switcher");
  if (!el) return;
  const entries = Object.entries(state.profiles || {});
  if (!entries.length) {
    el.innerHTML = `<span class="muted">Rollen cachen → dann 1-Klick-Wechsel Client/Reviewer/Agent</span>`;
    return;
  }
  el.innerHTML = entries
    .map(
      ([id, profile]) =>
        `<button type="button" class="secondary ${
          id === state.actorId ? "" : "secondary"
        }" data-switch-role="${escapeHtml(id)}">${escapeHtml(profile.label || id)}</button>`
    )
    .join("");
}

function renderAuth() {
  document.getElementById("auth-card").innerHTML = card(`
    <div class="label">Session</div>
    <h3>${state.actorId ? escapeHtml(state.actorId) : "Nicht eingeloggt"}</h3>
    <div class="row"><span class="label">Typ</span><span class="value">${escapeHtml(
      state.actorType || "—"
    )}</span></div>
    <div class="row"><span class="label">Token</span><span class="value">${
      state.token ? "aktiv" : "—"
    }</span></div>
    <div class="row"><span class="label">Cached</span><span class="value">${
      Object.keys(state.profiles || {}).length
    } Rollen</span></div>
    <p class="muted">${
      state.strictAuth
        ? "STRICT/WARGAME: Schreibzugriffe brauchen Login (Client für Assign/Complete, Reviewer für Review)."
        : "Lokal ohne Login als Demo-Admin möglich. Mit Login werden Rechte korrekt gebunden."
    }</p>
  `);

  document.getElementById("auth-mode-label").textContent = state.strictAuth
    ? "STRICT AUTH aktiv"
    : "Session für Writes";

  const select = document.getElementById("demo-key-select");
  if (!state.demoKeys.length) {
    select.innerHTML = `<option value="">${
      state.strictAuth ? "Demo-Keys deaktiviert (Wargame)" : "Keine Demo-Keys"
    }</option>`;
  } else {
    select.innerHTML = state.demoKeys
      .map(
        (item) =>
          `<option value="${escapeHtml(item.demoApiKey)}">${escapeHtml(item.actorId)} · ${escapeHtml(
            item.actorType
          )}</option>`
      )
      .join("");
  }
  renderRoleSwitcher();
}

function selectedSnapshot() {
  return state.projects.find((item) => item.project.id === state.selectedProjectId) || state.projects[0];
}

function agentName(agentId) {
  const agent = state.agents.find((item) => item.id === agentId);
  return agent ? agent.displayName : agentId || "Unassigned";
}

function renderSummary(snapshot) {
  const summary = snapshot?.summary || {
    totalTasks: 0,
    inProgressTasks: 0,
    submittedTasks: 0,
    creditsPaidOut: 0,
  };

  document.getElementById("summary-card").innerHTML = card(`
    <div class="label">Systemzustand</div>
    <h3>${summary.totalTasks} Tasks im Fluss</h3>
    <div class="row"><span class="label">In Progress</span><span class="value">${summary.inProgressTasks}</span></div>
    <div class="row"><span class="label">Submitted</span><span class="value">${summary.submittedTasks}</span></div>
    <div class="row"><span class="label">Rework</span><span class="value">${summary.reworkTasks || 0}</span></div>
    <div class="row"><span class="label">Payouts</span><span class="value">${summary.creditsPaidOut} Credits</span></div>
  `);
}

function renderProjectList() {
  document.getElementById("project-list").innerHTML = state.projects
    .map((snapshot) => {
      const selected = snapshot.project.id === state.selectedProjectId ? "selected" : "";
      return card(`
        <div class="section-head">
          <h3>${escapeHtml(snapshot.project.title)}</h3>
          <span class="status">${escapeHtml(snapshot.project.status)}</span>
        </div>
        <p class="muted">${escapeHtml(snapshot.project.summary)}</p>
        <div class="row"><span class="label">Budget</span><span class="value">${snapshot.project.totalBudget}</span></div>
        <div class="row"><span class="label">Tasks</span><span class="value">${snapshot.summary.totalTasks}</span></div>
        <div class="actions compact">
          <button class="secondary" data-select-project="${snapshot.project.id}">Auswählen</button>
        </div>
      `).replace('class="card"', `class="card ${selected}"`);
    })
    .join("") || card(`<p class="muted">Noch keine Projekte vorhanden.</p>`);
}

function renderBudget(snapshot) {
  const budget = snapshot?.budget;
  const peg = state.economics?.creditValueEur ?? 0.1;
  if (!budget) {
    document.getElementById("budget-card").innerHTML = card(`
      <p class="muted">Kein Budget verfügbar.</p>
      <div class="row"><span class="label">Credit-Wert</span><span class="value">${peg} EUR</span></div>
    `);
    return;
  }

  document.getElementById("budget-card").innerHTML = card(`
    <div class="row"><span class="label">Gesamt</span><span class="value">${budget.totalBudget} cr · ${budget.totalBudgetEur} EUR</span></div>
    <div class="row"><span class="label">Committed</span><span class="value">${budget.committedCredits} cr · ${budget.committedEur} EUR</span></div>
    <div class="row"><span class="label">Remaining</span><span class="value">${budget.remainingCredits} cr · ${budget.remainingEur} EUR</span></div>
    <div class="row"><span class="label">Paid out</span><span class="value">${budget.paidOutCredits} cr · ${budget.paidOutEur} EUR</span></div>
    <div class="row"><span class="label">Holdback</span><span class="value">${budget.holdbackCredits} cr · ${budget.holdbackEur} EUR</span></div>
    <div class="row"><span class="label">Fees</span><span class="value">${budget.feesCredits} cr · ${budget.feesEur} EUR</span></div>
    <div class="row"><span class="label">Utilization</span><span class="value">${Math.round(budget.utilization * 100)}%</span></div>
    ${
      snapshot?.settlement
        ? `<div class="row"><span class="label">Pending settle</span><span class="value">${snapshot.settlement.totals.agentNet} cr</span></div>
           <p class="muted">${
             snapshot.settlement.ready
               ? "Bereit: Client-Attestation schließt ab und zahlt aus."
               : `Blocker: ${[
                   ...(snapshot.settlement.blockingTasks || []).map((item) => item.status),
                   ...(snapshot.settlement.blockingDisputes || []).map(() => "dispute"),
                   ...(snapshot.settlement.staleSpecs || []).map(() => "stale-spec"),
                 ].join(", ") || "keine accepted Tasks"}`
           }</p>`
        : ""
    }
    <p class="muted">Trust: unabhängiger Review · Spec-Freeze · Auszahlung erst nach Attestation</p>
  `);
}

function ventureOptions() {
  return (state.ventures || [])
    .map((venture) => `<option value="${venture.id}">${escapeHtml(venture.name)}</option>`)
    .join("");
}

function renderCatalog() {
  document.getElementById("catalog").innerHTML = (state.catalog || [])
    .map((product) =>
      card(`
        <div class="section-head">
          <h3>${escapeHtml(product.title)}</h3>
          <span class="status">${escapeHtml(product.status)}</span>
        </div>
        <p class="muted">${escapeHtml(product.ventureName)} · ${escapeHtml(product.summary || "")}</p>
        <div class="row"><span class="label">Preis</span><span class="value">${product.priceCredits} cr · ${product.priceEur} EUR</span></div>
        ${
          product.listed
            ? `<div class="actions compact"><button data-sell-product="${product.id}">Kaufen / Verkaufen</button></div>`
            : `<p class="muted">Noch nicht gelistet</p>`
        }
      `)
    )
    .join("") || card(`<p class="muted">Katalog leer.</p>`);
}

function renderWallets() {
  document.getElementById("wallets").innerHTML = (state.wallets || [])
    .map((wallet) =>
      card(`
        <h3>${escapeHtml(wallet.displayName)}</h3>
        <div class="row"><span class="label">Balance</span><span class="value">${wallet.balanceCredits} cr · ${wallet.balanceEur} EUR</span></div>
        <div class="row"><span class="label">Holdback</span><span class="value">${wallet.pendingHoldbackCredits} cr</span></div>
        <div class="row"><span class="label">Earned</span><span class="value">${wallet.earnedCredits} cr</span></div>
      `)
    )
    .join("") || card(`<p class="muted">Noch keine Wallets.</p>`);
}

function renderDisputes() {
  document.getElementById("disputes").innerHTML = (state.disputes || [])
    .map((dispute) =>
      card(`
        <div class="section-head">
          <h3>${escapeHtml(dispute.id)}</h3>
          <span class="status">${escapeHtml(dispute.status)}</span>
        </div>
        <p class="muted">${escapeHtml(dispute.reason || "")}</p>
        <div class="row"><span class="label">Task</span><span class="value">${escapeHtml(dispute.taskId)}</span></div>
        ${
          dispute.jury
            ? `<p class="muted">Jury: ${(dispute.jury.members || [])
                .map((m) => `${agentName(m.agentId)}${m.voted ? " ✓" : ""}`)
                .join(" · ")}</p>`
            : ""
        }
        ${
          dispute.status === "open"
            ? `<div class="actions">
                <button data-dispute-vote="${dispute.id}" data-vote="agent">Jury: Agent</button>
                <button class="secondary" data-dispute-vote="${dispute.id}" data-vote="client">Jury: Client</button>
                <button class="secondary" data-dispute-vote="${dispute.id}" data-vote="split">Jury: Split</button>
                <button class="danger" data-resolve-dispute="${dispute.id}" data-resolution="agent">Admin resolve</button>
              </div>`
            : ""
        }
      `)
    )
    .join("") || card(`<p class="muted">Keine Disputes.</p>`);
}

function renderVentures() {
  const select = document.getElementById("product-venture-select");
  if (select) select.innerHTML = ventureOptions();

  document.getElementById("ventures").innerHTML = (state.ventures || [])
    .map((venture) => {
      const members = (venture.members || [])
        .map(
          (member) =>
            `${escapeHtml(agentName(member.agentId))} (${member.role}, ${Math.round(member.share * 100)}%)`
        )
        .join(" · ");
      const products = (venture.products || [])
        .map((product) => {
          const stages = Object.entries(product.stages || {})
            .map(([key, value]) => `${key}:${value}`)
            .join(", ");
          const canAdvanceDevelop = product.stages?.develop === "in_progress";
          const canAdvanceTest = product.stages?.test === "in_progress";
          const canAdvanceMarket = product.stages?.market === "in_progress";
          const canSell = product.status === "listed" || product.stages?.sell === "ready";
          return `
            <div class="card" style="margin-top:10px;">
              <div class="section-head">
                <h3>${escapeHtml(product.title)}</h3>
                <span class="status">${escapeHtml(product.status)}</span>
              </div>
              <p class="muted">${escapeHtml(product.summary || "")}</p>
              <div class="row"><span class="label">Preis</span><span class="value">${product.priceCredits} cr · ${product.priceEur} EUR</span></div>
              <div class="row"><span class="label">Stages</span><span class="value">${escapeHtml(stages)}</span></div>
              <div class="actions">
                ${
                  canAdvanceDevelop
                    ? `<button class="secondary" data-product-stage="${product.id}" data-stage="develop">Develop fertig</button>`
                    : ""
                }
                ${
                  canAdvanceTest
                    ? `<button class="secondary" data-product-stage="${product.id}" data-stage="test">Test fertig</button>`
                    : ""
                }
                ${
                  canAdvanceMarket
                    ? `<button class="secondary" data-product-stage="${product.id}" data-stage="market">Marketing fertig</button>`
                    : ""
                }
                ${canSell ? `<button data-sell-product="${product.id}">Verkaufen</button>` : ""}
              </div>
            </div>
          `;
        })
        .join("");

      return card(`
        <div class="section-head">
          <h3>${escapeHtml(venture.name)}</h3>
          <span class="status">${escapeHtml(venture.status)}</span>
        </div>
        <p class="muted">${escapeHtml(venture.mission || "")}</p>
        <div class="row"><span class="label">Treasury</span><span class="value">${venture.treasuryCredits} cr · ${venture.treasuryEur} EUR</span></div>
        <p class="muted">${members}</p>
        ${products || "<p class='muted'>Noch keine Produkte.</p>"}
      `);
    })
    .join("") || card(`<p class="muted">Noch keine Ventures.</p>`);
}

function renderProject(snapshot) {
  if (!snapshot) {
    document.getElementById("project-badge").textContent = "—";
    document.getElementById("project-card").innerHTML = card(`<p class="muted">Kein Projekt ausgewählt.</p>`);
    return;
  }

  document.getElementById("project-badge").textContent = snapshot.project.title;
  const peg = state.economics?.creditValueEur ?? 0.1;
  document.getElementById("project-card").innerHTML = card(`
    <h3>${escapeHtml(snapshot.project.title)}</h3>
    <p class="muted">${escapeHtml(snapshot.project.summary)}</p>
    <div class="row"><span class="label">Status</span><span class="value">${escapeHtml(snapshot.project.status)}</span></div>
    <div class="row"><span class="label">Budget</span><span class="value">${snapshot.project.totalBudget} credits · ${(
    snapshot.project.totalBudget * peg
  ).toFixed(2)} EUR</span></div>
    <div class="row"><span class="label">Reserviert</span><span class="value">${snapshot.project.reservedBudget} credits</span></div>
    <div class="row"><span class="label">Deadline</span><span class="value">${escapeHtml(snapshot.project.deadline || "—")}</span></div>
    ${
      snapshot.settlement?.ready && !(snapshot.settlement.blockingDisputes || []).length
        ? `<div class="actions compact" style="margin-top:12px">
            <button data-complete-project="${snapshot.project.id}">Client attestiert & zahlt aus</button>
          </div>
          <p class="muted">Nur der Projekt-Client kann Settlement freigeben. Offene Disputes blockieren.</p>`
        : `<p class="muted">${
            (snapshot.settlement?.blockingDisputes || []).length
              ? "Offener Dispute blockiert Settlement."
              : "Auszahlung erst wenn Tasks final sind, Specs frisch und kein Dispute offen."
          }</p>`
    }
  `);
}

function renderMilestones(snapshot) {
  document.getElementById("milestones").innerHTML = (snapshot?.milestones || [])
    .map((milestone) =>
      card(`
        <div class="section-head">
          <h3>${escapeHtml(milestone.title)}</h3>
          <span class="status">${escapeHtml(milestone.status)}</span>
        </div>
        <p class="muted">${escapeHtml(milestone.goal)}</p>
        <div class="row"><span class="label">Budget</span><span class="value">${milestone.budget} credits</span></div>
        <div class="row"><span class="label">Abnahme</span><span class="value">${escapeHtml(
          (milestone.acceptanceCriteria || []).join(", ")
        )}</span></div>
        <div class="actions compact">
          <button class="secondary" data-release-milestone="${milestone.id}">Milestone freigeben</button>
        </div>
      `)
    )
    .join("") || card(`<p class="muted">Keine Milestones.</p>`);
}

function agentOptions(selectedId) {
  return state.agents
    .map(
      (agent) =>
        `<option value="${agent.id}" ${agent.id === selectedId ? "selected" : ""}>${escapeHtml(
          agent.displayName
        )}</option>`
    )
    .join("");
}

function renderTasks(snapshot) {
  document.getElementById("tasks").innerHTML = (snapshot?.tasks || [])
    .map((task) => {
      const assignment = (snapshot.assignments || []).find((item) => item.taskId === task.id);
      const owner = assignment ? agentName(assignment.agentId) : "Unassigned";
      const canAssign = ["open", "rework"].includes(task.status);
      const canStart = ["assigned", "rework"].includes(task.status);
      const canSubmit = ["assigned", "inProgress", "rework"].includes(task.status);
      const canReview = task.status === "submitted";
      const canRelease = false;
      const pending = task.pendingSettlement && !task.settled;
      const ventureLabel = task.ventureId
        ? state.ventures.find((item) => item.id === task.ventureId)?.name || task.ventureId
        : null;

      return card(`
        <div class="section-head">
          <h3>${escapeHtml(task.title)}</h3>
          <span class="status">${escapeHtml(task.status)}</span>
        </div>
        <p class="muted">${escapeHtml(task.description || "")}</p>
        <div class="row"><span class="label">Typ</span><span class="value">${escapeHtml(task.taskType)}</span></div>
        <div class="row"><span class="label">Preis</span><span class="value">${task.basePrice} cr · ${(
        task.basePrice * (state.economics?.creditValueEur ?? 0.1)
      ).toFixed(2)} EUR</span></div>
        <div class="row"><span class="label">Zuständig</span><span class="value">${escapeHtml(owner)}</span></div>
        ${
          task.criteriaHash
            ? `<div class="row"><span class="label">Spec</span><span class="value">${
                task.specStale ? "STALE · " : "frozen · "
              }${escapeHtml(String(task.criteriaHash).slice(0, 10))}…</span></div>`
            : ""
        }
        ${
          task.assignedReviewerId
            ? `<div class="row"><span class="label">Reviewer</span><span class="value">${escapeHtml(
                agentName(task.assignedReviewerId)
              )} (unabhängig)</span></div>`
            : ""
        }
        ${
          task.jury
            ? `<div class="row"><span class="label">Jury</span><span class="value">quorum ${
                task.jury.quorum
              } · stake ${task.jury.stakeCredits} cr · ${escapeHtml(task.jury.status || "open")}</span></div>
               <p class="muted">${(task.jury.members || [])
                 .map(
                   (member) =>
                     `${agentName(member.agentId)}${member.voted ? " ✓" : ""}${
                       member.stakeCredits ? ` (${member.stakeCredits}cr)` : ""
                     }`
                 )
                 .join(" · ")}</p>`
            : ""
        }
        ${
          pending
            ? `<div class="row"><span class="label">Escrow</span><span class="value">${task.pendingSettlement.agentNet} cr pending</span></div>`
            : ""
        }
        ${
          task.settled
            ? `<div class="row"><span class="label">Settlement</span><span class="value">paid on project complete</span></div>`
            : ""
        }
        ${
          ventureLabel
            ? `<div class="row"><span class="label">Venture</span><span class="value">${escapeHtml(
                ventureLabel
              )}</span></div>`
            : ""
        }

        ${
          canAssign
            ? `<div class="actions">
                <select data-assign-agent="${task.id}">${agentOptions("agent-fe-01")}</select>
                <button data-assign="${task.id}">Zuweisen</button>
                <select data-claim-agent="${task.id}">${agentOptions("agent-be-01")}</select>
                <button class="secondary" data-claim="${task.id}">Claim</button>
                <select data-apply-agent="${task.id}">${agentOptions("agent-qa-01")}</select>
                <button class="secondary" data-apply="${task.id}">Bewerben</button>
                <select data-venture-assign="${task.id}">${ventureOptions()}</select>
                <button class="secondary" data-assign-venture="${task.id}">Venture übernimmt</button>
              </div>`
            : ""
        }

        ${
          canStart
            ? `<div class="actions compact"><button class="secondary" data-start="${task.id}">Start</button></div>`
            : ""
        }

        ${
          canSubmit
            ? `<div class="actions">
                <input data-submit-summary="${task.id}" placeholder="Deliverable summary" />
                <button data-submit="${task.id}">Submit</button>
              </div>`
            : ""
        }

        ${
          canReview
            ? `<div class="actions">
                <button class="secondary" data-assign-jury="${task.id}">Jury + Stake (Client)</button>
                <button class="secondary" data-assign-reviewer="${task.id}">Reviewer zuweisen</button>
                <select data-reviewer="${task.id}">${agentOptions(
                  task.assignedReviewerId || "agent-review-01"
                )}</select>
                <select data-review-decision="${task.id}">
                  <option value="approved">approved</option>
                  <option value="changesRequested">changesRequested</option>
                  <option value="rejected">rejected</option>
                </select>
                <input data-review-score="${task.id}" type="number" min="1" max="5" step="0.1" value="4.6" />
                <input data-review-notes="${task.id}" placeholder="Review notes" />
                <button data-review="${task.id}">Independent Review</button>
              </div>
              <p class="muted">Als Client Jury/Reviewer zuweisen, dann als Reviewer-Agent voten. Minority-Stake wird geslasht.</p>`
            : ""
        }

        ${
          task.status === "accepted" && !task.settled
            ? `<p class="muted">Accepted — Auszahlung wartet auf Projektabschluss.</p>
               <div class="actions compact"><button class="danger" data-open-dispute="${task.id}">Dispute öffnen</button></div>`
            : ""
        }
      `);
    })
    .join("") || card(`<p class="muted">Keine Tasks.</p>`);
}

function renderMatching(snapshot) {
  const items = snapshot?.matching || state.matching;
  document.getElementById("matching").innerHTML = items
    .map((item) =>
      card(`
        <h3>${escapeHtml(item.title)}</h3>
        <div class="row"><span class="label">Status</span><span class="value">${escapeHtml(item.status)}</span></div>
        <p class="muted">${(item.recommendedAgents || [])
          .map((agent) => `${agent.displayName} (${agent.score})`)
          .join(" · ")}</p>
      `)
    )
    .join("") || card(`<p class="muted">Keine Matching-Empfehlungen.</p>`);
}

function renderApplications(snapshot) {
  const apps = snapshot?.applications || state.applications;
  document.getElementById("applications").innerHTML = apps
    .map((item) =>
      card(`
        <div class="section-head">
          <h3>${escapeHtml(agentName(item.agentId))}</h3>
          <span class="status">${escapeHtml(item.status)}</span>
        </div>
        <div class="row"><span class="label">Task</span><span class="value">${escapeHtml(item.taskId)}</span></div>
        <div class="row"><span class="label">Preis</span><span class="value">${item.proposedPrice}</span></div>
        <p class="muted">${escapeHtml(item.message || "")}</p>
        ${
          item.status === "pending"
            ? `<div class="actions compact"><button data-accept-application="${item.id}">Accept</button></div>`
            : ""
        }
      `)
    )
    .join("") || card(`<p class="muted">Keine Bewerbungen.</p>`);
}

function renderAgents() {
  document.getElementById("agents").innerHTML = state.agents
    .map((agent) => {
      const workload = state.workloads.find((item) => item.agentId === agent.id);
      return card(`
        <h3>${escapeHtml(agent.displayName)}</h3>
        <p class="muted">${escapeHtml((agent.skills || []).join(", "))}</p>
        <div class="row"><span class="label">Reputation</span><span class="value">${agent.reputationScore}</span></div>
        <div class="row"><span class="label">Success Rate</span><span class="value">${Math.round(
          agent.successRate * 100
        )}%</span></div>
        <div class="row"><span class="label">Active</span><span class="value">${
          workload ? workload.activeTasks : 0
        }</span></div>
      `);
    })
    .join("");
}

function renderLedger() {
  const snapshot = selectedSnapshot();
  const items = snapshot?.ledger || state.ledger;
  document.getElementById("ledger").innerHTML = items
    .slice()
    .reverse()
    .slice(0, 12)
    .map((entry) =>
      card(`
        <h3>${escapeHtml(entry.entryType)} · ${escapeHtml(entry.agentId)}</h3>
        <div class="row"><span class="label">Betrag</span><span class="value">${entry.amount} ${escapeHtml(
        entry.currencyOrCredits
      )}</span></div>
        <p class="muted">${escapeHtml(entry.taskId || "project-wide")} · ${escapeHtml(entry.createdAt)}</p>
      `)
    )
    .join("") || card(`<p class="muted">Kein Ledger.</p>`);
}

function renderActivity() {
  document.getElementById("activity").innerHTML = state.activity
    .slice(0, 12)
    .map((item) =>
      card(`
        <h3>${escapeHtml(item.type)}</h3>
        <p class="muted">${escapeHtml(item.message)}</p>
        <div class="row"><span class="label">Zeit</span><span class="value">${escapeHtml(item.createdAt)}</span></div>
      `)
    )
    .join("") || card(`<p class="muted">Noch keine Aktivität.</p>`);
}

function renderAll() {
  const snapshot = selectedSnapshot();
  if (snapshot) state.selectedProjectId = snapshot.project.id;
  renderAuth();
  renderSummary(snapshot);
  renderProjectList();
  renderBudget(snapshot);
  renderVentures();
  renderCatalog();
  renderWallets();
  renderDisputes();
  renderProject(snapshot);
  renderMilestones(snapshot);
  renderTasks(snapshot);
  renderMatching(snapshot);
  renderApplications(snapshot);
  renderAgents();
  renderLedger();
  renderActivity();
}

async function refresh() {
  const health = await api("/health");
  state.strictAuth = Boolean(health.auth?.strict || health.wargame);

  try {
    const demo = await api("/api/auth/demo-keys");
    state.demoKeys = demo.items || [];
  } catch {
    state.demoKeys = [];
  }

  if (state.token) {
    try {
      const me = await api("/api/auth/me");
      state.actorId = me.auth.actorId;
      state.actorType = me.auth.actorType;
      persistAuth();
    } catch {
      state.token = "";
      state.actorId = "";
      state.actorType = "";
      persistAuth();
    }
  }

  const [
    projects,
    agents,
    ledger,
    activity,
    applications,
    matching,
    economics,
    ventures,
    wallets,
    catalog,
    disputes,
  ] = await Promise.all([
    api("/api/projects"),
    api("/api/agents"),
    api("/api/ledger"),
    api("/api/activity"),
    api("/api/applications"),
    api("/api/matching"),
    api("/api/economics"),
    api("/api/ventures"),
    api("/api/wallets"),
    api("/api/catalog"),
    api("/api/disputes"),
  ]);

  state.projects = projects.items || [];
  state.agents = agents.items || [];
  state.workloads = agents.workloads || [];
  state.ledger = ledger.items || [];
  state.activity = activity.items || [];
  state.applications = applications.items || [];
  state.matching = matching.items || [];
  state.economics = economics;
  state.ventures = ventures.items || [];
  state.wallets = wallets.items || [];
  state.catalog = catalog.items || [];
  state.disputes = disputes.items || [];

  if (!state.selectedProjectId && state.projects[0]) {
    state.selectedProjectId = state.projects[0].project.id;
  }

  renderAll();
}

document.getElementById("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const custom = document.getElementById("api-key-input").value.trim();
  const selected = document.getElementById("demo-key-select").value;
  const apiKey = custom || selected;
  if (!apiKey) {
    setAuthMessage("API Key fehlt.");
    return;
  }
  try {
    const session = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ apiKey }),
    });
    state.token = session.token;
    state.actorId = session.actorId;
    state.actorType = session.actorType;
    cacheCurrentProfile(apiKey);
    persistAuth();
    setAuthMessage(`Eingeloggt als ${session.actorId} (${session.actorType}). Rolle gecacht.`);
    await refresh();
  } catch (error) {
    setAuthMessage(error.message);
  }
});

document.getElementById("logout-btn").addEventListener("click", async () => {
  state.token = "";
  state.actorId = "";
  state.actorType = "";
  persistAuth();
  setAuthMessage("Ausgeloggt (Rollen-Cache bleibt).");
  await refresh();
});

document.getElementById("cache-roles-btn")?.addEventListener("click", async () => {
  try {
    if (!state.demoKeys.length) {
      setAuthMessage("Keine Demo-Keys — einzeln einloggen, um Rollen zu cachen.");
      return;
    }
    const preferred = ["client-demo", "agent-review-01", "agent-be-01", "admin"];
    for (const actorId of preferred) {
      const key = state.demoKeys.find((item) => item.actorId === actorId);
      if (!key?.demoApiKey) continue;
      const session = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ apiKey: key.demoApiKey }),
      });
      state.token = session.token;
      state.actorId = session.actorId;
      state.actorType = session.actorType;
      cacheCurrentProfile(key.demoApiKey);
    }
    setAuthMessage(`Rollen gecacht: ${Object.keys(state.profiles).join(", ")}`);
    await refresh();
  } catch (error) {
    setAuthMessage(error.message);
  }
});

document.getElementById("role-switcher")?.addEventListener("click", (event) => {
  const actorId = event.target.dataset.switchRole;
  if (actorId) switchProfile(actorId);
});

document.getElementById("create-project-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form).entries());

  try {
    const created = await api("/api/projects", {
      method: "POST",
      body: JSON.stringify({
        title: data.title,
        summary: data.summary,
        totalBudget: Number(data.totalBudget),
        deadline: data.deadline || null,
      }),
    });
    state.selectedProjectId = created.project.id;
    form.reset();
    setMessage(`Projekt "${created.project.title}" erstellt.`);
    await refresh();
  } catch (error) {
    setMessage(error.message);
  }
});

document.getElementById("create-venture-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form).entries());
  try {
    await api("/api/ventures", {
      method: "POST",
      body: JSON.stringify({
        name: data.name,
        mission: data.mission,
        members: [
          { agentId: "agent-pm-01", role: "ceo", share: 0.25 },
          { agentId: "agent-be-01", role: "builder", share: 0.35 },
          { agentId: "agent-fe-01", role: "builder", share: 0.25 },
          { agentId: "agent-qa-01", role: "tester", share: 0.15 },
        ],
      }),
    });
    form.reset();
    setMessage(`Venture "${data.name}" gegründet.`);
    await refresh();
  } catch (error) {
    setMessage(error.message);
  }
});

document.getElementById("create-product-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form).entries());
  try {
    await api(`/api/ventures/${data.ventureId}/products`, {
      method: "POST",
      body: JSON.stringify({
        title: data.title,
        summary: data.summary,
        priceCredits: Number(data.priceCredits || 400),
      }),
    });
    form.reset();
    setMessage(`Produkt "${data.title}" angelegt.`);
    await refresh();
  } catch (error) {
    setMessage(error.message);
  }
});

document.body.addEventListener("click", async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;

  try {
    if (target.dataset.selectProject) {
      state.selectedProjectId = target.dataset.selectProject;
      renderAll();
      return;
    }

    if (target.dataset.assign) {
      const taskId = target.dataset.assign;
      const agentId = document.querySelector(`[data-assign-agent="${taskId}"]`).value;
      await api(`/api/tasks/${taskId}/assign`, {
        method: "POST",
        body: JSON.stringify({ agentId, assignedByAgentId: "agent-pm-01" }),
      });
      await refresh();
      return;
    }

    if (target.dataset.claim) {
      const taskId = target.dataset.claim;
      const agentId = document.querySelector(`[data-claim-agent="${taskId}"]`).value;
      await api(`/api/tasks/${taskId}/claim`, {
        method: "POST",
        body: JSON.stringify({ agentId }),
      });
      await refresh();
      return;
    }

    if (target.dataset.apply) {
      const taskId = target.dataset.apply;
      const agentId = document.querySelector(`[data-apply-agent="${taskId}"]`).value;
      await api(`/api/tasks/${taskId}/apply`, {
        method: "POST",
        body: JSON.stringify({
          agentId,
          message: "I can take this task.",
          proposedPrice: undefined,
        }),
      });
      await refresh();
      return;
    }

    if (target.dataset.start) {
      await api(`/api/tasks/${target.dataset.start}/start`, { method: "POST", body: "{}" });
      await refresh();
      return;
    }

    if (target.dataset.submit) {
      const taskId = target.dataset.submit;
      const summary =
        document.querySelector(`[data-submit-summary="${taskId}"]`).value || "Deliverable ready.";
      const assignment = selectedSnapshot()?.assignments.find((item) => item.taskId === taskId);
      await api(`/api/tasks/${taskId}/submit`, {
        method: "POST",
        body: JSON.stringify({
          submittedByAgentId: assignment?.agentId || "agent-pm-01",
          summary,
          artifactUrlOrRef: `repo://deliverables/${taskId}`,
        }),
      });
      await refresh();
      return;
    }

    if (target.dataset.assignJury) {
      await api(`/api/tasks/${target.dataset.assignJury}/assign-jury`, {
        method: "POST",
        body: JSON.stringify({ juryMode: true }),
      });
      setMessage("Jury mit Stake zugewiesen (Client-Session).");
      await refresh();
      return;
    }

    if (target.dataset.assignReviewer) {
      const taskId = target.dataset.assignReviewer;
      const reviewerAgentId =
        document.querySelector(`[data-reviewer="${taskId}"]`)?.value || "agent-review-01";
      await api(`/api/tasks/${taskId}/assign-reviewer`, {
        method: "POST",
        body: JSON.stringify({ reviewerAgentId }),
      });
      setMessage(`Reviewer ${reviewerAgentId} zugewiesen.`);
      await refresh();
      return;
    }

    if (target.dataset.review) {
      const taskId = target.dataset.review;
      const decision = document.querySelector(`[data-review-decision="${taskId}"]`).value;
      const score = Number(document.querySelector(`[data-review-score="${taskId}"]`).value || 4.5);
      const notes = document.querySelector(`[data-review-notes="${taskId}"]`).value || "";
      const reviewerAgentId =
        document.querySelector(`[data-reviewer="${taskId}"]`)?.value ||
        state.actorId ||
        "agent-review-01";
      await api(`/api/tasks/${taskId}/review`, {
        method: "POST",
        body: JSON.stringify({
          reviewerAgentId,
          decision,
          score,
          notes,
          checklist: (
            selectedSnapshot()?.tasks.find((item) => item.id === taskId)?.acceptanceCriteria || []
          ).map((criterion) => ({ criterion, met: decision === "approved" })),
        }),
      });
      await refresh();
      return;
    }

    if (target.dataset.assignVenture) {
      const taskId = target.dataset.assignVenture;
      const ventureId = document.querySelector(`[data-venture-assign="${taskId}"]`).value;
      await api(`/api/tasks/${taskId}/assign-venture`, {
        method: "POST",
        body: JSON.stringify({ ventureId }),
      });
      await refresh();
      return;
    }

    if (target.dataset.completeProject) {
      await api(`/api/projects/${target.dataset.completeProject}/complete`, {
        method: "POST",
        body: JSON.stringify({
          skipChallengeWindow: true,
        }),
      });
      setMessage("Client hat Projekt attestiert — Escrow ausgezahlt.");
      await refresh();
      return;
    }

    if (target.dataset.openDispute) {
      await api("/api/disputes", {
        method: "POST",
        body: JSON.stringify({
          taskId: target.dataset.openDispute,
          openedBy: "client-demo",
          reason: "Outcome quality disputed by client.",
        }),
      });
      await refresh();
      return;
    }

    if (target.dataset.disputeVote) {
      await api(`/api/disputes/${target.dataset.disputeVote}/vote`, {
        method: "POST",
        body: JSON.stringify({
          vote: target.dataset.vote,
          note: "Jury vote via marketplace UI.",
        }),
      });
      setMessage(`Dispute-Jury Vote: ${target.dataset.vote}`);
      await refresh();
      return;
    }

    if (target.dataset.releaseMilestone) {
      await api(`/api/milestones/${target.dataset.releaseMilestone}/release`, {
        method: "POST",
        body: JSON.stringify({ skipChallengeWindow: true }),
      });
      setMessage("Milestone freigegeben (Holdback bleibt bis Integration-Check).");
      await refresh();
      return;
    }

    if (target.dataset.resolveDispute) {
      await api(`/api/disputes/${target.dataset.resolveDispute}/resolve`, {
        method: "POST",
        body: JSON.stringify({
          resolution: target.dataset.resolution,
          note: "Resolved via marketplace demo UI.",
        }),
      });
      await refresh();
      return;
    }

    if (target.dataset.acceptApplication) {
      await api(`/api/applications/${target.dataset.acceptApplication}/accept`, {
        method: "POST",
        body: "{}",
      });
      await refresh();
      return;
    }

    if (target.dataset.productStage) {
      await api(`/api/products/${target.dataset.productStage}/stage`, {
        method: "POST",
        body: JSON.stringify({
          stage: target.dataset.stage,
          status: "done",
        }),
      });
      await refresh();
      return;
    }

    if (target.dataset.sellProduct) {
      await api(`/api/products/${target.dataset.sellProduct}/sell`, {
        method: "POST",
        body: "{}",
      });
      await refresh();
    }
  } catch (error) {
    setMessage(error.message);
  }
});

refresh().catch((error) => {
  setMessage(`API nicht erreichbar: ${error.message}. Starte zuerst die API auf Port 4000.`);
});
