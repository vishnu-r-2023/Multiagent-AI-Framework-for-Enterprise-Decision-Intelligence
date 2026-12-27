import test from "node:test";
import assert from "node:assert/strict";
import { runAiOrchestration } from "../src/ai/orchestratorAgent.js";
import { createFinalAnswer, parseFinalAnswer } from "../src/ai/ollamaClient.js";
import { getEmployeeStatistics, getFinanceSummary, getMarketingSummary, getOperationsSummary, lookupEmployeeRecord } from "../src/ai/tools/analyticsTools.js";
import { assessCrossDomainPriorities, validateRiskEvidence } from "../src/ai/tools/analyticsTools.js";
import { NormalizedDatasetRecord } from "../src/models/NormalizedDatasetRecord.js";
import { runDataAnalystAgent } from "../src/ai/agents/specialistAgents.js";
import { runExecutiveAgent } from "../src/ai/agents/executiveAgent.js";

const context = {
  hasDataset: true,
  dataset: { id: "active-test", fileName: "active.xlsx", recordCount: 8, source: "test" },
  employees: [
    { employeeId: "E1", department: "Sales", performanceRating: 3, jobSatisfaction: 3, attrition: true, snapshotDate: "2026-01-01" },
    { employeeId: "E2", department: "Sales", performanceRating: 3.5, jobSatisfaction: 3.2, attrition: false, snapshotDate: "2026-01-01" },
    { employeeId: "E3", department: "Engineering", performanceRating: 4.5, jobSatisfaction: 4.2, attrition: false, snapshotDate: "2026-01-01" },
    { employeeId: "E4", department: "Marketing", performanceRating: 4, jobSatisfaction: 4, attrition: true, snapshotDate: "2026-01-01" },
  ],
  salesRecords: [
    { salesDate: "2026-01-01", department: "Sales", region: "South", revenue: 120, target: 100 },
    { salesDate: "2026-01-01", department: "Engineering", region: "North", revenue: 90, target: 100 },
    { salesDate: "2026-01-01", department: "Marketing", region: "East", revenue: 80, target: 100 },
  ],
  financeRecords: [
    { financeDate: "2026-01-01", department: "Sales", revenue: 120, expenses: 40, netProfit: 80 },
    { financeDate: "2026-01-01", department: "Engineering", revenue: 90, expenses: 50, netProfit: 40 },
  ],
  marketingRecords: [
    { marketingDate: "2026-01-01", campaign: "Spring", spend: 10, revenue: 30, conversions: 3 },
  ],
  operationsRecords: [],
};

const run = (message, history = [], extra = {}) => runAiOrchestration(
  { userId: "user-1", message, history },
  { getActiveDatasetContext: async () => context, getOllamaStatus: async () => ({ status: "offline", provider: "ollama", model: "test-model" }), ...extra },
);

test("answers a simple KPI lookup from deterministic HR analytics", async () => {
  const result = await run("What is the average employee performance rating?");
  assert.match(result.answer, /3\.75/);
  assert.ok(result.metadata.specialistResults.some((finding) => finding.agent === "HR Agent"));
});

test("answers department rankings with calculated group results", async () => {
  const result = await run("Which department has the highest attrition?");
  assert.match(result.answer, /Marketing/);
  assert.match(result.answer, /100/);
});

test("executes a cross-domain comparison with HR and Sales evidence", async () => {
  const result = await run("Compare sales and employee performance.");
  assert.ok(result.metadata.specialistResults.some((finding) => finding.agent === "HR Agent"));
  assert.ok(result.metadata.specialistResults.some((finding) => finding.agent === "Sales Agent"));
  assert.match(result.answer, /correlation/i);
});

test("decomposes and executes multiple analytical tasks", async () => {
  const result = await run("What are total finance expenses, and which sales region generated the highest revenue?");
  assert.equal(result.metadata.queryPlan.tasks.length, 2);
  assert.match(result.answer, /total finance expenses/i);
  assert.match(result.answer, /sales region/i);
  assert.ok(result.metadata.specialistResults.some((finding) => finding.task?.includes("finance expenses")));
  assert.ok(result.metadata.specialistResults.some((finding) => finding.task?.includes("sales region")));
});

