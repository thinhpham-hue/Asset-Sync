// Lưu template và các "bản" đã tạo trong IndexedDB của trình duyệt (prototype, chưa có server).
import { get, set, del, entries } from 'idb-keyval';

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

async function listByPrefix(prefix) {
  return (await entries())
    .filter(([k]) => String(k).startsWith(prefix))
    .map(([, v]) => v)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export const templates = {
  list: () => listByPrefix('tpl:'),
  get: (id) => get('tpl:' + id),
  async save(tpl) {
    tpl.id ||= uid();
    tpl.createdAt ||= Date.now();
    tpl.updatedAt = Date.now();
    await set('tpl:' + tpl.id, tpl);
    return tpl;
  },
  remove: (id) => del('tpl:' + id),
};

export const instances = {
  list: () => listByPrefix('inst:'),
  get: (id) => get('inst:' + id),
  async save(inst) {
    inst.id ||= uid();
    inst.createdAt ||= Date.now();
    inst.updatedAt = Date.now();
    await set('inst:' + inst.id, inst);
    return inst;
  },
  remove: (id) => del('inst:' + id),
};
