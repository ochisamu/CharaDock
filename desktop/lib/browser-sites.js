// SPDX-License-Identifier: Apache-2.0
// Shared by the desktop host and the Chrome extension service worker.
function allowsBrowserSite(hosts, value) {
  if (!Array.isArray(hosts)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password &&
      Boolean(url.hostname) && (!hosts.length || hosts.includes(url.hostname));
  } catch { return false; }
}
if (typeof module !== "undefined") module.exports = { allowsBrowserSite };
