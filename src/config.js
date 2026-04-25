const dotenv = require("dotenv");

dotenv.config();

const config = {
  port: Number(process.env.PORT || 3020),
  elasticsearchUrl:
    process.env.ELASTICSEARCH_URL || "http://localhost:9200",
  redisUrl: process.env.REDIS_URL || "redis://localhost:6379",
  elasticsearchIndexPrefix:
    process.env.ELASTICSEARCH_INDEX_PREFIX || "documents",
  logLevel: process.env.LOG_LEVEL || "info",
  searchCacheTtlSeconds: Number(
    process.env.SEARCH_CACHE_TTL_SECONDS || 60
  ),
  searchQueryMaxLength: Number(process.env.SEARCH_QUERY_MAX_LENGTH || 200),
  searchDefaultPage: Number(process.env.SEARCH_DEFAULT_PAGE || 1),
  searchDefaultSize: Number(process.env.SEARCH_DEFAULT_SIZE || 10),
  searchMaxSize: Number(process.env.SEARCH_MAX_SIZE || 50),
  documentCacheTtlSeconds: Number(
    process.env.DOCUMENT_CACHE_TTL_SECONDS || 300
  ),
  tenantRateLimitPerMinute: Number(
    process.env.TENANT_RATE_LIMIT_PER_MINUTE || 100
  ),
  documentRateLimitPerMinute: Number(
    process.env.DOCUMENT_RATE_LIMIT_PER_MINUTE || 30
  ),
  rateLimitWindowSeconds: Number(
    process.env.RATE_LIMIT_WINDOW_SECONDS || 60
  ),
  healthCheckTimeoutMs: Number(
    process.env.HEALTH_CHECK_TIMEOUT_MS || 2000
  ),
  elasticsearchRequestTimeoutMs: Number(
    process.env.ELASTICSEARCH_REQUEST_TIMEOUT_MS || 2000
  ),
  redisConnectTimeoutMs: Number(
    process.env.REDIS_CONNECT_TIMEOUT_MS || 2000
  ),
  authTokens: {
    "tenant-a-reader-token": {
      tokenId: "tenant-a-reader",
      tenantId: "tenant-a",
      role: "reader",
    },
    "tenant-a-writer-token": {
      tokenId: "tenant-a-writer",
      tenantId: "tenant-a",
      role: "writer",
    },
    "tenant-b-reader-token": {
      tokenId: "tenant-b-reader",
      tenantId: "tenant-b",
      role: "reader",
    },
    "tenant-b-writer-token": {
      tokenId: "tenant-b-writer",
      tenantId: "tenant-b",
      role: "writer",
    },
  },
};

module.exports = config;
