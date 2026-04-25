const { Client } = require("@elastic/elasticsearch");
const config = require("./config");
const logger = require("./logger");

const elasticsearchClient = new Client({
  node: config.elasticsearchUrl,
  requestTimeout: config.elasticsearchRequestTimeoutMs,
});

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

const DOCUMENT_INDEX_MAPPING = {
  mappings: {
    properties: {
      id: { type: "keyword" },
      tenantId: { type: "keyword" },
      title: { type: "text" },
      content: { type: "text" },
      metadata: { type: "object", enabled: true },
      status: { type: "keyword" },
      createdAt: { type: "date" },
      updatedAt: { type: "date" },
      deletedAt: { type: "date" },
    },
  },
};

function buildTenantIndexName(tenantId) {
  return `${config.elasticsearchIndexPrefix}-${tenantId}`;
}

function createDependencyUnavailableError(error) {
  const dependencyError = new Error("Elasticsearch dependency unavailable");
  dependencyError.statusCode = 503;
  dependencyError.code = "DEPENDENCY_UNAVAILABLE";
  dependencyError.publicMessage = "Elasticsearch dependency unavailable";
  dependencyError.cause = error;
  return dependencyError;
}

async function checkElasticsearchHealth() {
  try {
    await withTimeout(
      elasticsearchClient.info(),
      config.healthCheckTimeoutMs,
      "Elasticsearch health check timed out"
    );

    return { status: "up" };
  } catch (error) {
    return {
      status: "down",
      error: error.message || "Elasticsearch unavailable",
    };
  }
}

async function tenantIndexExists(tenantId) {
  const index = buildTenantIndexName(tenantId);

  try {
    const existsResponse = await elasticsearchClient.indices.exists({ index });
    return Boolean(existsResponse);
  } catch (error) {
    logger.error({ err: error, index }, "Failed to check Elasticsearch index");
    throw createDependencyUnavailableError(error);
  }
}

async function ensureTenantIndex(tenantId) {
  const index = buildTenantIndexName(tenantId);

  try {
    const exists = await elasticsearchClient.indices.exists({ index });

    if (exists) {
      return index;
    }

    await elasticsearchClient.indices.create({
      index,
      ...DOCUMENT_INDEX_MAPPING,
    });

    return index;
  } catch (error) {
    if (
      error &&
      error.meta &&
      error.meta.body &&
      error.meta.body.error &&
      error.meta.body.error.type === "resource_already_exists_exception"
    ) {
      return index;
    }

    if (
      error &&
      error.message &&
      error.message.includes("resource_already_exists_exception")
    ) {
      return index;
    }

    logger.error({ err: error, index }, "Failed to ensure Elasticsearch index");
    throw createDependencyUnavailableError(error);
  }
}

module.exports = {
  elasticsearchClient,
  checkElasticsearchHealth,
  buildTenantIndexName,
  ensureTenantIndex,
  tenantIndexExists,
  DOCUMENT_INDEX_MAPPING,
};
