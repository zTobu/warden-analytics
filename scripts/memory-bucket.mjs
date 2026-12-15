// In-memory stand-in for the R2 bucket API the worker uses: get, put (with onlyIf) and list.
export function memoryBucket() {
  const stored = new Map();
  return {
    stored,
    async get(key) {
      const object = stored.get(key);
      return object ? {etag: object.etag, json: async () => JSON.parse(object.value)} : null;
    },
    async put(key, value, options = {}) {
      const existing = stored.get(key), condition = options.onlyIf;
      if (condition?.etagDoesNotMatch === '*' && existing) return null;
      if (condition?.etagMatches && condition.etagMatches !== existing?.etag) return null;
      const object = {value, etag: crypto.randomUUID()};
      stored.set(key, object);
      return {etag: object.etag};
    },
    async list({prefix = '', limit = 1000, cursor} = {}) {
      const keys = [...stored.keys()].filter(key => key.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0, page = keys.slice(start, start + limit);
      const truncated = start + limit < keys.length;
      return {objects: page.map(key => ({key, etag: stored.get(key).etag})), truncated,
        cursor: truncated ? String(start + limit) : undefined};
    }
  };
}
