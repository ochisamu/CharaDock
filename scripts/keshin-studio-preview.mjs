import {readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

// Some Windows Edge builds report the endpoint only in their profile.
// A previous run can leave this file behind in the reusable shoot profile.
export async function getPreviewEndpoint(chrome, profile, startedAt) {
  let fromStderr = '', buffer = '', failure;
  const listen = chunk => {
    buffer = (buffer + chunk).slice(-8192);
    fromStderr = buffer.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f\d-]+)/i)?.[1];
  };
  const failed = err => { failure = err; };
  chrome.stderr.on('data', listen);
  chrome.on('error', failed);
  const file = path.join(profile, 'DevToolsActivePort');
  try {
    while (Date.now() - startedAt < 30_000) {
      if (failure) throw failure;
      // Edge on Windows can re-launch itself and exit the launcher process.
      if (process.platform !== 'win32' && (chrome.exitCode !== null || chrome.signalCode !== null)) {
        throw Error('Preview browser exited during startup.');
      }
      if (fromStderr) return fromStderr;
      try {
        if ((await stat(file)).mtimeMs >= startedAt) {
          const [port, endpoint] = (await readFile(file, 'utf8')).trim().split(/\r?\n/);
          if (/^\d+$/.test(port) && +port > 0 && +port < 65536 && /^\/devtools\/browser\/[\da-f-]+$/i.test(endpoint)) {
            return 'ws://127.0.0.1:' + port + endpoint;
          }
        }
      } catch (error) {
        if (!['ENOENT','EACCES','EBUSY'].includes(error.code)) throw error;
      }
      await delay(100);
    }
    throw Error('Preview browser did not publish its debugging endpoint.');
  } finally {
    chrome.stderr.off('data', listen);
    chrome.off('error', failed);
  }
}
