# Testing Strategy

This document describes how to verify the Distributed Document Search Service locally today and how to extend that verification to production-like scale later.

The prototype is a Node.js + Elasticsearch + Redis multi-tenant document search service with:

- Express REST API
- Elasticsearch full-text search
- Redis caching
- Redis rate limiting
- tenant-specific indexes (`documents-{tenantId}`)
- static bearer-token auth
- reader/writer roles
- state-based indexing
- soft delete
- search validation and injection prevention
- pino structured logs
- requestId / `X-Request-Id`
- Prometheus metrics at `GET /metrics`
- Docker Compose local setup
- seed script
- autocannon load-test script

## 1. Local Functional Testing

Use Docker Compose to verify the application wiring and the main API behaviors.

### Start the stack

```bash
docker compose up --build
```

### Health check

`GET /health` is public and should return healthy once Elasticsearch and Redis are up.

```bash
curl -i http://localhost:3020/health
```

Expected:
- `200 OK`
- JSON response
- `X-Request-Id` header present
- `status: healthy` when dependencies are available

### Metrics check

`GET /metrics` is public and should return Prometheus text format.

```bash
curl -i http://localhost:3020/metrics
```

Expected:
- `200 OK`
- Prometheus-formatted text
- no auth required
- no tenant header required

### Create, search, fetch, delete

Writer create:

```bash
curl -i -X POST http://localhost:3020/documents \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer tenant-a-writer-token" \
  -H "X-Tenant-Id: tenant-a" \
  -H "X-Request-Id: test-create-001" \
  -d '{
    "title": "Functional Test Document",
    "content": "This document verifies create, search, get, and delete."
  }'
```

Expected:
- `201 Created`
- `X-Request-Id` preserved
- response contains `id`
- response contains `status: INDEXED`

Search:

```bash
curl -i "http://localhost:3020/search?q=functional&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Fetch document:

```bash
curl -i "http://localhost:3020/documents/<id>" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Soft delete:

```bash
curl -i -X DELETE "http://localhost:3020/documents/<id>" \
  -H "Authorization: Bearer tenant-a-writer-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- `200 OK`
- `status: SOFT_DELETED`

After delete, the document should no longer be returned by `GET /documents/:id` or `GET /search`.

### Role checks

Reader cannot create:

```bash
curl -i -X POST http://localhost:3020/documents \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a" \
  -d '{"title":"Should Fail","content":"reader cannot create"}'
```

Expected:
- `403 Forbidden`

Writer can create and delete, reader can search and fetch.

### Tenant mismatch

A token for one tenant must not be accepted for another tenant.

```bash
curl -i "http://localhost:3020/search?q=contract&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-b"
```

Expected:
- `403 Forbidden` or the project’s configured authorization error for tenant mismatch

### Invalid search inputs

Missing `q`:

```bash
curl -i "http://localhost:3020/search?page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Empty `q`:

```bash
curl -i "http://localhost:3020/search?q=&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Repeated parameters:

```bash
curl -i "http://localhost:3020/search?q=test&q=again&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- `400 VALIDATION_ERROR`

## 2. Local Data Seeding

Use the seed script to create repeatable demo documents for both tenants.

```bash
npm run seed
```

What it does:
- creates documents for `tenant-a`
- creates documents for `tenant-b`
- uses the real protected HTTP API path
- is non-destructive
- may create duplicates if run more than once, which is acceptable for a demo

Useful searches after seed:
- `contract`
- `security`
- `architecture`
- `vendor`
- `launch`
- `support`

Example:

```bash
curl -i "http://localhost:3020/search?q=contract&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

## 3. Local Cache Testing

This prototype caches search responses and document GET responses in Redis.

### Search cache

First request should be a miss:

```bash
curl -i "http://localhost:3020/search?q=contract&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Second equivalent request should be a hit:

```bash
curl -i "http://localhost:3020/search?q=contract&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- first response: `X-Cache: MISS`
- second response: `X-Cache: HIT`

Normalized queries should share a cache key. For example, whitespace-only differences should not produce different search results or separate cache entries.

### Document cache

First document fetch should be a miss:

```bash
curl -i "http://localhost:3020/documents/<id>" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Second fetch should be a hit:

