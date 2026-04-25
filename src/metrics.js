const client = require("prom-client");

const register = new client.Registry();

client.collectDefaultMetrics({
  register,
  prefix: "",
});

const httpRequestsTotal = new client.Counter({
  name: "http_requests_total",
  help: "Total number of HTTP requests",
  labelNames: ["method", "route", "status_code", "tenant_id"],
  registers: [register],
});

const httpRequestDurationSeconds = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["method", "route", "status_code", "tenant_id"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  registers: [register],
});

const cacheHitsTotal = new client.Counter({
  name: "cache_hits_total",
  help: "Total cache hits",
  labelNames: ["cache_type", "tenant_id"],
  registers: [register],
});

const cacheMissesTotal = new client.Counter({
  name: "cache_misses_total",
  help: "Total cache misses",
  labelNames: ["cache_type", "tenant_id"],
  registers: [register],
});

const rateLimitedTotal = new client.Counter({
  name: "rate_limited_total",
  help: "Total number of rate limited requests",
  labelNames: ["limit_type", "tenant_id"],
  registers: [register],
});

const documentsIndexedTotal = new client.Counter({
  name: "documents_indexed_total",
  help: "Total number of documents indexed",
  labelNames: ["tenant_id"],
  registers: [register],
});

const documentsDeletedTotal = new client.Counter({
  name: "documents_deleted_total",
  help: "Total number of documents deleted",
  labelNames: ["tenant_id"],
  registers: [register],
});

const searchRequestsTotal = new client.Counter({
  name: "search_requests_total",
  help: "Total number of search requests",
  labelNames: ["tenant_id", "cache_result"],
  registers: [register],
});

const searchDurationSeconds = new client.Histogram({
  name: "search_duration_seconds",
  help: "Search duration in seconds",
  labelNames: ["tenant_id", "result"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  registers: [register],
});

function normalizeTenantId(tenantId) {
  return tenantId || "unknown";
}

function recordHttpRequest({
  method,
  route,
  statusCode,
  tenantId,
  durationSeconds,
}) {
  const labels = {
    method: method || "UNKNOWN",
    route: route || "unknown",
    status_code: String(statusCode || 0),
    tenant_id: normalizeTenantId(tenantId),
  };

  httpRequestsTotal.inc(labels);

  if (Number.isFinite(durationSeconds) && durationSeconds >= 0) {
    httpRequestDurationSeconds.observe(labels, durationSeconds);
  }
}

function recordCacheHit(cacheType, tenantId) {
  cacheHitsTotal.inc({
    cache_type: cacheType || "unknown",
    tenant_id: normalizeTenantId(tenantId),
  });
}

function recordCacheMiss(cacheType, tenantId) {
  cacheMissesTotal.inc({
    cache_type: cacheType || "unknown",
    tenant_id: normalizeTenantId(tenantId),
  });
}

function recordRateLimited(limitType, tenantId) {
  rateLimitedTotal.inc({
    limit_type: limitType || "unknown",
    tenant_id: normalizeTenantId(tenantId),
  });
}

function recordDocumentIndexed(tenantId) {
  documentsIndexedTotal.inc({
    tenant_id: normalizeTenantId(tenantId),
  });
}

function recordDocumentDeleted(tenantId) {
  documentsDeletedTotal.inc({
    tenant_id: normalizeTenantId(tenantId),
  });
}

function recordSearchRequest(tenantId, cacheResult) {
  searchRequestsTotal.inc({
    tenant_id: normalizeTenantId(tenantId),
    cache_result: cacheResult || "unknown",
  });
}

function observeSearchDuration(tenantId, durationSeconds, result) {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
    return;
  }

  searchDurationSeconds.observe(
    {
      tenant_id: normalizeTenantId(tenantId),
      result: result || "unknown",
    },
    durationSeconds
  );
}

async function getMetricsText() {
  return register.metrics();
}

const contentType = register.contentType;

module.exports = {
  register,
  contentType,
  getMetricsText,
  recordHttpRequest,
  recordCacheHit,
  recordCacheMiss,
  recordRateLimited,
  recordDocumentIndexed,
  recordDocumentDeleted,
  recordSearchRequest,
  observeSearchDuration,
};
