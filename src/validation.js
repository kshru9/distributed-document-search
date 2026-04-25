const config = require("./config");

function createHttpError(statusCode, code, publicMessage) {
  const error = new Error(publicMessage);
  error.statusCode = statusCode;
  error.code = code;
  error.publicMessage = publicMessage;
  return error;
}

const TENANT_ID_PATTERN = /^[a-z0-9-]+$/;

function validateTenantId(rawTenantId) {
  if (typeof rawTenantId !== "string") {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "X-Tenant-Id header is required"
    );
  }

  const tenantId = rawTenantId.trim().toLowerCase();

  if (!tenantId) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "X-Tenant-Id header is required"
    );
  }

  if (!TENANT_ID_PATTERN.test(tenantId)) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "X-Tenant-Id must contain only lowercase letters, numbers, and hyphens"
    );
  }

  return tenantId;
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

function validateDocumentPayload(body) {
  const title = body && body.title;
  const content = body && body.content;
  const metadata = !body || body.metadata === undefined ? {} : body.metadata;

  if (title === undefined) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "Document title is required"
    );
  }

  if (typeof title !== "string") {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "Document title must be a string"
    );
  }

  const trimmedTitle = title.trim();

  if (!trimmedTitle) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "Document title must not be empty"
    );
  }

  if (trimmedTitle.length > 500) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "Document title must be at most 500 characters"
    );
  }

  if (content === undefined) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "Document content is required"
    );
  }

  if (typeof content !== "string") {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "Document content must be a string"
    );
  }

  const trimmedContent = content.trim();

  if (!trimmedContent) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "Document content must not be empty"
    );
  }

  if (trimmedContent.length > 100000) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "Document content must be at most 100000 characters"
    );
  }

  if (!isPlainObject(metadata)) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      "Document metadata must be an object"
    );
  }

  return {
    title: trimmedTitle,
    content: trimmedContent,
    metadata,
  };
}

function parsePositiveInteger(value, fieldName, defaultValue) {
  if (value === undefined) {
    return defaultValue;
  }

  if (Array.isArray(value)) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      `${fieldName} must be an integer`
    );
  }

  const valueAsString = String(value).trim();

  if (!/^\d+$/.test(valueAsString)) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      `${fieldName} must be an integer`
    );
  }

  const parsed = Number(valueAsString);

  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      `${fieldName} must be greater than or equal to 1`
    );
  }

  return parsed;
}

function validateSearchQuery(queryParams) {
  const rawQuery = queryParams && queryParams.q;

  if (typeof rawQuery !== "string") {
    throw createHttpError(400, "VALIDATION_ERROR", "q is required");
  }

  const q = rawQuery.trim().replace(/\s+/g, " ");

  if (!q) {
    throw createHttpError(400, "VALIDATION_ERROR", "q is required");
  }

  if (q.length > config.searchQueryMaxLength) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      `q must be at most ${config.searchQueryMaxLength} characters`
    );
  }

  const page = parsePositiveInteger(
    queryParams && queryParams.page,
    "page",
    config.searchDefaultPage
  );
  const size = parsePositiveInteger(
    queryParams && queryParams.size,
    "size",
    config.searchDefaultSize
  );

  if (size > config.searchMaxSize) {
    throw createHttpError(
      400,
      "VALIDATION_ERROR",
      `size must be less than or equal to ${config.searchMaxSize}`
    );
  }

  return {
    q,
    page,
    size,
  };
}

module.exports = {
  createHttpError,
  validateTenantId,
  validateDocumentPayload,
  validateSearchQuery,
};
