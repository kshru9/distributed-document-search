const express = require("express");
const config = require("./config");
const { authenticate, requireRole } = require("./auth");
const { checkElasticsearchHealth } = require("./elasticsearch");
const { checkRedisHealth } = require("./redis");
const metrics = require("./metrics");
const { tenantRateLimit, documentRateLimit } = require("./rateLimit");
const {
  buildSearchCacheKey,
  buildDocumentCacheKey,
  getCachedJson,
  setCachedJson,
  deleteDocumentCache,
} = require("./cache");
const {
  createHttpError,
  validateDocumentPayload,
  validateSearchQuery,
} = require("./validation");
const {
  createDocument,
  getDocument,
  searchDocuments,
  softDeleteDocument,
} = require("./documentService");

const router = express.Router();

function withTimeout(promise, timeoutMs, timeoutMessage) {
  let timeoutId;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timeoutId);
  });
}

function dependencyCheckWithTimeout(checkPromise, dependencyName) {
  return withTimeout(
    checkPromise,
    config.healthCheckTimeoutMs,
    `${dependencyName} health check timed out`
  ).catch((error) => ({
    status: "down",
    error: error.message || `${dependencyName} unavailable`,
  }));
}

router.get("/health", async (req, res, next) => {
  try {
    const [elasticsearchHealth, redisHealth] = await Promise.all([
      dependencyCheckWithTimeout(
        checkElasticsearchHealth(),
        "Elasticsearch"
      ),
      dependencyCheckWithTimeout(checkRedisHealth(), "Redis"),
    ]);

    const dependencies = {
      api: "up",
      elasticsearch: elasticsearchHealth.status,
      redis: redisHealth.status,
    };

    const isHealthy = Object.values(dependencies).every(
      (status) => status === "up"
    );

    const response = {
      status: isHealthy ? "healthy" : "degraded",
      dependencies,
    };

    const dependencyErrors = {};

    if (elasticsearchHealth.status !== "up" && elasticsearchHealth.error) {
      dependencyErrors.elasticsearch = elasticsearchHealth.error;
    }

    if (redisHealth.status !== "up" && redisHealth.error) {
      dependencyErrors.redis = redisHealth.error;
    }

    if (Object.keys(dependencyErrors).length > 0) {
      response.dependencyErrors = dependencyErrors;
    }

    return res.status(200).json(response);
  } catch (error) {
    return next(error);
  }
});

router.get("/metrics", async (req, res, next) => {
  try {
    res.set("Content-Type", metrics.contentType);
    res.end(await metrics.getMetricsText());
  } catch (error) {
    return next(error);
  }
});

router.post(
  "/documents",
  authenticate,
  requireRole("writer"),
  tenantRateLimit,
  async (req, res, next) => {
    try {
      const tenantId = req.context.tenantId;
      const payload = validateDocumentPayload(req.body);

      const document = await createDocument({
        tenantId,
        ...payload,
      });

      metrics.recordDocumentIndexed(tenantId);
      return res.status(201).json(document);
    } catch (error) {
      return next(error);
    }
  }
);

router.get(
  "/documents/:id",
  authenticate,
  requireRole("reader", "writer"),
  tenantRateLimit,
  documentRateLimit,
  async (req, res, next) => {
    try {
      const tenantId = req.context.tenantId;
      const documentId = String(req.params.id || "").trim();

      if (!documentId) {
        throw createHttpError(
          400,
          "VALIDATION_ERROR",
          "Document id is required"
        );
      }

      const cacheKey = buildDocumentCacheKey({ tenantId, documentId });
      const cached = await getCachedJson(cacheKey);

      if (cached !== null) {
        res.set("X-Cache", "HIT");
        metrics.recordCacheHit("document", tenantId);
        return res.status(200).json(cached);
      }

      const document = await getDocument({
        tenantId,
        documentId,
      });

      await setCachedJson(cacheKey, document, config.documentCacheTtlSeconds);
      res.set("X-Cache", "MISS");
      metrics.recordCacheMiss("document", tenantId);
      return res.status(200).json(document);
    } catch (error) {
      return next(error);
    }
  }
);

router.get(
  "/search",
  authenticate,
  requireRole("reader", "writer"),
  tenantRateLimit,
  async (req, res, next) => {
    try {
      const tenantId = req.context.tenantId;
      const { q, page, size } = validateSearchQuery(req.query);
      const cacheKey = buildSearchCacheKey({ tenantId, q, page, size });
      const cached = await getCachedJson(cacheKey);

      if (cached !== null) {
        res.set("X-Cache", "HIT");
        metrics.recordCacheHit("search", tenantId);
        metrics.recordSearchRequest(tenantId, "hit");
        return res.status(200).json(cached);
      }

      metrics.recordCacheMiss("search", tenantId);
      metrics.recordSearchRequest(tenantId, "miss");

      const searchStart = process.hrtime.bigint();
      let response;
      try {
        response = await searchDocuments({
          tenantId,
          q,
          page,
          size,
        });
        const durationSeconds =
          Number(process.hrtime.bigint() - searchStart) / 1e9;
        metrics.observeSearchDuration(tenantId, durationSeconds, "success");
      } catch (error) {
        const durationSeconds =
          Number(process.hrtime.bigint() - searchStart) / 1e9;
        metrics.observeSearchDuration(tenantId, durationSeconds, "error");
        throw error;
      }

      await setCachedJson(cacheKey, response, config.searchCacheTtlSeconds);
      res.set("X-Cache", "MISS");
      return res.status(200).json(response);
    } catch (error) {
      return next(error);
    }
  }
);

router.delete(
  "/documents/:id",
  authenticate,
  requireRole("writer"),
  tenantRateLimit,
  documentRateLimit,
  async (req, res, next) => {
    try {
      const tenantId = req.context.tenantId;
      const documentId = String(req.params.id || "").trim();

      if (!documentId) {
        throw createHttpError(
          400,
          "VALIDATION_ERROR",
          "Document id is required"
        );
      }

      const result = await softDeleteDocument({
        tenantId,
        documentId,
      });

      await deleteDocumentCache({ tenantId, documentId });
      metrics.recordDocumentDeleted(tenantId);
      return res.status(200).json(result);
    } catch (error) {
      return next(error);
    }
  }
);

module.exports = router;
