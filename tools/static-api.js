/* 独立网站版的数据层：从 data.json 读内容（只读）。接口和 claude.ai 的数据库一样，所以导图主程序不用改。 */
(() => {
  const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o) } return o };
  const ready = fetch('data.json').then(r => { if (!r.ok) throw new Error('data.json ' + r.status); return r.json() }).then(freeze);
  const meta = { fromCache: false };
  const docSnap = (id, v) => ({ id, exists: v !== undefined, data: () => v, metadata: meta });
  const watch = (make, ok, no) => { let on = true; ready.then(d => on && ok(make(d)), e => on && no && no(e)); return () => { on = false } };
  const db = {
    doc(path) {
      const [col, id] = path.split('/'), make = d => docSnap(id, (d[col] || {})[id]);
      return { get: () => ready.then(make), onSnapshot: (ok, no) => watch(make, ok, no) };
    },
    collection: col => ({ onSnapshot: (ok, no) => watch(d => ({ docs: Object.entries(d[col] || {}).map(([k, v]) => docSnap(k, v)), metadata: meta }), ok, no) }),
  };
  window.mapData = { use: async name => name === 'db' ? db : null };
})();
