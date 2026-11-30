// SPDX-License-Identifier: Apache-2.0
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const MAX = 32 * 1024 * 1024;

function documentName(value) {
  const name = String(value || "");
  if (name.length > 120 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || name.startsWith(".") ||
      /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) ||
      !/\.(?:pdf|csv|tsv|txt|json|xlsx|docx|pptx|png|jpe?g|webp)$/i.test(name)) throw Error("Choose a data document filename.");
  return name;
}
async function saveDocument(root, filename, download, signal) {
  const name = documentName(filename);
  await fs.mkdir(root, { recursive: true });
  const directory = await fs.mkdtemp(path.join(await fs.realpath(root), "download-"));
  const dest = path.join(directory, name), temp = path.join(directory, randomUUID() + ".part");
  try {
    await download(temp);
    const stat = await fs.lstat(temp);
    if (!stat.isFile() || stat.size > MAX) throw Error("Invalid download or file exceeds 32 MB.");
    signal?.throwIfAborted();
    await fs.rename(temp, dest);
    return { path: dest, bytes: stat.size };
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}
async function fetchDocument(url, allowed, fetch, temp, signal) {
  for (let attempt = 0; attempt < 6; attempt++) {
    if (!allowed(url)) throw Error("Download left the requested sites.");
    const res = await fetch(url, { redirect: "manual", credentials: "include", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) });
    if (res.status >= 300 && res.status < 400 && res.headers.has("location")) {
      url = new URL(res.headers.get("location"), url).href;
      await res.body?.cancel();
      continue;
    }
    if (!res.ok || !res.body) throw Error("Document download failed.");
    if (/\b(?:text\/html|application\/xhtml\+xml)\b/i.test(res.headers.get("content-type") || "")) {
      await res.body.cancel();
      throw Error("The link returned a web page. Complete sign-in and choose the document.");
    }
    const file = await fs.open(temp, "wx");
    let size = 0;
    try {
      for await (const chunk of res.body) {
        if ((size += chunk.byteLength) > MAX) throw Error("File exceeds 32 MB.");
        await file.writeFile(chunk);
      }
    } finally { await file.close(); }
    return;
  }
  throw Error("Too many document redirects.");
}
async function readAttachmentPage(file, page) {
  if (!Number.isInteger(page) || page < 1 || process.platform !== "win32") throw Error("Select a PDF page on Windows.");
  const program = await fs.readFile(path.join(__dirname, "read-pdf-page.ps1"), "utf8");
  const executable = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const execute = require("node:util").promisify(require("node:child_process").execFile);
  try {
    const { stdout } = await execute(executable, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(program,"utf16le").toString("base64")], {
      windowsHide: true, timeout: 25000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CHARADOCK_PDF_FILE: file, CHARADOCK_PDF_PAGE: String(page) },
    });
    const { pages, png } = JSON.parse(stdout);
    if (!Number.isInteger(pages) || !png?.startsWith("iVBOR")) throw Error("Invalid PDF page.");
    return { success:true, contentItems: [{ type:"inputText", text:JSON.stringify({ page, pages }) }, { type:"inputImage", imageUrl:"data:image/png;base64," + png }] };
  } catch { throw Error("Could not read that PDF page. Check the page number and whether the file is password protected."); }
}

// The app's default will-download handler delegates exactly one item from the
// armed tab. Arm before clicking so synchronous blob exports are captured.
function captureExport(session, tab, temp, allowed, click, signal) {
  return new Promise((resolve, reject) => {
    let item;
    let settled = false;
    const timer = setTimeout(() => finish(Error("Export timed out.")), 45000);
    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      tab.removeListener("closed", cancel);
      if (session.pendingExport === capture) delete session.pendingExport;
      if (error) {
        try { if (item?.getState() === "progressing") item.cancel(); } catch { /* Tab already closed. */ }
        reject(error);
      } else resolve();
    }
    const cancel = () => finish(Error("Export cancelled."));
    function capture(source, next) {
      if (settled || item || source !== tab || !allowed(tab.webContents.getURL())) return false;
      try {
        const urls = next.getURLChain();
        if (!urls.length || !urls.every(raw => {
          const url = new URL(raw);
          return allowed(url.protocol === "blob:" ? url.origin : raw);
        })) throw Error("Export left the requested site.");
        documentName(next.getFilename());
        if (next.getTotalBytes() > MAX || /text\/html/i.test(next.getMimeType())) throw Error("Invalid exported document.");
        item = next;
        item.setSavePath(temp);
        item.on("updated", () => { if (item.getReceivedBytes() > MAX) finish(Error("File exceeds 32 MB.")); });
        item.once("done", (_event, state) => finish(state === "completed" ? null : Error("Export did not complete.")));
        return true;
      } catch (error) { finish(error); return false; }
    }
    session.pendingExport = capture;
    tab.once("closed", cancel);
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) return cancel();
    Promise.resolve().then(click).catch(finish);
  });
}
module.exports = { documentName, saveDocument, fetchDocument, readAttachmentPage, captureExport, MAX };
