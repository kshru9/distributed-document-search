const config = require("./config");
const { redisClient } = require("./redis");
const logger = require("./logger");
const metrics = require("./metrics");

const RATE_LIMIT_OPERATION_TIMEOUT_MS = 200;

function withTimeout(promise, timeoutMs, operationName) {
  let timeoutId;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      const error = new Error(`${operationName} timed out`);
      error.code = "RATE_LIMIT_TIMEOUT";
      reject(error);
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timeoutId);
  });
}

function buildTenantRateLimitKey(tenantId) {
  return `rate:tenant:${tenantId}`;
}

function buildDocumentRateLimitKey(tenantId, documentId) {
  return `rate:document:${tenantId}:${documentId}`;
}

function isValidPositiveNumber(value) {
  return Number.isFinite(value) && value > 0;
}

function buildAllowedResult(limit, windowSeconds) {
  return {
    allowed: true,
    count: 0,
    limit,
    remaining: 0,
    windowSeconds,
  };
}

function buildFailOpenResult(limit, windowSeconds) {
  return {
    allowed: true,
    count: 0,
    limit,
    remaining: Number.isFinite(limit) && limit > 0 ? limit : 0,
    windowSeconds,
    failOpen: true,
  };
}

async function incrementFixedWindow(key, limit, windowSeconds) {
  const normalizedLimit = Number(limit);
  const normalizedWindowSeconds = Number(windowSeconds);

  if (
    !isValidPositiveNumber(normalizedLimit) ||
    !isValidPositiveNumber(normalizedWindowSeconds)
  ) {
    return buildAllowedResult(limit, windowSeconds);
  }

  if (!redisClient.isOpen || !redisClient.isReady) {
    logger.warn({ key }, "Rate limiter failed open: Redis not ready");
    return buildFailOpenResult(normalizedLimit, normalizedWindowSeconds);
  }

  try {
    const count = await withTimeout(
      redisClient.incr(key),
      RATE_LIMIT_OPERATION_TIMEOUT_MS,
      "Redis rate limit INCR"
    );

    if (count === 1) {
      await withTimeout(
        redisClient.expire(key, normalizedWindowSeconds),
        RATE_LIMIT_OPERATION_TIMEOUT_MS,
        "Redis rate limit EXPIRE"
      );
    } else {
      const ttl = await withTimeout(
        redisClient.ttl(key),
        RATE_LIMIT_OPERATION_TIMEOUT_MS,
        "Redis rate limit TTL"
      );

      if (ttl === -1) {
        await withTimeout(
          redisClient.expire(key, normalizedWindowSeconds),
          RATE_LIMIT_OPERATION_TIMEOUT_MS,
          "Redis rate limit EXPIRE"
        );
      }
    }

    return {
      allowed: count <= normalizedLimit,
      count,
      limit: normalizedLimit,
      remaining: Math.max(normalizedLimit - count, 0),
      windowSeconds: normalizedWindowSeconds,
      failOpen: false,
    };
  } catch (error) {
    logger.warn(
      { err: error.message, key },
      "Rate limiter failed open"
    );
    return buildFailOpenResult(normalizedLimit, normalizedWindowSeconds);
  }
}

function setRateLimitHeaders(res, prefix, result) {
  if (Number.isFinite(result.limit) && result.limit > 0) {
    res.set(`X-${prefix}-RateLimit-Limit`, String(result.limit));
  }

  if (Number.isFinite(result.remaining) && result.remaining >= 0) {
    res.set(`X-${prefix}-RateLimit-Remaining`, String(result.remaining));
  }

  if (Number.isFinite(result.windowSeconds) && result.windowSeconds > 0) {
    res.set(
      `X-${prefix}-RateLimit-Window-Seconds`,
      String(result.windowSeconds)
    );
  }
}

function sendRateLimited(res, limitType, tenantId, message, retryAfterSeconds) {
  metrics.recordRateLimited(limitType, tenantId);
  res.set("Retry-After", String(retryAfterSeconds));
  return res.status(429).json({
    error: {
      code: "RATE_LIMITED",
      message,
    },
  });
}

async function tenantRateLimit(req, res, next) {
  try {
    const tenantId = req.context && req.context.tenantId;

    if (!tenantId) {
      return next();
    }

    const key = buildTenantRateLimitKey(tenantId);
    const result = await incrementFixedWindow(
      key,
      config.tenantRateLimitPerMinute,
      config.rateLimitWindowSeconds
    );

    setRateLimitHeaders(res, "Tenant", result);

    if (!result.allowed) {
      return sendRateLimited(
        res,
        "tenant",
        tenantId,
        "Tenant rate limit exceeded",
        result.windowSeconds
      );
    }

    return next();
  } catch (error) {
    logger.warn({ err: error.message }, "Tenant rate limiter failed open");
    return next();
  }
}

async function documentRateLimit(req, res, next) {
  try {
    const tenantId = req.context && req.context.tenantId;
    const documentId = String((req.params && req.params.id) || "").trim();

    if (!tenantId || !documentId) {
      return next();
    }

    const key = buildDocumentRateLimitKey(tenantId, documentId);
    const result = await incrementFixedWindow(
      key,
      config.documentRateLimitPerMinute,
      config.rateLimitWindowSeconds
    );

    setRateLimitHeaders(res, "Document", result);

    if (!result.allowed) {
      return sendRateLimited(
        res,
        "document",
        tenantId,
        "Document rate limit exceeded",
        result.windowSeconds
      );
    }

    return next();
  } catch (error) {
    logger.warn({ err: error.message }, "Document rate limiter failed open");
    return next();
  }
}

module.exports = {
  buildTenantRateLimitKey,
  buildDocumentRateLimitKey,
  incrementFixedWindow,
  tenantRateLimit,
  documentRateLimit,
};
