const { json, options, parseBody, requireAdmin } = require("./lib/http");
const {
  createCustomPriceAlarm,
  toggleEventAlarm,
  deleteAlarm,
  acknowledgeAlarm,
  acknowledgeAllTriggeredAlarms,
  loadStructureAlarms
} = require("./lib/eve-structure-core");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return options();
  try {
    if (event.httpMethod === "GET") {
      return json(200, { ok: true, price_alarms: await loadStructureAlarms() });
    }
    if (event.httpMethod !== "POST") return json(405, { ok: false, error: "GET or POST required" });
    const auth = requireAdmin(event);
    if (!auth.ok) return json(401, { ok: false, error: auth.error });
    const body = parseBody(event);
    const action = body.action || "list";

    if (action === "list") return json(200, { ok: true, price_alarms: await loadStructureAlarms() });
    if (action === "create_custom") return json(200, { ok: true, alarm: await createCustomPriceAlarm(body) });
    if (action === "toggle_event") return json(200, { ok: true, alarm: await toggleEventAlarm(body) });
    if (action === "delete") { await deleteAlarm(body.id); return json(200, { ok: true }); }
    if (action === "acknowledge") return json(200, { ok: true, alarm: await acknowledgeAlarm(body.id) });
    if (action === "acknowledge_all") { await acknowledgeAllTriggeredAlarms(); return json(200, { ok: true }); }
    return json(400, { ok: false, error: "Unknown alarm action" });
  } catch (err) {
    console.error("structure alarms failed:", err);
    return json(500, { ok: false, error: err.message || String(err) });
  }
};
