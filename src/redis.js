const { createClient } = require("redis");
const config = require("./config");
const logger = require("./logger");

const redisClient = createClient({
  url: config.redisUrl,
  socket: {
    connectTimeout: config.redisConnectTimeoutMs,
  },
});

redisClient.on("error", (error) => {
  logger.error({ err: error.message }, "Redis client error");
});

let redisConnectionPromise = null;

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

async function connectRedis() {
  if (redisClient.isOpen) {
    return redisClient;
  }

  if (!redisConnectionPromise) {
    redisConnectionPromise = redisClient.connect().catch((error) => {
      redisConnectionPromise = null;
      throw error;
    });
  }

  try {
    await withTimeout(
      redisConnectionPromise,
      config.redisConnectTimeoutMs,
      "Redis connection timed out"
    );

    return redisClient;
  } catch (error) {
    redisConnectionPromise = null;
    throw error;
  }
}

async function checkRedisHealth() {
  try {
    await connectRedis();

    const pong = await withTimeout(
      redisClient.ping(),
      config.healthCheckTimeoutMs,
      "Redis health check timed out"
    );

    if (pong === "PONG") {
      return { status: "up" };
    }

    return {
      status: "down",
      error: "Unexpected Redis PING response",
    };
  } catch (error) {
    return {
      status: "down",
      error: error.message || "Redis unavailable",
    };
  }
}

async function disconnectRedis() {
  if (redisClient.isOpen) {
    await redisClient.quit();
  }
}

module.exports = {
  redisClient,
  connectRedis,
  checkRedisHealth,
  disconnectRedis,
};
