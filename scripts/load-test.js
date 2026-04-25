const autocannon = require("autocannon");

const API_BASE_URL = (process.env.API_BASE_URL || "http://localhost:3020").replace(/\/$/, "");
const TENANT_ID = process.env.TENANT_ID || "tenant-a";
const TOKEN = process.env.TOKEN || "tenant-a-reader-token";
const SEARCH_QUERY = process.env.SEARCH_QUERY || "contract";
const CONNECTIONS = Number(process.env.CONNECTIONS || 50);
const DURATION_SECONDS = Number(process.env.DURATION_SECONDS || 30);
const DOCUMENT_ID = process.env.DOCUMENT_ID;

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function runAutocannon(options) {
  return new Promise((resolve, reject) => {
    const instance = autocannon(options, (err, result) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(result);
    });

    autocannon.track(instance, {
      renderProgressBar: true,
    });
  });
}

function formatNumber(value) {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return "n/a";
  }

  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }

  return String(value);
}

function printSummary(label, targetUrl, result) {
  console.log("");
  console.log(`${label} summary`);
  console.log(`Target: ${targetUrl}`);
  console.log(`Connections: ${CONNECTIONS}`);
  console.log(`Duration seconds: ${DURATION_SECONDS}`);
  console.log(`Requests/sec average: ${formatNumber(result?.requests?.average)}`);
  console.log(`Latency average: ${formatNumber(result?.latency?.average)} ms`);
  console.log(`Latency p50: ${formatNumber(result?.latency?.p50)} ms`);
  console.log(`Latency p95: ${formatNumber(result?.latency?.p95)} ms`);
  console.log(`Latency p99: ${formatNumber(result?.latency?.p99)} ms`);
  console.log(`Non-2xx responses: ${formatNumber(result?.non2xx)}`);
  console.log(`Errors: ${formatNumber(result?.errors)}`);
  console.log(`Timeouts: ${formatNumber(result?.timeouts)}`);
  console.log(`Throughput average: ${formatNumber(result?.throughput?.average)}`);
}

async function main() {
  if (!isPositiveInteger(CONNECTIONS)) {
    console.error(`Invalid CONNECTIONS value: ${process.env.CONNECTIONS || CONNECTIONS}. Expected a positive integer.`);
    process.exit(1);
  }

  if (!isPositiveInteger(DURATION_SECONDS)) {
    console.error(
      `Invalid DURATION_SECONDS value: ${process.env.DURATION_SECONDS || DURATION_SECONDS}. Expected a positive integer.`
    );
    process.exit(1);
  }

  console.log(
    "Rate limiting is active. With default TENANT_RATE_LIMIT_PER_MINUTE=100, high-concurrency tests may produce 429 responses. Raise local limits if measuring raw latency."
  );

  const searchUrl = `${API_BASE_URL}/search?q=${encodeURIComponent(
    SEARCH_QUERY
  )}&page=1&size=10`;
  const headers = {
    Authorization: `Bearer ${TOKEN}`,
    "X-Tenant-Id": TENANT_ID,
  };

  const searchResult = await runAutocannon({
    url: searchUrl,
    connections: CONNECTIONS,
    duration: DURATION_SECONDS,
    headers,
  });

  printSummary("Search", searchUrl, searchResult);

  if (DOCUMENT_ID) {
    const documentUrl = `${API_BASE_URL}/documents/${encodeURIComponent(DOCUMENT_ID)}`;
    const documentResult = await runAutocannon({
      url: documentUrl,
      connections: CONNECTIONS,
      duration: DURATION_SECONDS,
      headers,
    });

    printSummary("Document GET", documentUrl, documentResult);
  }

  console.log(
    "Local results demonstrate baseline behavior and methodology; they do not prove production-scale 10M document performance."
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
