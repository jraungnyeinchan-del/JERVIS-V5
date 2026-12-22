import { DatabaseSync } from "node:sqlite";

/** D1's interface over in-memory SQLite: for the rehearsal and for tests whose SQL matters. */
export function memoryD1() {
  const db = new DatabaseSync(":memory:");
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    run: async () => {
      const r = db.prepare(sql).run(...args);
      return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  });
  return { prepare: (sql) => statement(sql), batch: (list) => Promise.all(list.map((s) => s.run())) };
}
