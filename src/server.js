const app = require("./app");
const config = require("./config");
const logger = require("./logger");
const { disconnectRedis } = require("./redis");

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, "API server started");
});

server.on("error", (error) => {
  logger.error({ err: error }, "API server failed to start");
  process.exit(1);
});

async function shutdown(signal) {
  logger.info({ signal }, "Shutting down API server");

  server.close(async () => {
    try {
      await disconnectRedis();
    } catch (error) {
      logger.error({ err: error }, "Error while disconnecting Redis");
    }

    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
