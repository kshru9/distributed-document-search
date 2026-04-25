const config = require("./config");
const { createHttpError, validateTenantId } = require("./validation");

function parseBearerToken(authorization) {
  if (!authorization) {
    throw createHttpError(
      401,
      "UNAUTHORIZED",
      "Missing Authorization header"
    );
  }

  if (typeof authorization !== "string") {
    throw createHttpError(
      401,
      "UNAUTHORIZED",
      "Invalid Authorization header"
    );
  }

  const parts = authorization.trim().split(/\s+/);

  if (parts.length !== 2 || parts[0] !== "Bearer" || !parts[1]) {
    throw createHttpError(
      401,
      "UNAUTHORIZED",
      "Invalid Authorization header"
    );
  }

  return parts[1];
}

function authenticate(req, res, next) {
  try {
    const token = parseBearerToken(req.header("Authorization"));
    const authInfo = config.authTokens[token];

    if (!authInfo) {
      throw createHttpError(401, "UNAUTHORIZED", "Invalid bearer token");
    }

    const tenantId = validateTenantId(req.header("X-Tenant-Id"));

    if (authInfo.tenantId !== tenantId) {
      throw createHttpError(
        403,
        "FORBIDDEN",
        "Token is not allowed for this tenant"
      );
    }

    req.context = {
      ...(req.context || {}),
      tenantId,
      role: authInfo.role,
      tokenId: authInfo.tokenId,
    };

    return next();
  } catch (error) {
    return next(error);
  }
}

function requireRole(...allowedRoles) {
  return function roleMiddleware(req, res, next) {
    if (!req.context || !req.context.role) {
      return next(
        createHttpError(403, "FORBIDDEN", "Insufficient permissions")
      );
    }

    if (!allowedRoles.includes(req.context.role)) {
      return next(
        createHttpError(403, "FORBIDDEN", "Insufficient permissions")
      );
    }

    return next();
  };
}

module.exports = {
  authenticate,
  requireRole,
};
