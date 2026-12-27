(function () {
  "use strict";

  const Engine = window.FirebaseExitEngine;
  const CFG = window.FIREBASEEXIT_CONFIG || { proPriceLabel: "$15", proKeyPrefix: "FBEX-PRO-" };

  let lastZipAudit = null;
  let lastNixDraft = null;
  let isPro = false;

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function initTabs() {
    const btns = document.querySelectorAll(".tab-btn");
    const panels = document.querySelectorAll(".panel");
    btns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-tab");
        btns.forEach((b) => b.classList.toggle("active", b === btn));
        panels.forEach((p) => p.classList.toggle("active", p.id === target));
      });
    });
  }

  function renderZipAudit(audit) {
    lastZipAudit = audit;
    const fwLabel = audit.frameworks.length ? audit.frameworks.join(", ") : "Other / Custom";
    $("zipSummary").innerHTML = [
      `<div class="stat-card"><div class="stat-label">Files in Archive</div><div class="stat-val">${audit.fileCount}</div></div>`,
      `<div class="stat-card"><div class="stat-label">Secret / .env Flags</div><div class="stat-val" style="color:${audit.secretFiles.length ? "#f43f5e" : "#34d399"};">${audit.secretFiles.length}</div></div>`,
      `<div class="stat-card"><div class="stat-label">.idx Config Files</div><div class="stat-val" style="color:#f59e0b;">${audit.idxFiles.length}</div></div>`,
      `<div class="stat-card"><div class="stat-label">Detected Framework</div><div class="stat-val" style="font-size:15px;color:#38bdf8;">${escapeHtml(fwLabel)}</div><div style="font-size:11px;color:#94a3b8;">${audit.studioExportOptimized ? "Optimized for studio:export" : "May need manual tweaks after studio:export"}</div></div>`
    ].join("");

    const reminder = $("aiChatReminder");
    reminder.style.display = "block";
    reminder.innerHTML = audit.hasAiChatFolder
      ? `<strong>Agent chat history folder detected:</strong> <code>.idx/ai</code> was found in this archive.`
      : `<strong>Missing agent chat history:</strong> Official Firebase Studio export <code>.zip</code> files do <strong>not</strong> include agent chat history. If you want to keep chat logs, copy <code>/home/user/.idx/ai</code> from your workspace before <strong>2027-03-22</strong>.`;

    const rows = [
      ...audit.secretFiles.map((s) => `<tr><td><span class="pill danger">Secret / .env Risk</span></td><td><code>${escapeHtml(s.path)}</code></td><td style="font-size:12px;color:#cbd5e1;">${escapeHtml(s.note)}</td></tr>`),
      ...audit.idxFiles.map((x) => `<tr><td><span class="pill warn">.idx Workspace Config</span></td><td><code>${escapeHtml(x.path)}</code></td><td style="font-size:12px;color:#cbd5e1;">${escapeHtml(x.note)}</td></tr>`)
    ];

    $("zipTableBody").innerHTML = rows.length
      ? rows.join("")
      : `<tr><td colspan="3" style="color:#34d399;">No <code>.env</code>, key files, or <code>.idx/</code> configs detected across ${audit.fileCount} files.</td></tr>`;
  }

  function handleZipFile(file) {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const entries = Engine.parseZipCentralDirectory(r.result);
        renderZipAudit(Engine.analyzeStudioExportEntries(entries, file.name));
      } catch (err) {
        $("zipTableBody").innerHTML = `<tr><td colspan="3" style="color:#fda4af;">Could not parse ZIP Central Directory: ${escapeHtml(err.message)}</td></tr>`;
      }
    };
    r.readAsArrayBuffer(file);
  }

  function loadZipSample() {
    const sample = [
      { name: "my-studio-app/next.config.mjs", compressedSize: 400, uncompressedSize: 900 },
      { name: "my-studio-app/package.json", compressedSize: 900, uncompressedSize: 2100 },
      { name: "my-studio-app/.env.local", compressedSize: 320, uncompressedSize: 640 },
      { name: "my-studio-app/firebase-adminsdk-example-invalid.json", compressedSize: 1200, uncompressedSize: 2400 },
      { name: "my-studio-app/.idx/dev.nix", compressedSize: 550, uncompressedSize: 1100 },
      { name: "my-studio-app/.idx/airules.md", compressedSize: 400, uncompressedSize: 900 },
      { name: "my-studio-app/src/app/page.tsx", compressedSize: 1800, uncompressedSize: 4200 }
    ];
    renderZipAudit(Engine.analyzeStudioExportEntries(sample, "synthetic-studio-export.zip"));
  }

  function runDevDraft() {
    const res = Engine.draftDevcontainerFromDevNix($("nixInput").value);
    lastNixDraft = res;
    $("devDraftOut").textContent = res.draftJson;
  }

  function loadNixSample() {
    $("nixInput").value = `{ pkgs, ... }: {\n  channel = "stable-24.05";\n  packages = [\n    pkgs.nodejs_22\n    pkgs.python3\n    pkgs.firebase-tools\n  ];\n}`;
    runDevDraft();
  }

  function runScrubEnv() {
    const res = Engine.sanitizeEnvToKeyNamesOnly($("envInput").value);
    $("envExampleOut").textContent = res.totalKeys
      ? `# Extracted ${res.totalKeys} key name(s) (${res.sensitiveCount} sensitive); all values stripped\n` + res.envExample
      : "# No KEY=VALUE entries found.";
  }

  function loadEnvSample() {
    $("envInput").value = [
      "NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-example-invalid",
      "FIREBASE_API_KEY=SYNTHETIC_PLACEHOLDER_NOT_A_REAL_KEY",
      "DATABASE_URL=postgres://user:placeholder@db.example.invalid/app"
    ].join("\n");
    runScrubEnv();
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function buildMarkdownReport() {
    const lines = [
      "# FirebaseExit — Offline Firebase Studio Mar 22, 2027 Migration Checklist",
      "",
      "- **Shutdown Cutoff**: `2027-03-22` (Firebase Studio workspace data permanently deleted; deployed Firebase apps, Cloud Firestore, Auth, and App Hosting are unaffected).",
      "- **Official Free Paths**: Google Antigravity, Google AI Studio, Zip & Download, or `npx firebase-tools@latest studio:export`.",
      "- **Agent Chat History**: Copy `/home/user/.idx/ai` separately from your workspace before `2027-03-22`.",
      ""
    ];
    if (lastZipAudit) {
      lines.push(`## Exported Archive Audit (\`${lastZipAudit.archiveName}\`)`);
      lines.push(`- Files Inspected: **${lastZipAudit.fileCount}**`);
      lines.push(`- Secret / .env Files Flagged (values never read/stored): **${lastZipAudit.secretFiles.length}**`);
      lastZipAudit.secretFiles.forEach((s) => lines.push(`  - \`${s.path}\``));
      lines.push(`- .idx Files Found: **${lastZipAudit.idxFiles.length}**`);
      lines.push(`- .idx/ai Present in Archive: **${lastZipAudit.hasAiChatFolder ? "Yes" : "No (copy /home/user/.idx/ai separately)"}**`);
      lines.push("");
    }
    return lines.join("\n");
  }

  function setProUnlocked(unlocked) {
    isPro = unlocked;
    $("exportMdBtn").disabled = !unlocked;
    $("exportJsonBtn").disabled = !unlocked;
    $("exportIcsBtn").disabled = !unlocked;
    $("proStatusBadge").textContent = unlocked
      ? "Pro Offline Unlocked"
      : `Free Mode — ${CFG.proPriceLabel || "$15"}`;
    $("proStatusBadge").className = unlocked ? "pill ok" : "pill info";
  }

  function initPro() {
    const saved = localStorage.getItem("firebaseexit_pro_key");
    if (saved && /^FBEX-PRO-[A-Z0-9]{4,}$/i.test(saved)) {
      setProUnlocked(true);
      $("licenseInput").value = saved;
      $("unlockMsg").textContent = "Pro Offline Kit unlocked locally.";
    }
    $("unlockBtn").addEventListener("click", () => {
      const key = ($("licenseInput").value || "").trim().toUpperCase();
      if (/^FBEX-PRO-[A-Z0-9]{4,}$/.test(key)) {
        localStorage.setItem("firebaseexit_pro_key", key);
        setProUnlocked(true);
        $("unlockMsg").textContent = "Pro Offline Kit unlocked locally (zero network calls).";
      } else {
        $("unlockMsg").textContent = "Enter a valid license key formatted as FBEX-PRO-XXXX.";
      }
    });
    $("exportMdBtn").addEventListener("click", () => {
      if (!isPro) return;
      downloadFile("firebaseexit-migration-checklist.md", buildMarkdownReport(), "text/markdown");
    });
    $("exportJsonBtn").addEventListener("click", () => {
      if (!isPro) return;
      downloadFile(
        "firebaseexit-audit.json",
        JSON.stringify({ generatedAt: new Date().toISOString(), shutdownDate: "2027-03-22", zipAudit: lastZipAudit, nixDraft: lastNixDraft }, null, 2),
        "application/json"
      );
    });
    $("exportIcsBtn").addEventListener("click", () => {
      if (!isPro) return;
      downloadFile("firebase-studio-shutdown-2027-03-22.ics", Engine.generateIcs(), "text/calendar");
    });
  }

  function init() {
    initTabs();
    initPro();

    $("loadZipSampleBtn").addEventListener("click", loadZipSample);
    $("draftDevBtn").addEventListener("click", runDevDraft);
    $("loadNixSampleBtn").addEventListener("click", loadNixSample);
    $("scrubEnvBtn").addEventListener("click", runScrubEnv);
    $("loadEnvSampleBtn").addEventListener("click", loadEnvSample);

    const dz = $("zipDropzone");
    const picker = $("zipPicker");
    dz.addEventListener("click", () => picker.click());
    picker.addEventListener("change", (e) => handleZipFile(e.target.files[0]));
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("dragover"); handleZipFile(e.dataTransfer.files[0]); });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