```bash
curl -i "http://localhost:3020/documents/<id>" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- first response: `X-Cache: MISS`
- second response: `X-Cache: HIT`

### Cache invalidation after delete

After `DELETE /documents/:id`, verify the document cache is invalidated and the document is no longer returned.

### Redis CLI checks

Inspect key patterns:

```bash
docker compose exec redis redis-cli keys 'search:*'
docker compose exec redis redis-cli keys 'document:*'
docker compose exec redis redis-cli keys 'rate:*'
```

Expected:
- keys are tenant-aware
- no cross-tenant leakage
- cache keys are namespaced by purpose and tenant

## 4. Local Rate Limit Testing

The prototype uses Redis-backed rate limiting.

Default limits:
- tenant limit: `100` requests/minute
- document limit: `30` requests/minute/document

### Temporarily lower limits locally

For quick abuse-protection testing, set lower limits in `.env` or export overrides before restart:

```bash
TENANT_RATE_LIMIT_PER_MINUTE=5
DOCUMENT_RATE_LIMIT_PER_MINUTE=2
docker compose up --build
```

Or edit `.env`, then restart the stack.

### Trigger 429 responses

Send enough requests in a short burst:

```bash
for i in $(seq 1 20); do
  curl -s -o /dev/null -w "%{http_code}\n" \
    "http://localhost:3020/search?q=contract&page=1&size=10" \
    -H "Authorization: Bearer tenant-a-reader-token" \
    -H "X-Tenant-Id: tenant-a"
done
```

Expected:
- once the configured threshold is exceeded, responses should become `429 RATE_LIMITED`

### Verify metric increments

```bash
curl -s http://localhost:3020/metrics | grep rate_limited_total
```

Expected:
- `rate_limited_total` increases after rate-limited requests

### Redis outage behavior

The rate limiter is expected to fail open during a Redis outage so the API remains available rather than crashing. That preserves service continuity at the cost of temporary abuse protection.

## 5. Local Search Safety Testing

Search input is validated and normalized before reaching Elasticsearch.

### Missing q

```bash
curl -i "http://localhost:3020/search?page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- `400 VALIDATION_ERROR`

### Empty q

```bash
curl -i "http://localhost:3020/search?q=&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- `400 VALIDATION_ERROR`

### q longer than 200 characters

```bash
LONG_Q="$(printf 'a%.0s' $(seq 1 201))"
curl -i "http://localhost:3020/search?q=${LONG_Q}&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- `400 VALIDATION_ERROR`

### Invalid page

```bash
curl -i "http://localhost:3020/search?q=test&page=0&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- `400 VALIDATION_ERROR`

### Invalid size

```bash
curl -i "http://localhost:3020/search?q=test&page=1&size=0" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- `400 VALIDATION_ERROR`

### Repeated parameters

```bash
curl -i "http://localhost:3020/search?q=test&q=again&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- `400 VALIDATION_ERROR`

### Injection-safe handling

Test Lucene-like input:

```bash
curl -i "http://localhost:3020/search?q=title:(foo%20OR%20bar)%20AND%20content:*&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
```

Expected:
- query is treated as safe user input
- no raw `query_string` search is used
- request should return either valid results or a controlled validation/error response, not a parser crash

## 6. Local Observability Testing

### Structured logs

The API logs are JSON structured and should include `requestId`.

Trigger a request with a known request id:

```bash
curl -i "http://localhost:3020/search?q=logcheck&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a" \
  -H "X-Request-Id: test-log-001"
```

Then inspect logs:

```bash
docker compose logs --tail=500 | grep 'test-log-001'
```

Expected:
- `requestId` appears
- `Authorization` headers do not appear
- bearer tokens do not appear
- document content does not appear

Useful safety scans:

```bash
docker compose logs --tail=500 | grep -i 'Authorization:'
docker compose logs --tail=500 | grep 'tenant-a-reader-token'
docker compose logs --tail=500 | grep 'tenant-a-writer-token'
docker compose logs --tail=500 | grep 'writer can create and this document can be retrieved'
```

Expected:
- no matches

### Metrics

Expected metric families:

- `http_requests_total`
- `http_request_duration_seconds`
- `cache_hits_total`
- `cache_misses_total`
- `rate_limited_total`
- `documents_indexed_total`
- `documents_deleted_total`
- `search_requests_total`
- `search_duration_seconds`

Check them directly:

```bash
curl -s http://localhost:3020/metrics | grep -E \
  "http_requests_total|http_request_duration_seconds|cache_hits_total|cache_misses_total|rate_limited_total|documents_indexed_total|documents_deleted_total|search_requests_total|search_duration_seconds"
