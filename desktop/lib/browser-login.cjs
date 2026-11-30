// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

// Reuse cookies only inside a freshly contained browser. Restoring a Chromium
// profile would open its previous tabs before agent-browser installs site rules.
function browserLogin(directory, domains, storage) {
  const scope = [...domains].sort();
  const fileFor = host => path.join(directory, createHash("sha256").update(host).digest("hex") + ".bin");
  const applicable = c => typeof c?.domain === "string" && scope.includes(c.domain.replace(/^\./, "").toLowerCase())
    && !c.partitionKey && !c.partitionKeyOpaque && typeof c.name === "string" && !c.name.startsWith("-") && typeof c.value === "string" && (!c.expires || c.expires < 0 || c.expires > Date.now() / 1000);
  return {
    save(cookies, observedHost) {
      if (!Array.isArray(cookies)) throw Error("Could not read this site's sign-in state.");
      if (!storage.isEncryptionAvailable()) throw Error("Windows credential storage is unavailable.");
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const allowed = cookies.filter(applicable);
      for (const host of scope) {
        if (observedHost && observedHost !== host && !observedHost.endsWith("." + host)
          && !allowed.some(c => c.domain.replace(/^\./, "").toLowerCase() === host)) continue;
        const file = fileFor(host);
        const selected = allowed.filter(c => c.domain.replace(/^\./, "").toLowerCase() === host);
        if (!selected.length) { fs.rmSync(file, { force:true }); continue; }
        fs.writeFileSync(file + ".new", storage.encryptString(JSON.stringify(selected)), { mode: 0o600 });
        fs.renameSync(file + ".new", file);
      }
    },
    commands() {
      const cookies = scope.flatMap(host => {
        const file = fileFor(host);
        return fs.existsSync(file) ? JSON.parse(storage.decryptString(fs.readFileSync(file))) : [];
      });
      return cookies.filter(applicable).map(c => {
        const host = c.domain.replace(/^\./, "");
        const scopeArgs = c.domain.startsWith(".") ? ["--domain", c.domain] : ["--url", (c.secure ? "https://" : "http://") + host];
        const args = ["cookies", "set", c.name, c.value, ...scopeArgs, "--path", c.path || "/"];
        if (c.httpOnly) args.push("--http-only");
        if (c.secure) args.push("--secure");
        if (["Strict", "Lax", "None"].includes(c.sameSite)) args.push("--same-site", c.sameSite);
        if (c.expires > 0) args.push("--expires", String(Math.floor(c.expires)));
        return args;
      });
    },
  };
}
module.exports = { browserLogin };
