const crypto = require("crypto");
const logger = require("./logger");
const {
  elasticsearchClient,
  buildTenantIndexName,
  ensureTenantIndex,
  tenantIndexExists,
} = require("./elasticsearch");
const { createHttpError } = require("./validation");

const DOCUMENT_STATUS = {
  PENDING_INDEX: "PENDING_INDEX",
  INDEXED: "INDEXED",
  INDEX_FAILED: "INDEX_FAILED",
  SOFT_DELETED: "SOFT_DELETED",
};

function isElasticsearchNotFound(error) {
  return (
    error &&
    (error.statusCode === 404 ||
      (error.meta && error.meta.statusCode === 404))
  );
}

function isActiveDocument(document) {
  return document && document.status === DOCUMENT_STATUS.INDEXED;
}

function toPublicDocument(source, score) {
  const document = {
    id: source.id,
    tenantId: source.tenantId,
    title: source.title,
    content: source.content,
    metadata: source.metadata || {},
    status: source.status,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    deletedAt: source.deletedAt || null,
  };

  if (typeof score === "number") {
    document.score = score;
  }

  return document;
}

function createDependencyUnavailableError(error) {
  const dependencyError = new Error("Elasticsearch dependency unavailable");
  dependencyError.statusCode = 503;
  dependencyError.code = "DEPENDENCY_UNAVAILABLE";
  dependencyError.publicMessage = "Elasticsearch dependency unavailable";
  dependencyError.cause = error;
  return dependencyError;
}

function getTotalValue(total) {
  if (typeof total === "number") {
    return total;
  }

  if (total && typeof total.value === "number") {
    return total.value;
  }

  return 0;
}

async function createDocument({ tenantId, title, content, metadata }) {
  let index;
  try {
    index = await ensureTenantIndex(tenantId);
  } catch (error) {
    logger.error(
      { err: error, tenantId },
      "Elasticsearch document operation failed"
    );
    throw createDependencyUnavailableError(error);
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const document = {
    id,
    tenantId,
    title,
    content,
    metadata: metadata || {},
    status: DOCUMENT_STATUS.INDEXED,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  try {
    await elasticsearchClient.index({
      index,
      id,
      document,
      refresh: "wait_for",
    });

    return toPublicDocument(document);
  } catch (error) {
    logger.error(
      { err: error, tenantId, documentId: id },
      "Elasticsearch document operation failed"
    );
    throw createDependencyUnavailableError(error);
  }
}

async function getDocument({ tenantId, documentId }) {
  const index = buildTenantIndexName(tenantId);

  try {
    const exists = await tenantIndexExists(tenantId);

    if (!exists) {
      throw createHttpError(404, "NOT_FOUND", "Document not found");
    }

    const response = await elasticsearchClient.get({
      index,
      id: documentId,
    });

    const source = response._source;

    if (!isActiveDocument(source)) {
      throw createHttpError(404, "NOT_FOUND", "Document not found");
    }

    return toPublicDocument(source);
  } catch (error) {
    if (error && error.code === "NOT_FOUND") {
      throw error;
    }

    if (isElasticsearchNotFound(error)) {
      throw createHttpError(404, "NOT_FOUND", "Document not found");
    }

    logger.error(
      { err: error, tenantId, documentId },
      "Elasticsearch document operation failed"
    );
    throw createDependencyUnavailableError(error);
  }
}

async function searchDocuments({ tenantId, q, page, size }) {
  const index = buildTenantIndexName(tenantId);

  try {
    const exists = await tenantIndexExists(tenantId);

    if (!exists) {
      return {
        query: q,
        tenantId,
        page,
        size,
        total: 0,
        results: [],
      };
    }

    const from = (page - 1) * size;
    const response = await elasticsearchClient.search({
      index,
      from,
      size,
      track_total_hits: true,
      query: {
        bool: {
          filter: [{ term: { status: DOCUMENT_STATUS.INDEXED } }],
          must: [
            {
              multi_match: {
                query: q,
                fields: ["title^2", "content"],
                type: "best_fields",
              },
            },
          ],
        },
      },
    });

    const hits = (response.hits && response.hits.hits) || [];

    return {
      query: q,
      tenantId,
      page,
      size,
      total: getTotalValue(response.hits && response.hits.total),
      results: hits.map((hit) => toPublicDocument(hit._source, hit._score)),
    };
  } catch (error) {
    logger.error(
      { err: error, tenantId, queryLength: q ? q.length : 0, page, size },
      "Elasticsearch document operation failed"
    );
    throw createDependencyUnavailableError(error);
  }
}

async function softDeleteDocument({ tenantId, documentId }) {
  const index = buildTenantIndexName(tenantId);

  try {
    const document = await getDocument({ tenantId, documentId });

    if (!document || !isActiveDocument(document)) {
      throw createHttpError(404, "NOT_FOUND", "Document not found");
    }

    const now = new Date().toISOString();

    await elasticsearchClient.update({
      index,
      id: documentId,
      doc: {
        status: DOCUMENT_STATUS.SOFT_DELETED,
        deletedAt: now,
        updatedAt: now,
      },
      refresh: "wait_for",
    });

    return {
      id: documentId,
      tenantId,
      status: DOCUMENT_STATUS.SOFT_DELETED,
      deletedAt: now,
    };
  } catch (error) {
    if (error && error.code === "NOT_FOUND") {
      throw error;
    }

    if (isElasticsearchNotFound(error)) {
      throw createHttpError(404, "NOT_FOUND", "Document not found");
    }

    logger.error(
      { err: error, tenantId, documentId },
      "Elasticsearch document operation failed"
    );
    throw createDependencyUnavailableError(error);
  }
}

module.exports = {
  DOCUMENT_STATUS,
  createDocument,
  getDocument,
  searchDocuments,
  softDeleteDocument,
};