```

Label safety checks:
- no raw query text as a metric label
- no document IDs as metric labels
- no request IDs as metric labels
- no bearer tokens
- no Redis cache keys
- no full URLs
- route labels should remain low-cardinality

Example forbidden-label scan:

```bash
curl -s http://localhost:3020/metrics | grep -E 'requestId|request_id|token|authorization|cache_key|query=|q='
```

Expected:
- no matches

## 7. Local Load Testing

Use the bundled autocannon script for a quick concurrency check.

```bash
npm run load-test
```

By default it:
- targets `GET /search`
- sends `Authorization` and `X-Tenant-Id`
- uses `tenant-a` and `tenant-a-reader-token`
- reports requests/sec, latency, non-2xx responses, errors, timeouts, and throughput

Optional document GET test:

```bash
DOCUMENT_ID=<id> npm run load-test
```

Configurable environment variables:
- `API_BASE_URL`
- `TENANT_ID`
- `TOKEN`
- `SEARCH_QUERY`
- `CONNECTIONS`
- `DURATION_SECONDS`
- `DOCUMENT_ID`

### Load-test rate-limit note

`429` responses are expected under the default rate limits because `autocannon` can exceed `100` requests/minute very quickly, even with low `CONNECTIONS`.

For raw latency measurement:
- temporarily raise `TENANT_RATE_LIMIT_PER_MINUTE`
- temporarily raise `DOCUMENT_RATE_LIMIT_PER_MINUTE`

For abuse-protection testing:
- keep the limits low or at default
- observe `RATE_LIMITED` responses and `rate_limited_total`

Local load tests demonstrate baseline behavior and methodology. They do not prove production-scale throughput.

## 8. Failure and Resilience Testing Locally

You can manually test dependency outages and recovery using Docker Compose.

### Redis outage

```bash
docker compose stop redis
curl -i http://localhost:3020/health
curl -i "http://localhost:3020/search?q=contract&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
docker compose start redis
```

What to observe:
- `/health` should reflect degraded dependency status
- the API process should not crash
- cache/rate-limit behavior should degrade gracefully
- recovery should work after Redis restarts

### Elasticsearch outage

```bash
docker compose stop elasticsearch
curl -i http://localhost:3020/health
curl -i "http://localhost:3020/search?q=contract&page=1&size=10" \
  -H "Authorization: Bearer tenant-a-reader-token" \
  -H "X-Tenant-Id: tenant-a"
