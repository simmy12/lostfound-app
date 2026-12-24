// The work site: a second Render service that runs changes still being tried, on the live database.
// Setting WORK_PASSWORD turns it on. The whole site then asks for that password (any user name),
// and this server also serves the built client, so one service is enough. The live server doesn't
// set it and is unaffected.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");

const CLIENT_DIR = path.join(__dirname, "..", "..", "..", "client", "dist");
const sha = (s) => crypto.createHash("sha256").update(s).digest();

function requirePassword(password) {
  const expected = sha(password);
  return (req, res, next) => {
    const [scheme, encoded = ""] = (req.headers.authorization || "").split(" ");
    if (/^basic$/i.test(scheme)) {
      const credentials = Buffer.from(encoded, "base64").toString("utf8");
      const given = credentials.slice(credentials.indexOf(":") + 1);
      if (crypto.timingSafeEqual(sha(given), expected)) return next();
    }
    res.set("WWW-Authenticate", 'Basic realm="lostfound work site", charset="UTF-8"');
    res.status(401).send("password required");
  };
}

// call before any route is added, so nothing is reachable without the password
function setUpWorkSite(app) {
  const password = process.env.WORK_PASSWORD;
  if (password === undefined) return;
  // a blank password or a missing build must stop the deploy, not open the site or serve half of it
  if (password.length < 10) throw new Error("WORK_PASSWORD must have at least 10 characters");
  if (!fs.existsSync(path.join(CLIENT_DIR, "index.html"))) throw new Error("client/dist is missing: build the client first");
  // for Render's health check only; says nothing about the data
  app.get("/api/health", (req, res) => res.json({ ok: true }));
  app.use(requirePassword(password));
  app.use(express.static(CLIENT_DIR));
}

module.exports = { setUpWorkSite };
