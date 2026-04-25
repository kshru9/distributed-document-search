const express = require("express");
const crypto = require("crypto");
const routes = require("./routes");
const logger = require("./logger");
const metrics = require("./metrics");

const app = express();

function getRouteLabel(req) {
  if (req.route && req.route.path) {
    const baseUrl = req.baseUrl || "";
    return `${baseUrl}${req.route.path}`;
  }

  const path = req.path || "";

  if (path === "/health") return "/health";
  if (path === "/metrics") return "/metrics";
  if (path === "/documents") return "/documents";
  if (path === "/search") return "/search";
  if (path.startsWith("/documents/")) return "/documents/:id";

  return "unknown";
}

function getTenantLabel(req) {
  if (req.context && req.context.tenantId) {
    return req.context.tenantId;
  }

  if (req.path === "/health" || req.path === "/metrics") {
    return "public";
  }

  return "unknown";
}

function logRequestCompletion(req, res) {
  const durationSeconds = Number(process.hrtime.bigint() - req._requestStart) / 1e9;
  const durationMs = Math.round(durationSeconds * 1000);
  const route = getRouteLabel(req);
  const tenantId = getTenantLabel(req);

  metrics.recordHttpRequest({
    method: req.method,
    route,
    statusCode: res.statusCode,
    tenantId,
    durationSeconds,
  });

  logger.info(
    {
      requestId: req.context?.requestId || req.id,
      tenantId,
      method: req.method,
      path: req.path,
      route,
      statusCode: res.statusCode,
      durationMs,
    },
    "request completed"
  );
}

app.use((req, res, next) => {
  const incomingRequestId = req.get("X-Request-Id");
  const requestId =
    typeof incomingRequestId === "string" && incomingRequestId.trim()
      ? incomingRequestId.trim()
      : crypto.randomUUID();

  req.id = requestId;
  req.context = {
    ...(req.context || {}),
    requestId,
  };
  req._requestStart = process.hrtime.bigint();

  res.set("X-Request-Id", requestId);
  next();
});

app.use(express.json());

app.use((req, res, next) => {
  req._requestCompletionListenerAttached = true;

  res.on("finish", () => {
    if (req._requestCompletedLogged) {
      return;
    }

    req._requestCompletedLogged = true;
    logRequestCompletion(req, res);
  });

  next();
});

app.use(routes);

app.use((req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "Route not found",
    },
  });
});

app.use((err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  const code = err.code || "INTERNAL_ERROR";
  const message = err.publicMessage || err.message || "Internal server error";

  if (!req._requestCompletionListenerAttached) {
    req._requestCompletionListenerAttached = true;

    res.on("finish", () => {
      if (req._requestCompletedLogged) {
        return;
      }

      req._requestCompletedLogged = true;
      logRequestCompletion(req, res);
    });
  }

  logger.error(
    {
      err,
      requestId: req.context?.requestId || req.id,
      tenantId: req.context?.tenantId,
      method: req.method,
      path: req.path,
      route: getRouteLabel(req),
      statusCode,
      errorCode: code,
      errorMessage: message,
    },
    "request failed"
  );

  res.status(statusCode).json({
    error: {
      code,
      message: err.publicMessage || "Unexpected error",
    },
  });
});

module.exports = app;
