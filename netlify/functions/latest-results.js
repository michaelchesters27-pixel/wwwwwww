const { json, options } = require("./lib/http");
const { getLatestResults } = require("./lib/eve-structure-core");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return options();
  try {
    return json(200, await getLatestResults());
  } catch (err) {
    console.error("latest-results failed:", err);
    return json(500, { ok: false, error: err.message || String(err) });
  }
};
