const API_BASE_URL = (process.env.API_BASE_URL || "http://localhost:3020").replace(/\/$/, "");

const seeds = [
  {
    tenantId: "tenant-a",
    token: "tenant-a-writer-token",
    documents: [
      {
        title: "Contract Renewal Policy",
        content:
          "The contract renewal process begins 60 days before expiry and requires legal review before approval.",
        metadata: {
          department: "legal",
          category: "contracts",
          seeded: true,
        },
      },
      {
        title: "Security Incident Runbook",
        content:
          "Security incident response includes detection, escalation, containment, recovery, and post-incident review steps.",
        metadata: {
          department: "security",
          category: "incident-response",
          seeded: true,
        },
      },
      {
        title: "Enterprise Search Architecture",
        content:
          "The platform uses distributed search, Redis caching, rate limiting, and tenant isolation for scalable document retrieval.",
        metadata: {
          department: "platform",
          category: "architecture",
          seeded: true,
        },
      },
    ],
  },
  {
    tenantId: "tenant-b",
    token: "tenant-b-writer-token",
    documents: [
      {
        title: "Customer Support Playbook",
        content:
          "The support workflow defines escalation paths, response targets, and customer communication practices.",
        metadata: {
          department: "support",
          category: "operations",
          seeded: true,
        },
      },
      {
        title: "Product Launch Checklist",
        content:
          "Launch readiness requires product review, approval tracking, customer communication, and rollback planning.",
        metadata: {
          department: "product",
          category: "launch",
          seeded: true,
        },
      },
      {
        title: "Vendor Risk Assessment",
        content:
          "Vendor risk assessment covers compliance review, procurement risk tracking, and renewal approvals.",
        metadata: {
          department: "compliance",
          category: "vendor-risk",
          seeded: true,
        },
      },
    ],
  },
];

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function createDocument(seedItem) {
  const response = await fetch(`${API_BASE_URL}/documents`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${seedItem.token}`,
      "X-Tenant-Id": seedItem.tenantId,
    },
    body: JSON.stringify({
      title: seedItem.title,
      content: seedItem.content,
      metadata: seedItem.metadata,
    }),
  });

  const responseText = await response.text();
  const responseJson = responseText ? safeJsonParse(responseText) : null;

  if (!response.ok) {
    const message =
      (responseJson && (responseJson.message || responseJson.error)) ||
      responseText ||
      `HTTP ${response.status}`;
    throw new Error(
      `POST /documents failed for ${seedItem.tenantId} / ${seedItem.title}: ${response.status} ${message}`
    );
  }

  return responseJson || {};
}

async function main() {
  console.log(`Seeding demo documents into ${API_BASE_URL}`);

  const createdIdsByTenant = {
    "tenant-a": [],
    "tenant-b": [],
  };

  let totalAttempted = 0;
  let totalCreated = 0;
  let totalFailed = 0;

  for (const tenantSeed of seeds) {
    for (const document of tenantSeed.documents) {
      totalAttempted += 1;

      try {
        const created = await createDocument({
          tenantId: tenantSeed.tenantId,
          token: tenantSeed.token,
          ...document,
        });

        const createdId = created && created.id ? created.id : "unknown-id";
        const status = created && created.status ? created.status : "unknown-status";

        createdIdsByTenant[tenantSeed.tenantId].push(createdId);
        totalCreated += 1;

        console.log(
          `[${tenantSeed.tenantId}] created ${document.title} -> ${createdId} (${status})`
        );
      } catch (error) {
        totalFailed += 1;
        console.error(
          `[${tenantSeed.tenantId}] failed ${document.title}: ${error.message}`
        );
      }
    }
  }

  console.log("");
  console.log(`Seed complete: ${totalCreated} created, ${totalFailed} failed.`);
  console.log("");
  console.log(`Total attempted: ${totalAttempted}`);
  console.log(`Total created: ${totalCreated}`);
  console.log(`Total failed: ${totalFailed}`);
  console.log("");
  console.log("Created IDs by tenant:");
  console.log(`tenant-a: ${createdIdsByTenant["tenant-a"].join(", ") || "(none)"}`);
  console.log(`tenant-b: ${createdIdsByTenant["tenant-b"].join(", ") || "(none)"}`);
  console.log("");
  console.log("Example searches:");
  console.log(
    `curl "${API_BASE_URL}/search?q=contract&page=1&size=10" \\`
  );
  console.log('  -H "Authorization: Bearer tenant-a-reader-token" \\');
  console.log('  -H "X-Tenant-Id: tenant-a"');
  console.log("");
  console.log(
    `curl "${API_BASE_URL}/search?q=contract&page=1&size=10" \\`
  );
  console.log('  -H "Authorization: Bearer tenant-b-reader-token" \\');
  console.log('  -H "X-Tenant-Id: tenant-b"');

  if (totalFailed > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
