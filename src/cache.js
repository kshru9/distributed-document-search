const { redisClient } = require("./redis");
const logger = require("./logger");

const CACHE_OPERATION_TIMEOUT_MS = 200;

function withTimeout(promise, timeoutMs, operationName) {
  let timeoutId;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      const error = new Error(`${operationName} timed out`);
      error.code = "CACHE_TIMEOUT";
      reject(error);
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timeoutId);
  });
}

function buildSearchCacheKey({ tenantId, q, page, size }) {
  const encodedQuery = encodeURIComponent(String(q ?? ""));
  return `search:${tenantId}:${encodedQuery}:${page}:${size}`;
}

function buildDocumentCacheKey({ tenantId, documentId }) {
  return `document:${tenantId}:${documentId}`;
}

async function getCachedJson(key) {
  if (!redisClient.isOpen || !redisClient.isReady) {
    return null;
  }

  try {
    const value = await withTimeout(
      redisClient.get(key),
      CACHE_OPERATION_TIMEOUT_MS,
      "Redis cache GET"
    );

    if (value == null) {
      return null;
    }

    try {
      return JSON.parse(value);
    } catch (parseError) {
      logger.error({ err: parseError.message, key }, "Cache parse failed");

      try {
        await redisClient.del(key);
      } catch (deleteError) {
        logger.error({ err: deleteError.message, key }, "Cache cleanup failed");
      }

      return null;
    }
  } catch (error) {
    logger.error({ err: error.message, key }, "Cache get failed");
    return null;
  }
}

async function setCachedJson(key, value, ttlSeconds) {
  const ttl = Number(ttlSeconds);

  if (!Number.isFinite(ttl) || ttl <= 0) {
    return;
  }

  if (!redisClient.isOpen || !redisClient.isReady) {
    return;
  }

  try {
    const serializedValue = JSON.stringify(value);
    await withTimeout(
      redisClient.setEx(key, ttl, serializedValue),
      CACHE_OPERATION_TIMEOUT_MS,
      "Redis cache SET"
    );
  } catch (error) {
    logger.error({ err: error.message, key }, "Cache set failed");
  }
}

async function deleteCacheKey(key) {
  if (!redisClient.isOpen || !redisClient.isReady) {
    return;
  }

  try {
    await withTimeout(
      redisClient.del(key),
      CACHE_OPERATION_TIMEOUT_MS,
      "Redis cache DEL"
    );
  } catch (error) {
    logger.error({ err: error.message, key }, "Cache delete failed");
  }
}

async function deleteDocumentCache({ tenantId, documentId }) {
  const key = buildDocumentCacheKey({ tenantId, documentId });
  await deleteCacheKey(key);
}

module.exports = {
  buildSearchCacheKey,
  buildDocumentCacheKey,
  getCachedJson,
  setCachedJson,
  deleteCacheKey,
  deleteDocumentCache,
};
