(function (root) {
  "use strict";

  function parseZipCentralDirectory(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const len = bytes.length;
    if (len < 22) throw new Error("File is too small to be a valid ZIP archive.");

    let eocdOffset = -1;
    const minSearch = Math.max(0, len - 65557);
    for (let i = len - 22; i >= minSearch; i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) throw new Error("Valid ZIP End-of-Central-Directory record not found.");

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const entries = [];
    let offset = cdOffset;

    for (let i = 0; i < totalEntries && offset + 46 <= len; i++) {
      const sig = view.getUint32(offset, true);
      if (sig !== 0x02014b50) break;
      const compressedSize = view.getUint32(offset + 20, true);
      const uncompressedSize = view.getUint32(offset + 24, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      entries.push({ name, compressedSize, uncompressedSize });
      offset += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  function analyzeStudioExportEntries(entries, archiveName) {
    const secretFiles = [];
    const idxFiles = [];
    let hasAiChatFolder = false;
    const detectedFrameworks = new Set();

    entries.forEach((e) => {
      const p = String(e.name || "");
      const lower = p.toLowerCase();

      // Flag secret/env files by filename only — never display .env contents!
      if (
        /(?:^|\/)\.env(?:\.[^/]+)?$/i.test(p) ||
        /(?:service[-_]?account|firebase[-_]?adminsdk).*\.json$/i.test(p) ||
        /\.(?:pem|key|p12|jks|keystore)$/i.test(p) ||
        /(?:^|\/)(?:google-services\.json|GoogleService-Info\.plist)$/i.test(p)
      ) {
        const isExample = /\.env\.(?:example|sample|template)$/i.test(p);
        if (!isExample) {
          secretFiles.push({
            path: p,
            severity: "high",
            note: "Remove or gitignore secrets/keys before pushing to Git (contents are never displayed by this tool)."
          });
        }
      }

      if (/(?:^|\/)\.idx\//i.test(p)) {
        idxFiles.push({
          path: p,
          note: /dev\.nix$/i.test(p)
            ? "Firebase Studio Nix environment config — inspect packages in Tab 2 to draft a starter devcontainer."
            : "Firebase Studio workspace metadata (.idx)."
        });
        if (/\.idx\/ai\b/i.test(p)) hasAiChatFolder = true;
      }

      if (/next\.config\.(?:js|mjs|ts)$/i.test(lower)) detectedFrameworks.add("Next.js");
      if (/(?:^|\/)pubspec\.yaml$/i.test(lower)) detectedFrameworks.add("Flutter");
      if (/(?:^|\/)angular\.json$/i.test(lower)) detectedFrameworks.add("Angular");
    });

    const frameworks = Array.from(detectedFrameworks);
    const studioExportOptimized = frameworks.length > 0;

    return {
      archiveName: archiveName || "firebase-studio-export.zip",
      fileCount: entries.length,
      secretFiles,
      idxFiles,
      hasAiChatFolder,
      frameworks,
      studioExportOptimized
    };
  }

  // Extract ONLY key names from pasted .env text — NEVER echo or store values!
  function sanitizeEnvToKeyNamesOnly(envText) {
    const lines = String(envText || "").split(/\r?\n/);
    const keys = [];
    const seen = new Set();
    lines.forEach((raw) => {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      const m = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
      if (m && !seen.has(m[1])) {
        seen.add(m[1]);
        const key = m[1];
        const isSensitive = /(?:KEY|SECRET|TOKEN|PASSWORD|PRIVATE|CREDENTIAL|AUTH|DATABASE_URL|API)/i.test(key);
        keys.push({ key, isSensitive });
      }
    });
    const envExample = keys.map((k) => `${k.key}=<SET_LOCALLY>`).join("\n");
    return { totalKeys: keys.length, sensitiveCount: keys.filter((k) => k.isSensitive).length, keys, envExample };
  }

  // Parse .idx/dev.nix pkgs.* into a starter .devcontainer/devcontainer.json draft
  function draftDevcontainerFromDevNix(nixText) {
    const text = String(nixText || "");
    const pkgs = [];
    const re = /pkgs\.([A-Za-z0-9_\-\.]+)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (!pkgs.includes(m[1])) pkgs.push(m[1]);
    }

    let image = "mcr.microsoft.com/devcontainers/base:ubuntu";
    const features = {};
    if (pkgs.some((p) => /^nodejs/i.test(p))) {
      image = "mcr.microsoft.com/devcontainers/javascript-node:22";
    } else if (pkgs.some((p) => /^python/i.test(p))) {
      image = "mcr.microsoft.com/devcontainers/python:3.12";
    }
    if (pkgs.some((p) => /^python/i.test(p)) && !image.includes("python")) {
      features["ghcr.io/devcontainers/features/python:1"] = {};
    }
    if (pkgs.some((p) => /^go\b/i.test(p))) {
      features["ghcr.io/devcontainers/features/go:1"] = {};
    }

    const draft = {
      name: "Migrated from Firebase Studio (.idx/dev.nix starter draft)",
      image,
      features,
      postCreateCommand: "npm install || true",
      _note: "Starter draft only — verify Nix packages and runtime versions manually; offline conversion does not guarantee local execution."
    };

    return { packagesFound: pkgs, draftJson: JSON.stringify(draft, null, 2) };
  }

  function generateIcs() {
    return [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//FirebaseExit//Offline 2027-03-22 Shutdown//EN",
      "BEGIN:VEVENT",
      "UID:firebaseexit-20270322@offline.local",
      "DTSTART;VALUE=DATE:20270322",
      "SUMMARY:[Firebase Studio] 2027-03-22 Workspace Shutdown & Data Deletion Cutoff",
      "DESCRIPTION:Firebase Studio shuts down on 2027-03-22 and remaining Studio workspace data is permanently deleted (deployed Firebase apps, Cloud Firestore, Auth, and App Hosting are unaffected). Export via Zip and Download, npx firebase-tools@latest studio:export, or migrate to Google Antigravity / Google AI Studio, and copy /home/user/.idx/ai if you need agent chat history.",
      "END:VEVENT",
      "END:VCALENDAR"
    ].join("\r\n");
  }

  const api = {
    parseZipCentralDirectory,
    analyzeStudioExportEntries,
    sanitizeEnvToKeyNamesOnly,
    draftDevcontainerFromDevNix,
    generateIcs
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.FirebaseExitEngine = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