test("uses prior conversation to resolve and retain follow-up context", async () => {
  const history = [
    { type: "question", message: "Which region generated the highest sales revenue?" },
    { type: "response", payload: { answer: "South region generated the highest sales revenue." } },
  ];
  let llmInput;
  const result = await run("Show it again", history, {
    getOllamaStatus: async () => ({ status: "online", provider: "ollama", model: "test-model" }),
    createFinalAnswer: async (input) => { llmInput = input; return { answer: input.verifiedAnswer, status: "completed" }; },
  });
  assert.equal(llmInput.message, "Show it again");
  assert.equal(llmInput.history.length, 2);
  assert.match(result.answer, /South/);
});

test("reports a missing requested field instead of substituting another metric", async () => {
  const result = await run("Which marketing channel generated the highest revenue?");
  assert.match(result.answer, /channel|field|does not contain/i);
  assert.match(result.answer, /not present|does not contain|can't determine|cannot/i);
});

test("reports unsupported analytical requests explicitly", async () => {
  const result = await run("What is the average customer lifetime value?");
  assert.match(result.answer, /customer lifetime value/i);
  assert.match(result.answer, /can't determine|cannot|unsupported/i);
});

test("falls back to the verified deterministic answer when LLM generation fails", async () => {
  const result = await run("What are total finance expenses?", [], {
    getOllamaStatus: async () => ({ status: "online", provider: "ollama", model: "test-model" }),
    createFinalAnswer: async () => { throw new Error("test model failure"); },
  });
  assert.match(result.answer, /total expenses/i);
  assert.equal(result.metadata.responseGeneration.status, "failed");
  assert.match(result.metadata.responseGeneration.reason, /test model failure/);
});

test("rejects a generated answer that introduces an unverified metric", async () => {
  const result = await run("What are total finance expenses?", [], {
    getOllamaStatus: async () => ({ status: "online", provider: "ollama", model: "test-model" }),
    createFinalAnswer: async () => ({ answer: "Total expenses are $999.", status: "completed", model: "test-model" }),
  });
  assert.match(result.answer, /\$90/);
  assert.equal(result.metadata.responseGeneration.status, "rejected");
  assert.match(result.metadata.responseGeneration.reason, /unverified numeric value/);
});

test("successful end-to-end orchestration returns an answer, not an execution plan", async () => {
  let received;
  const result = await run("What are total finance expenses?", [], {
    getOllamaStatus: async () => ({ status: "online", provider: "ollama", model: "test-model" }),
    createFinalAnswer: async (input) => {
      received = input;
      return { answer: input.verifiedAnswer, status: "completed", model: "test-model" };
    },
  });
  assert.equal(received.message, "What are total finance expenses?");
  assert.equal(received.dataset.id, "active-test");
  assert.ok(received.schema.some((column) => column.startsWith("financeRecords.")));
  assert.ok(received.findings.some((finding) => finding.agent === "Finance Agent"));
  assert.match(result.answer, /total expenses/i);
  assert.doesNotMatch(result.answer, /execution plan|please provide the business question/i);
  assert.equal(result.metadata.responseGeneration.status, "completed");
});

test("Ollama final-answer request includes question, history, schema, and findings safely", async () => {
  const previousFetch = globalThis.fetch;
  const previousConfig = Object.fromEntries(["AI_PROVIDER", "OLLAMA_BASE_URL", "OLLAMA_MODEL", "OLLAMA_TIMEOUT_MS"].map((key) => [key, process.env[key]]));
  let requestBody;
  process.env.AI_PROVIDER = "ollama";
  process.env.OLLAMA_BASE_URL = "http://ollama.test";
  process.env.OLLAMA_MODEL = "test-model";
  process.env.OLLAMA_TIMEOUT_MS = "1000";
  globalThis.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return { ok: true, json: async () => ({ response: "The verified result is 12." }) };
  };
  try {
    const result = await createFinalAnswer({
      message: "How many leads were generated?",
      history: [{ type: "question", message: "What happened last quarter?" }, { type: "response", payload: { answer: "Twelve leads.", metadata: { secret: "do-not-send" } } }],
      dataset: { id: "active-test", fileName: "active.xlsx" },
      schema: ["marketingRecords.leads"],
      findings: [{ agent: "Marketing Agent", findings: ["12 leads were generated."], data: { rawRows: ["do-not-send"] } }],
      verifiedAnswer: "12 leads were generated.",
    });
    assert.equal(result.status, "completed");
    assert.equal(requestBody.model, "test-model");
    assert.match(requestBody.prompt, /How many leads were generated\?/);
    assert.match(requestBody.prompt, /What happened last quarter\?/);
    assert.match(requestBody.prompt, /marketingRecords\.leads/);
    assert.match(requestBody.prompt, /12 leads were generated/);
    assert.doesNotMatch(requestBody.prompt, /do-not-send|rawRows/);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousConfig)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("retrieves a matching employee through the employee lookup operation", async () => {
  let searchedId;
  const result = await run("Tell me about employee E00567", [], {
    lookupEmployeeRecord: async (_userId, activeContext, employeeId) => {
      searchedId = employeeId;
      assert.equal(activeContext.dataset.id, "active-test");
      return { status: "found", employeeId, datasetId: activeContext.dataset.id, asOfPeriod: "2026-01-01", department: "Sales", region: "West", jobRole: "Account Manager", performanceRating: 4.2, jobSatisfaction: 4, monthlyIncome: 6200, attritionStatus: false, missingAttributes: [], hrHistory: [] };
    },
  });
  assert.equal(searchedId, "E00567");
  assert.match(result.answer, /Employee E00567/);
  assert.match(result.answer, /Account Manager/);
  assert.equal(result.metadata.actualAgents.find((agent) => agent.agent === "HR Agent").status, "completed");
});

test("employee lookup distinguishes missing records and missing optional attributes", async () => {
  const missing = await run("Tell me about employee E99999", [], { lookupEmployeeRecord: async () => ({ status: "not_found", employeeId: "E99999" }) });
  assert.match(missing.answer, /not found in the active dataset/i);
  const partial = await run("Tell me about employee E00567", [], { lookupEmployeeRecord: async () => ({ status: "found", employeeId: "E00567", missingAttributes: ["jobRole", "performanceRating"] }) });
  assert.match(partial.answer, /does not include: jobRole, performanceRating/i);
});

test("normalized employee lookup scopes both employee and HR queries to owner and active dataset", async () => {
  const originalFindOne = NormalizedDatasetRecord.findOne;
  const originalFind = NormalizedDatasetRecord.find;
  let masterQuery;
  let monthlyQuery;
  NormalizedDatasetRecord.findOne = (query) => {
    masterQuery = query;
    return { select: () => ({ lean: async () => ({ record: { EmployeeID: "E00567", AnnualSalaryINR: 1200000 } }) }) };
  };
  NormalizedDatasetRecord.find = (query) => {
    monthlyQuery = query;
    return { sort: () => ({ limit: () => ({ select: () => ({ lean: async () => [{ period: new Date("2026-10-01"), record: { Period: "2026-10-01", EmployeeID: "E00567", Department: "Finance", AttritionThisMonth: false, ActiveAtMonthEnd: true } }] }) }) }) };
  };
  try {
    const result = await lookupEmployeeRecord("user-1", { hasDataset: true, dataset: { id: "active-test", schemaType: "normalized-enterprise-v1" } }, "E00567");
    assert.equal(masterQuery.ownerUserId, "user-1");
    assert.equal(masterQuery.datasetId, "active-test");
    assert.equal(masterQuery.recordKey, "E00567");
    assert.equal(monthlyQuery.datasetId, "active-test");
    assert.equal(result.department, "Finance");
    assert.equal(result.monthlyIncome, 100000);
    assert.ok(result.missingAttributes.includes("performanceRating"));
  } finally {
    NormalizedDatasetRecord.findOne = originalFindOne;
    NormalizedDatasetRecord.find = originalFind;
  }
});

test("executive summary uses deterministic metrics from each available domain", async () => {
  const allDomains = {
    ...context,
    dataset: { ...context.dataset, schemaType: "normalized-enterprise-v1", currencyCode: "INR" },
    operationsRecords: [{ operationsDate: "2026-01-01", department: "Plant A", utilizationPct: 82, defectRatePct: 2, onTimeDeliveryPct: 95, downtimeMinutes: 20 }],
    employees: context.employees.map((employee) => ({ ...employee })),
    salesRecords: context.salesRecords.map((record) => ({ ...record })),
  };
  const result = await runAiOrchestration({ userId: "user-1", message: "Give me an executive summary of my organization." }, {
    getActiveDatasetContext: async () => allDomains,
    getOllamaStatus: async () => ({ status: "offline", provider: "ollama", model: "test-model" }),
  });
  assert.match(result.answer, /Executive Summary/);
  for (const domain of ["HR", "Sales", "Finance", "Marketing", "Operations"]) assert.match(result.answer, new RegExp(domain));
  assert.match(result.answer, /Key Metrics/);
  assert.match(result.answer, /Recommendations/);
  assert.match(result.answer, /₹/);
  assert.doesNotMatch(result.answer, /could not safely format/i);
  assert.equal(result.metadata.actualAgents.find((agent) => agent.agent === "HR Agent").status, "completed");
});

test("executive summary names missing domains without discarding available metrics", async () => {
  const partial = { ...context, operationsRecords: [], marketingRecords: [] };
  const result = await runAiOrchestration({ userId: "user-1", message: "Give me an executive summary of my organization." }, {
    getActiveDatasetContext: async () => partial,
    getOllamaStatus: async () => ({ status: "offline", provider: "ollama", model: "test-model" }),
  });
  assert.match(result.answer, /usable records for HR, Sales, Finance/i);
  assert.match(result.answer, /Marketing \(No marketing records/i);
  assert.match(result.answer, /Sales revenue/);
});

test("monthly HR analytics count distinct employees and separate attrition events from current status", () => {
  const summary = getEmployeeStatistics({
    employees: [],
    hrMonthlyRecords: [
      { Period: "2026-10-01", EmployeeID: "E1", PerformanceRating: 4, AttritionThisMonth: true, ActiveAtMonthEnd: false },
      { Period: "2026-10-01", EmployeeID: "E1", PerformanceRating: 4, AttritionThisMonth: true, ActiveAtMonthEnd: false },
      { Period: "2026-10-01", EmployeeID: "E2", PerformanceRating: 3, AttritionThisMonth: false, ActiveAtMonthEnd: true },
      { Period: "2026-09-01", EmployeeID: "E1", PerformanceRating: 3, AttritionThisMonth: false, ActiveAtMonthEnd: true },
    ],
  });
  assert.equal(summary.distinctEmployeeCount, 2);
  assert.equal(summary.monthlyAttritionEvents, 1);
  assert.equal(summary.monthlyAttritionEventRatePct, 50);
  assert.equal(summary.activeEmployeeCount, 1);
  assert.equal(summary.currentInactiveCount, 1);
  assert.match(summary.attritionDefinition, /monthly attrition events.*current inactive status/i);
});

test("finance net profit and marketing ROI use documented formulas and safe denominators", () => {
  const finance = getFinanceSummary({ financeRecords: [{ financeDate: "2026-01-01", department: "A", revenue: 100, expenses: 70, netProfit: 999 }] });
  assert.equal(finance.netProfit, 30);
  assert.equal(finance.profitMarginPct, 30);
  const marketing = getMarketingSummary({ marketingRecords: [{ marketingDate: "2026-01-01", channel: "A", spend: 20, revenue: 50, leads: 10, conversions: 2 }] });
  assert.equal(marketing.roiPct, 150);
  assert.equal(marketing.conversionRatePct, 20);
  const zeroSpend = getMarketingSummary({ marketingRecords: [{ marketingDate: "2026-01-01", channel: "A", spend: 0, revenue: 50, leads: 0, conversions: 2 }] });
  assert.equal(zeroSpend.roiPct, null);
  assert.equal(zeroSpend.conversionRatePct, null);
});

test("operations summaries retain cycle time and report missing numeric fields as unavailable", () => {
  const summary = getOperationsSummary({ operationsRecords: [
    { department: "Plant", utilizationPct: 80, defectRatePct: 2, onTimeDeliveryPct: 96, cycleTimeMinutes: 30, downtimeMinutes: 10 },
    { department: "Plant", utilizationPct: 90, defectRatePct: 4, onTimeDeliveryPct: 98, cycleTimeMinutes: 50, downtimeMinutes: 20 },
  ] });
  assert.equal(summary.averageCycleTimeMinutes, 40);
  assert.equal(summary.downtimeMinutes, 30);
  const missing = getOperationsSummary({ operationsRecords: [{ department: "Plant" }] });
  assert.equal(missing.utilizationPct, null);
  assert.equal(missing.averageCycleTimeMinutes, null);
  assert.equal(missing.downtimeMinutes, null);
});

test("malformed model output is rejected while deterministic findings remain available", async () => {
  assert.equal(parseFinalAnswer('{"answer": "verified"}').answer, "verified");
  assert.equal(parseFinalAnswer('{"answer":').status, "malformed");
  const result = await run("What are total finance expenses?", [], {
    getOllamaStatus: async () => ({ status: "online", provider: "ollama", model: "test-model" }),
    createFinalAnswer: async () => ({ answer: null, status: "malformed", reason: "invalid structured output" }),
  });
  assert.match(result.answer, /total expenses/i);
  assert.equal(result.metadata.responseGeneration.status, "malformed");
});

test("LLM timeout preserves verified deterministic findings and reports warning workflow state", async () => {
  const result = await run("What are total finance expenses?", [], {
    getOllamaStatus: async () => ({ status: "online", provider: "ollama", model: "test-model" }),
    createFinalAnswer: async () => ({ answer: null, status: "timeout", reason: "model timed out" }),
  });
  assert.match(result.answer, /total expenses/i);
  assert.equal(result.metadata.responseGeneration.status, "timeout");
  assert.equal(result.metadata.actualAgents.find((agent) => agent.agent === "Executive Insight Agent").status, "completed_with_warnings");
  assert.equal(result.metadata.actualAgents.find((agent) => agent.agent === "Operations Agent").status, "skipped");
});

const riskContext = {
  hasDataset: true,
  dataset: { id: "risk-ds", currencyCode: "INR" },
  employees: [{ employeeId: "E1", department: "Sales" }, { employeeId: "E2", department: "Operations" }],
  hrMonthlyRecords: [{ Period: "2026-09-01", Department: "Sales" }, { Period: "2026-09-01", Department: "Operations" }],
  salesRecords: [{ salesDate: "2026-09-01", department: "Marketing" }],
  financeRecords: [{ financeDate: "2026-09-01", department: "Finance" }],
  marketingRecords: [{ marketingDate: "2026-09-01", channel: "Sales" }],
  operationsRecords: [{ operationsDate: "2026-09-01", department: "Operations" }],
};

test("risk evidence preserves owning domain, typed area, source period, and metric provenance", () => {
  const priorities = assessCrossDomainPriorities(riskContext, {
    hr: {
      available: true, attritionRate: 5, averagePerformanceRating: 4, averageSatisfaction: 4,
      highestAttritionDepartment: { department: "Sales", attritionRate: 10 },
      lowestPerformanceDepartment: { department: "Operations", performanceRating: 3 },
      departments: [{ department: "Sales", satisfaction: 4 }, { department: "Operations", satisfaction: 3 }],
      observedPeriod: "2026-09-01",
    },
    sales: { available: true, byDepartment: [{ department: "Marketing", attainmentPct: 97.9 }], trend: { available: false } },
    finance: { available: true, profitMarginPct: 5, byDepartment: [{ department: "Finance", netProfit: -10, profitMarginPct: -1 }] },
    marketing: { available: true, conversionRatePct: 20, byChannel: [
      { channel: "Sales", roiPct: -10, conversionRatePct: 10 },
      { channel: "Not a source channel", roiPct: -90, conversionRatePct: 1 },
    ] },
    operations: {
      available: true, defectRatePct: 2, utilizationPct: 60,
      highestDefectDepartment: { department: "Operations", defectRatePct: 4 }, byDepartment: [
        { department: "Operations", defectRatePct: 4, utilizationPct: 40, averageCycleTimeMinutes: 20 },
      ],
    },
  });
  assert.equal(priorities.validation.valid, true);
  const findRisk = (domain, metric) => priorities.signals.find((signal) => signal.domain === domain && signal.metric === metric);
  assert.deepEqual([findRisk("HR", "Attrition rate").areaType, findRisk("HR", "Attrition rate").areaName], ["Department", "Sales"]);
  assert.deepEqual([findRisk("Sales", "Sales target attainment").areaType, findRisk("Sales", "Sales target attainment").areaName], ["Department", "Marketing"]);
  assert.deepEqual([findRisk("Finance", "Net profit").areaType, findRisk("Finance", "Net profit").areaName], ["Department", "Finance"]);
  assert.deepEqual([findRisk("Marketing", "Marketing ROI").areaType, findRisk("Marketing", "Marketing ROI").areaName], ["Channel", "Sales"]);
  assert.equal(priorities.signals.some((signal) => signal.areaName === "Not a source channel"), false);
  assert.deepEqual([findRisk("Operations", "Defect rate").areaType, findRisk("Operations", "Defect rate").areaName], ["Department", "Operations"]);
  assert.ok(priorities.signals.every((signal) => signal.period === "2026-09" && signal.evidenceSource.startsWith("Deterministic analytics:")));
  assert.ok(priorities.signals.some((signal) => signal.comparison.type === "relative_baseline" && /not a target/i.test(signal.comparison.label)));
  assert.ok(priorities.signals.some((signal) => signal.comparison.type === "threshold" && signal.comparison.value === 100));
});

test("risk schema rejects cross-domain metric and area mismatches and incompatible comparisons", () => {
  const base = {
    domain: "Marketing", areaType: "Channel", areaName: "Search", metric: "Marketing ROI", value: -4, unit: "%", period: "2026-09",
    comparison: { type: "break_even_threshold", value: 0, unit: "%", label: "ROI break-even", period: "2026-09" },
    evidenceSource: "Deterministic analytics", interpretation: "Below break-even.", classification: "threshold_breach",
  };
  assert.equal(validateRiskEvidence([base]).valid, true);
  assert.equal(validateRiskEvidence([{ ...base, domain: "Sales" }]).valid, false);
  assert.equal(validateRiskEvidence([{ ...base, areaType: "Department" }]).valid, false);
  assert.equal(validateRiskEvidence([{ ...base, comparison: { ...base.comparison, unit: "INR" } }]).valid, false);
});

test("risk signals are deduplicated and never ranked across incompatible units", () => {
  const priorities = assessCrossDomainPriorities(riskContext, {
    hr: { available: false, message: "HR query failed." },
    sales: { available: true, byDepartment: [
      { department: "Marketing", attainmentPct: 97.9 }, { department: "Marketing", attainmentPct: 97.9 },
    ], trend: { available: false } },
    finance: { available: true, profitMarginPct: null, byDepartment: [{ department: "Finance", netProfit: -10, profitMarginPct: null }] },
    marketing: { available: false, message: "No marketing rows." },
    operations: { available: false, message: "No operations rows." },
  });
  assert.equal(priorities.signals.filter((signal) => signal.domain === "Sales" && signal.areaName === "Marketing").length, 1);
  assert.equal(priorities.primaryConcern, null);
  assert.deepEqual(priorities.missingDomains.map((domain) => domain.domain), ["HR", "Marketing", "Operations"]);
});

test("failed specialist evidence stays unavailable in cross-domain risk summaries", () => {
  const result = runDataAnalystAgent({
    ...context,
    operationsRecords: [{ operationsDate: "2026-01-01", department: "Plant", utilizationPct: 50, defectRatePct: 1, onTimeDeliveryPct: 95, downtimeMinutes: 3 }],
  }, [{ agent: "Sales Agent", status: "failed", unsupportedReason: "Sales source query failed." }], "Identify the biggest business risks.");
  assert.equal(result.data.summaries.sales.available, false);
  assert.ok(result.data.priorities.missingDomains.some((entry) => entry.domain === "Sales"));
});

test("risk answer renders typed evidence deterministically and reports domain coverage warnings", async () => {
  const completeContext = {
    ...context,
    dataset: { ...context.dataset, currencyCode: "INR" },
    operationsRecords: [{ operationsDate: "2026-01-01", department: "Plant", utilizationPct: 50, defectRatePct: 1, onTimeDeliveryPct: 95, downtimeMinutes: 3 }],
  };
  let llmCalled = false;
  const complete = await runAiOrchestration({ userId: "user-1", message: "Identify the biggest business risks." }, {
    getActiveDatasetContext: async () => completeContext,
    getOllamaStatus: async () => ({ status: "online", provider: "ollama", model: "test-model" }),
    createFinalAnswer: async () => { llmCalled = true; return { answer: "mismapped table", status: "completed" }; },
  });
  assert.equal(llmCalled, false);
  assert.match(complete.answer, /Severity tier \| Domain \| Area type \| Area name \| Metric \| Value \| Comparison \| Period/);
  assert.match(complete.answer, /\| Tier 2: relative observation \| HR \| Department \| Marketing \|/);
  assert.match(complete.answer, /\| Tier 1: threshold breach \| Sales \| Department \| Marketing \| Sales target attainment/);
  assert.equal(complete.metadata.responseGeneration.status, "deterministic_structured");
  assert.equal(complete.metadata.actualAgents.find((agent) => agent.agent === "Executive Insight Agent").status, "completed");
  const partial = await runAiOrchestration({ userId: "user-1", message: "Identify the biggest business risks." }, {
    getActiveDatasetContext: async () => ({ ...context, operationsRecords: [] }),
    getOllamaStatus: async () => ({ status: "offline", provider: "ollama", model: "test-model" }),
  });
  const execAgent = partial.metadata.actualAgents.find((agent) => agent.agent === "Executive Insight Agent");
  assert.equal(execAgent.status, "completed_with_warnings");
  assert.match(execAgent.warningReason, /Operations/);
  assert.match(partial.answer, /Data limitations/);
});

test("Executive risk formatter rejects invalid evidence before building a table", () => {
  const result = runExecutiveAgent({
    message: "Identify the biggest business risks.",
    queryPlan: { task: "business prioritization" },
    findings: [{
      agent: "Data Analyst Agent",
      available: true,
      canAnswer: true,
      findings: ["bad risk"],
      data: { priorities: { available: true, signals: [{
        domain: "HR", areaType: "Channel", areaName: "Sales", metric: "Sales target attainment", value: 97, unit: "%", period: "2026-09",
      }] } },
    }],
    context: {}, aiStatus: "offline",
  });
  assert.match(result.answer, /Risk evidence could not be validated/);
  assert.doesNotMatch(result.answer, /\| Domain \| Area type/);
});

test("risk, executive summary, and department attention execute distinct question-specific workflows", async () => {
  const history = [];
  const executive = await run("Give me an executive summary of my organization.", history);
  history.push(
    { type: "question", message: "Give me an executive summary of my organization." },
    { type: "response", payload: { answer: executive.answer } },
  );
  const departmentContext = {
    ...context,
    salesRecords: context.salesRecords.map((record) => record.department === "Marketing" ? { ...record, revenue: 110 } : record),
  };
  const department = await runAiOrchestration({ userId: "user-1", message: "Which department needs the most attention?", history }, {
    getActiveDatasetContext: async () => departmentContext,
    getOllamaStatus: async () => ({ status: "offline", provider: "ollama", model: "test-model" }),
  });
  history.push(
    { type: "question", message: "Which department needs the most attention?" },
    { type: "response", payload: { answer: department.answer } },
  );
  const risk = await run("Identify the biggest business risks.", history);
  const departmentTie = await run("Which department needs the most attention?");
  const sales = await run("Analyze sales performance.");

  assert.deepEqual([
    [risk.metadata.detectedIntent, risk.metadata.queryPlan.task],
    [executive.metadata.detectedIntent, executive.metadata.queryPlan.task],
    [department.metadata.detectedIntent, department.metadata.queryPlan.task],
  ], [
    ["risk_analysis", "risk identification"],
    ["executive", "executive summary"],
    ["department_prioritization", "department prioritization"],
  ]);
  assert.match(risk.answer, /Executive assessment[\s\S]*Verified risk evidence/i);
  assert.match(risk.answer, /confirmed threshold|relative observation/i);
  assert.match(executive.answer, /Executive Summary[\s\S]*Key Metrics[\s\S]*Key Findings/);
  assert.match(executive.answer, /HR\s+\|/);
  assert.match(department.answer, /Department attention assessment[\s\S]*Department comparison/);
  assert.match(department.answer, /Engineering \(Sales\).*assigned sales target/i);
  assert.doesNotMatch(department.answer, /Executive Summary|Verified risk evidence/);
  for (const answer of [executive.answer, department.answer, risk.answer]) assert.doesNotMatch(answer, /Analysis of your question/);
  assert.match(departmentTie.answer, /does not establish a unique department to prioritize/i);
  assert.match(sales.answer, /total sales revenue[\s\S]*target attainment/i);
  assert.match(sales.answer, /highest sales revenue[\s\S]*lowest sales revenue/i);
  assert.equal(sales.metadata.queryPlan.task, "sales analysis");
  assert.doesNotMatch(risk.answer, /Key Metrics[\s\S]*Key Findings/);
});

test("executive-summary model receives only namespaced domain summaries and the original question", async () => {
  let modelInput;
  const result = await run("Give me an executive summary of my organization.", [], {
    getOllamaStatus: async () => ({ status: "online", provider: "ollama", model: "test-model" }),
    createFinalAnswer: async (input) => { modelInput = input; return { answer: input.verifiedAnswer, status: "completed" }; },
  });
  assert.equal(modelInput.message, "Give me an executive summary of my organization.");
  assert.equal(modelInput.findings.length, 1);
  assert.ok(modelInput.findings[0].data.summaries.hr);
  assert.ok(modelInput.findings[0].data.summaries.sales);
  assert.equal("priorities" in modelInput.findings[0].data, false);
  assert.match(result.answer, /Executive Summary/);
});

test("an unavailable optional specialist does not replace verified cross-domain risk or department results", () => {
  const risk = runExecutiveAgent({
    message: "Identify the biggest business risks.",
    queryPlan: { task: "risk identification" },
    findings: [
      { agent: "Marketing Agent", available: false, canAnswer: false, unsupportedReason: "No channel attribution field." },
      { agent: "Data Analyst Agent", available: true, canAnswer: true, findings: ["HR, Sales, Finance, and Operations summaries are available."], data: { priorities: { availableDomains: 4, signals: [], missingDomains: [{ domain: "Marketing", reason: "No supported attribution evidence." }], validation: { valid: true, errors: [] } } } },
    ],
    context: {}, aiStatus: "offline",
  });
  assert.match(risk.answer, /Verified risk evidence/);
  assert.match(risk.answer, /Marketing: No supported attribution evidence/);
  assert.doesNotMatch(risk.answer, /Unsupported Data Request/);

  const department = runExecutiveAgent({
    message: "Which department needs the most attention?",
    queryPlan: { task: "department prioritization" },
    findings: [
      { agent: "Operations Agent", available: false, canAnswer: false, unsupportedReason: "Operations source is unavailable." },
      { agent: "Data Analyst Agent", available: true, canAnswer: true, findings: ["Department comparison is available."], data: { departmentPriorities: {
        available: true,
        entries: [{ domain: "Sales", department: "Engineering", period: "2026-01", metrics: { targetAttainmentPct: 90 }, thresholdBreaches: ["assigned sales target attainment below 100%"], relativeObservations: [] }],
        thresholdBreaches: [{ domain: "Sales", department: "Engineering", period: "2026-01", metrics: { targetAttainmentPct: 90 }, thresholdBreaches: ["assigned sales target attainment below 100%"], relativeObservations: [] }],
        selectedDepartment: { domain: "Sales", department: "Engineering", period: "2026-01", metrics: { targetAttainmentPct: 90 }, thresholdBreaches: ["assigned sales target attainment below 100%"], relativeObservations: [] },
        missingDomains: [{ domain: "Operations", reason: "Operations source is unavailable." }], selectionRule: "Configured target breaches only.", limitation: null,
      } } },
    ],
    context: {}, aiStatus: "offline",
  });
  assert.match(department.answer, /Engineering \(Sales\) warrants first attention/);
  assert.match(department.answer, /Operations: Operations source is unavailable/);
  assert.doesNotMatch(department.answer, /Unsupported Data Request/);
});
