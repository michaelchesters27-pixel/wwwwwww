const { schedule } = require("@netlify/functions");
const { runStructureScan } = require("./lib/eve-structure-core");

const scheduledHandler = async () => {
  try {
    const result = await runStructureScan({ source: "scheduled" });
    return { statusCode: 200, body: JSON.stringify(result) };
  } catch (err) {
    console.error("EVE Structure scheduled scan failed:", err);
    return { statusCode: 500, body: JSON.stringify({ ok: false, error: err.message || String(err) }) };
  }
};

// Runs at 01, 06, 11, 16... UTC, one minute after EVE Bias.
exports.handler = schedule("1-59/5 * * * *", scheduledHandler);
