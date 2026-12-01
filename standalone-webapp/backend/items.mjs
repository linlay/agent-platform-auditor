import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export class BusinessError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function reviewInput(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 9000) {
    throw new BusinessError(400, 'invalid_input', '审阅文本应为 1–9000 字符。');
  }
  return input.trim();
}

function fields(value) {
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  if (!title || title.length > 100) throw new BusinessError(400, 'invalid_title', '标题应为 1–100 字符。');
  return { title, input: reviewInput(value.input) };
}

function publicItem({ owner, ...item }) {
  return item;
}

function summary({ input, report, ...item }) {
  return { ...item, lastReviewedAt: report?.stale ? null : report?.createdAt ?? null };
}

export function createItemStore(root) {
  const file = path.join(root, 'review-items.json');
  let pending = Promise.resolve();

  async function read() {
    try {
      const items = JSON.parse(await readFile(file, 'utf8'));
      if (!Array.isArray(items)) throw new Error('invalid review item store');
      return items;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  function change(operation) {
    const result = pending.then(async () => {
      const items = await read();
      const value = operation(items);
      await mkdir(root, { recursive: true });
      await writeFile(file + '.tmp', JSON.stringify(items), { mode: 0o600 });
      await rename(file + '.tmp', file);
      return publicItem(value);
    });
    pending = result.catch(() => {});
    return result;
  }

  function find(items, owner, id) {
    const item = items.find(item => item.owner === owner && item.id === id);
    if (!item) throw new BusinessError(404, 'item_not_found', '找不到该审阅事项。');
    return item;
  }

  function checkVersion(item, version) {
    if (!Number.isSafeInteger(version) || version < 1) throw new BusinessError(400, 'invalid_version', '缺少有效的事项版本。');
    if (item.version !== version) throw new BusinessError(409, 'version_conflict', '事项已有更新，请重新打开后再试。');
  }

  function apply(item, value) {
    Object.assign(item, value, { version: item.version + 1, updatedAt: Date.now() });
    return item;
  }

  return {
    async list(owner) {
      await pending;
      return (await read()).filter(item => item.owner === owner)
        .sort((left, right) => right.updatedAt - left.updatedAt)
        .map(item => summary(publicItem(item)));
    },
    async get(owner, id) {
      await pending;
      return publicItem(find(await read(), owner, id));
    },
    create(owner, value) {
      const data = fields(value);
      return change(items => {
        const now = Date.now();
        const item = { id: randomUUID(), owner, ...data, archived: false, report: null, version: 1, createdAt: now, updatedAt: now };
        items.push(item);
        return item;
      });
    },
    update(owner, id, value) {
      return change(items => {
        const item = find(items, owner, id);
        checkVersion(item, value.version);
        if (typeof value.archived === 'boolean') return apply(item, { archived: value.archived });
        if (item.archived) throw new BusinessError(409, 'item_archived', '请先恢复已归档事项。');
        const data = fields(value);
        const report = item.report && data.input !== item.input ? { ...item.report, stale: true } : item.report;
        return apply(item, { ...data, report });
      });
    },
    async forReview(owner, id, version) {
      const item = await this.get(owner, id);
      checkVersion(item, version);
      if (item.archived) throw new BusinessError(409, 'item_archived', '请先恢复已归档事项。');
      return item;
    },
    complete(owner, id, version, result) {
      return change(items => {
        const item = find(items, owner, id);
        checkVersion(item, version);
        return apply(item, { report: { ...result, createdAt: Date.now() } });
      });
    }
  };
}