docker compose start elasticsearch
```

What to observe:
- `/health` should report degraded dependency status
- search and document operations should return controlled dependency errors
- the API process should remain up
- recovery should work after Elasticsearch restarts

### Recovery verification

After restarting dependencies:
- wait for health to return to normal
- rerun search and document GET/POST checks
- confirm logs show recovery and normal request processing

## 9. Suggested Automated Testing Frameworks

For future automated coverage, these are practical choices:

- `Jest` or `Vitest`:
  - unit tests for validation, normalization, cache key helpers, and auth rules
- `Supertest`:
  - Express API integration tests without running a browser
- `Testcontainers`:
  - real Redis and Elasticsearch integration tests in disposable containers
- `autocannon`:
  - local load testing and quick regression throughput checks
- `k6`:
  - scenario-based performance tests and threshold assertions
- `Artillery`:
  - alternative load testing when a simple YAML-driven workflow is preferred
- `Pact` or OpenAPI contract tests:
  - if external clients depend on stable API contracts
- `ESLint` and `Prettier`:
  - static checks and formatting if you want CI enforcement

## 10. CI Testing Strategy

A practical CI pipeline for this repo would look like:

1. `npm ci`
2. lint/static checks, if configured
3. `node --check` for scripts
4. unit tests
5. integration tests with Docker services
6. API smoke tests
7. metrics endpoint smoke test
8. forbidden-pattern scans
9. Docker image build
10. short load-test smoke check, if appropriate

Examples of forbidden-pattern scans:
- `query_string`
- token logging
- tracing dependencies
- full URL logging in metric labels
- request ID leakage into metrics

A CI run should confirm:
- application boots
- `/health` is public
- `/metrics` is public
- auth rules work
- tenant isolation works
- search validation works
- no unsafe logging or metric labels appear

## 11. 100x Growth Testing Strategy

Local smoke tests are not enough for 100x growth. For production-like scale, testing must be done against a larger dataset and a deployment that resembles production.

### Dataset scale testing

- generate millions of synthetic documents
- spread documents across multiple tenants
- include small, medium, and large tenant profiles
- use realistic document sizes and metadata
- use realistic query distributions
- include both hot and cold query patterns

### Indexing throughput testing

- test bulk indexing
- measure ingestion throughput and lag
- include async ingestion pipeline behavior in the production design
- verify failure handling, retries, and dead-letter queue paths
- measure the effect of refresh interval tuning
- test reindexing and alias-based cutovers

### Search performance testing

- measure p50, p95, and p99 latency
- measure throughput under sustained search load
- validate relevance sanity checks
- track cache hit ratio
- compare hot vs cold queries
- compare large tenant vs small tenant behavior
- verify tenant-specific indexes behave as expected

### Concurrency testing

- target 1000+ concurrent searches/sec in production-like benchmarking
- run ramp-up and ramp-down tests
- run long soak tests
- run spike tests
- run noisy-neighbor tests across tenants

### Cache scaling tests

- apply Redis memory pressure
- observe hot-key behavior
- verify TTL behavior
- test cache eviction behavior
- test Redis Cluster or managed Redis behavior
- confirm cache separation by tenant

### Rate-limit scaling tests

- test tenant-level fairness
- test document hot-spot protection
- simulate abusive traffic
- verify distributed limiter correctness across multiple API replicas

### Resilience tests

- Redis node failure
- Elasticsearch node failure
- API replica failure
- network latency injection
- dependency timeout testing
- recovery and rejoin behavior

### Multi-tenancy tests

- cross-tenant isolation
- tenant-specific index routing
- no cache leakage
- no metric leakage of sensitive tenant data
- no log leakage of tokens or document content

### Observability tests

- metric cardinality checks
- dashboard validation
- alert firing validation
- log sampling and retention validation
- future tracing validation in production

### SLA/SLO validation

- validate search latency SLOs, such as p95 under 500ms for the target search class
- validate availability targets
- track error budgets
- confirm sustained performance under load

## 12. 100x Testing Tools and Frameworks

Recommended tools for production-scale validation:

- `k6`:
  - distributed and scenario-based performance tests
- `Gatling` or `Locust`:
  - richer load profiles and traffic shaping
- `Elasticsearch Rally`:
  - Elasticsearch-specific benchmark testing
- `JMeter`:
  - useful if a team already standardizes on it
- `Testcontainers`:
  - real Redis and Elasticsearch integration tests
- `Chaos Mesh`, `LitmusChaos`, or `Gremlin`:
  - chaos and failure-injection testing
- `Prometheus` and `Grafana`:
  - metrics collection and dashboards
- `OpenTelemetry` plus `Jaeger` or `Tempo`:
  - production tracing only
- `Faker` or custom generators:
  - synthetic dataset generation
- Elasticsearch snapshots and restore:
  - repeatable benchmark and recovery datasets

## 13. Manual 100x Test Plan Example

A phased plan is the safest way to validate scale without jumping straight to a huge environment.

### Phase A: Baseline local
- seed a small dataset
- run smoke tests
- run `autocannon`

### Phase B: Medium dataset
- 100k to 1M documents
- around 10 tenants
- measure indexing and search

### Phase C: Large dataset
- 10M+ documents
- mixed tenant sizes
- realistic query patterns
- measure p95 and p99

### Phase D: Sustained load
- 30 to 60 minute soak test
- 1000+ searches/sec target
- monitor errors, latency, CPU, memory, Elasticsearch heap, and Redis memory

### Phase E: Failure injection
- kill a Redis node
- kill an Elasticsearch node
- restart API replicas
- inject network latency
- verify graceful degradation and recovery

### Phase F: Production readiness gate
- pass/fail criteria are explicit
- p95 under target for the relevant search class
- acceptable error rate
- no tenant leakage
- no high-cardinality metrics
- no token or log leakage
- recovery within the target RTO

## 14. Pass/Fail Criteria

### Local prototype pass criteria
- `/health` returns healthy with dependencies up
- `npm run seed` creates demo documents
- tenant isolation is verified
- cache `MISS` and `HIT` behavior works
- `/metrics` is exposed and readable
- logs are safe
- `npm run load-test` completes

### Local prototype fail criteria
- stack cannot start
- `/health` is unavailable
- `/metrics` requires auth
- tenant mismatch is accepted
- reader can create or delete
- cache behavior is incorrect
- invalid search input is accepted
- logs leak tokens or document content

### Production-scale pass criteria
- search p95 is under target
- p99 remains bounded
- error rate stays below threshold
- no cross-tenant leakage
- cache hit ratio meets expectation
- indexing lag stays within bounds
- failover works
- alerts fire correctly
- recovery procedures work as intended

## 15. Honesty and Limitations

Local testing validates correctness and baseline behavior. It does not prove 10M-document scale or production-grade capacity.

100x testing requires:

- production-like infrastructure
- synthetic datasets at scale
- distributed load generators
- dashboards and alerting
- failure injection
- repeated recovery drills

The prototype already includes useful hooks for that work:

- Docker Compose setup
- seed script
- load-test script
- structured logs
- request IDs
- Prometheus metrics
- tenant-aware indexing and caching
