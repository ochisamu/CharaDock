// SPDX-License-Identifier: Apache-2.0
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

function cacheKey(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

async function readCache(file) {
  try {
    return new Response(await fs.readFile(file));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    return undefined;
  }
}

function diskCacheStorage(rootDirectory, legacyDirectory = "") {
  const root = path.resolve(rootDirectory);
  return {
    async open(name) {
      const namespace = cacheKey(name);
      const directory = path.join(root, namespace);
      await fs.mkdir(directory, { recursive: true });
      const fileName = (request) => `${cacheKey(typeof request === "string" ? request : request?.url)}.bin`;
      return {
        async match(request) {
          const name = fileName(request);
          const current = await readCache(path.join(directory, name));
          if (current || !legacyDirectory) return current;
          return readCache(path.join(legacyDirectory, namespace, name)).catch(() => undefined);
        },
        async put(request, response) {
          const destination = path.join(directory, fileName(request));
          const temporary = `${destination}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
          const bytes = Buffer.from(await response.arrayBuffer());
          try {
            await fs.writeFile(temporary, bytes, { mode: 0o600 });
            await fs.rename(temporary, destination);
          } catch (error) {
            await fs.rm(temporary, { force: true }).catch(() => {});
            throw error;
          }
        },
        async delete(request) {
          try {
            await fs.unlink(path.join(directory, fileName(request)));
            return true;
          } catch (error) {
            if (error?.code !== "ENOENT") throw error;
            return false;
          }
        },
      };
    },
  };
}

module.exports = { diskCacheStorage };
