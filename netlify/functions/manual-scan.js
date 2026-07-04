const { json, options, requireAdmin } = require("./lib/http");
const { runStructureScan } = require("./lib/eve-structure-core");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return options();
  if (event.httpMethod !== "POST") return json(405, { ok: false, error: "POST required" });
  const auth = requireAdmin(event);
  if (!auth.ok) return json(401, { ok: false, error: auth.error });
  try {
    return json(200, await runStructureScan({ source: "manual", force: true }));
  } catch (err) {
    console.error("manual structure scan failed:", err);
    return json(500, { ok: false, error: err.message || String(err) });
  }
};
