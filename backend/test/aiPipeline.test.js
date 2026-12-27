import fs from "fs";
import { fileURLToPath } from "url";
import assert from "assert";
import { buildQueryPlan, classifyOperation, detectIntent, normalizeFollowUpQuestion, runAiOrchestration, selectAgents, validateResponse } from "../src/ai/orchestratorAgent.js";
import { runDataAnalystAgent } from "../src/ai/agents/specialistAgents.js";
import { runExecutiveAgent } from "../src/ai/agents/executiveAgent.js";
import { assessCrossDomainPriorities } from "../src/ai/tools/analyticsTools.js";
import {
  analyzeHrQuestion,
  analyzeSalesQuestion,
  analyzeFinanceQuestion,
  analyzeMarketingQuestion,
  analyzeOperationsQuestion,
  calculateMonthlyTargetAchievement,
} from "../src/ai/tools/analyticsTools.js";

// Mock dataset context for testing
const mockContext = {
  hasDataset: true,
  dataset: {
    id: "test-ds-1",
    fileName: "Enterprise_Q3_Sample.xlsx",
    source: "enterprise-workbook",
    recordCount: 250,
  },
  employees: [
    { employeeId: "E001", department: "Sales", jobRole: "Sales Rep", monthlyIncome: 6000, performanceRating: 3.1, jobSatisfaction: 3.2, attrition: true, workLifeBalance: 3.0 },
    { employeeId: "E002", department: "Sales", jobRole: "Sales Rep", monthlyIncome: 6500, performanceRating: 3.3, jobSatisfaction: 3.5, attrition: true, workLifeBalance: 3.2 },
    { employeeId: "E003", department: "Engineering", jobRole: "Software Engineer", monthlyIncome: 9000, performanceRating: 4.2, jobSatisfaction: 4.1, attrition: false, workLifeBalance: 4.0 },
    { employeeId: "E004", department: "Engineering", jobRole: "Senior Engineer", monthlyIncome: 11000, performanceRating: 4.5, jobSatisfaction: 4.3, attrition: false, workLifeBalance: 3.8 },
    { employeeId: "E005", department: "Marketing", jobRole: "Marketer", monthlyIncome: 5500, performanceRating: 3.6, jobSatisfaction: 3.9, attrition: false, workLifeBalance: 3.5 },
  ],
  salesRecords: [
    { salesDate: "2026-01-15", department: "Sales", revenue: 1250000, target: 1000000, orders: 450, region: "South", productCategory: "Enterprise SaaS" },
    { salesDate: "2026-01-15", department: "Sales", revenue: 980000, target: 900000, orders: 320, region: "North", productCategory: "Hardware" },
    { salesDate: "2026-01-15", department: "Marketing", revenue: 450000, target: 500000, orders: 150, region: "East", productCategory: "Services" },
  ],
  marketingRecords: [
    { marketingDate: "2026-01-15", channel: "Search Ads", campaign: "Q3 Growth", spend: 50000, revenue: 350000, conversions: 1200 },
    { marketingDate: "2026-01-15", channel: "Social Media", campaign: "Brand Awareness", spend: 30000, revenue: 90000, conversions: 400 },
  ],
  financeRecords: [
    { financeDate: "2026-01-15", department: "Sales", revenue: 2230000, expenses: 1400000, netProfit: 830000 },
    { financeDate: "2026-01-15", department: "Engineering", revenue: 0, expenses: 950000, netProfit: -950000 },
    { financeDate: "2026-01-15", department: "Marketing", revenue: 450000, expenses: 320000, netProfit: 130000 },
  ],
  operationsRecords: [
    { operationsDate: "2026-01-15", department: "Logistics", processName: "Order Fulfillment", utilizationPct: 88.5, defectRatePct: 4.2, onTimeDeliveryPct: 94.1, downtimeMinutes: 120 },
    { operationsDate: "2026-01-15", department: "Assembly", processName: "Hardware Assembly", utilizationPct: 62.0, defectRatePct: 8.7, onTimeDeliveryPct: 82.5, downtimeMinutes: 450 },
  ],
};

async function runTests() {
  const outputLines = [];
  function log(msg) {
    console.log(msg);
    outputLines.push(msg);
  }

  log("=================================================");
  log("       PERFORMIQ AI PIPELINE VALIDATION SUITE    ");
  log("=================================================\n");

  let passed = 0;
  let total = 0;

  function test(name, fn) {
    total++;
    try {
      fn();
      log(`[PASS] Test ${total}: ${name}`);
      passed++;
    } catch (err) {
      log(`[FAIL] Test ${total}: ${name}`);
      log(`       Error: ${err.message}`);
    }
  }

  test("Intent detection routes specific HR questions to HR", () => {
    assert.strictEqual(detectIntent("Which department has the highest employee satisfaction?"), "hr");
    assert.strictEqual(detectIntent("Which region has the highest sales?"), "sales");
    assert.strictEqual(detectIntent("What are the total expenses?"), "finance");
    assert.strictEqual(detectIntent("Which campaign performed best?"), "marketing");
    assert.strictEqual(detectIntent("Which operational area has the lowest efficiency?"), "operations");
    assert.strictEqual(detectIntent("Compare sales and employee performance."), "cross_domain");
    assert.strictEqual(detectIntent("Compare HR ratings with department revenue."), "cross_domain");
    assert.strictEqual(detectIntent("How is performance?"), "ambiguous");
  });

  test("Correlation comparison matches department suffix variants", () => {
    const result = runDataAnalystAgent({
      employees: [
        { department: "Sales Department", performanceRating: 3, revenueGenerated: null },
        { department: "Marketing", performanceRating: 4, revenueGenerated: null },
        { department: "Engineering Team", performanceRating: 5, revenueGenerated: null },
      ],
      salesRecords: [
        { department: "Sales", revenue: 100, target: 100 },
        { department: "Marketing Department", revenue: 200, target: 100 },
        { department: "Engineering", revenue: 300, target: 100 },
      ],
      financeRecords: [],
      marketingRecords: [],
      operationsRecords: [],
    }, [], "Compare HR ratings with department revenue.");
    assert.strictEqual(result.data.comparison.comparedDepartments, 3);
    assert.strictEqual(result.data.comparison.correlation.available, true);
    assert.strictEqual(result.data.comparison.correlation.coefficient, 1);
  });

  test("Correlation uses HR department revenue when Sales matches are insufficient", () => {
    const result = runDataAnalystAgent({
      employees: [
        { department: "Sales", performanceRating: 3, revenueGenerated: 100 },
        { department: "Marketing", performanceRating: 4, revenueGenerated: 200 },
        { department: "Engineering", performanceRating: 5, revenueGenerated: 300 },
      ],
      salesRecords: [{ department: "Sales", revenue: 100, target: 100 }],
      financeRecords: [],
      marketingRecords: [],
      operationsRecords: [],
    }, [], "Compare HR ratings with department revenue.");
    assert.strictEqual(result.data.comparison.correlation.available, true);
    assert.strictEqual(result.data.comparison.correlation.coefficient, 1);
    assert.strictEqual(result.data.comparison.revenueSource, "HR RevenueGenerated field");
  });

  test("Correlation reports constant metrics instead of a misleading sample-size error", () => {
    const result = runDataAnalystAgent({
      employees: [
        { department: "A", performanceRating: 3, revenueGenerated: 100 },
        { department: "B", performanceRating: 4, revenueGenerated: 100 },
        { department: "C", performanceRating: 5, revenueGenerated: 100 },
      ],
      salesRecords: [{ department: "A", revenue: 100, target: 100 }],
      financeRecords: [],
      marketingRecords: [],
      operationsRecords: [],
    }, [], "Compare HR ratings with department revenue.");
    assert.strictEqual(result.data.comparison.comparedDepartments, 3);
    assert.strictEqual(result.data.comparison.correlation.available, false);
    assert.match(result.data.comparison.correlation.message, /no variation/i);
  });

  test("Agent selection respects the actual question, not generic keywords", () => {
    const selected = selectAgents("Which department has the highest employee satisfaction?", mockContext, "hr");
    assert.deepStrictEqual(selected, ["HR Agent"]);
    assert.ok(!selected.includes("Sales Agent"));
    assert.ok(!selected.includes("Finance Agent"));
  });

  test("Query plans capture task, domain, dimensions, and available columns", () => {
    const plan = buildQueryPlan("Which region generated the highest revenue in 2026?", mockContext);
    assert.strictEqual(plan.domain, "Sales");
    assert.strictEqual(plan.task, "ranking");
    assert.deepStrictEqual(plan.dimensions, ["region"]);
    assert.deepStrictEqual(plan.filters, [{ type: "date", values: ["2026"] }]);
    assert.ok(plan.relevantDatasetColumns.includes("salesRecords.region"));
  });

  test("Monthly target achievement is not confused with employee ranking", () => {
    const question = "Which month had the highest sales target achievement percentage?";
    const plan = buildQueryPlan(question, mockContext);
    assert.strictEqual(classifyOperation(question), "monthly_target_achievement");
    assert.strictEqual(plan.domain, "Sales");
    assert.strictEqual(plan.operation, "monthly_target_achievement");
    assert.strictEqual(plan.task, "aggregation");
    assert.deepStrictEqual(plan.grouping, ["month"]);
    assert.strictEqual(plan.metrics[0], "sales target achievement percentage");
    assert.match(plan.calculationMethod, /revenue.*target.*100/i);
  });

  test("Monthly achievement deduplicates repeated targets and ignores invalid denominators", () => {
    const records = [
      { salesDate: "2026-01-05", department: "Sales", revenue: 60, target: 100 },
      { salesDate: "2026-01-20", department: "Sales", revenue: 40, target: 100 },
      { salesDate: "2026-02-05", department: "Sales", revenue: 90, target: 100 },
      { salesDate: "2026-02-20", department: "Sales", revenue: 60, target: 200 },
      { salesDate: "2026-03-05", department: "Sales", revenue: 100, target: 0 },
      { salesDate: "not-a-date", department: "Sales", revenue: 100, target: 100 },
    ];
    const result = calculateMonthlyTargetAchievement(records);
    assert.deepStrictEqual(result.months.map(({ month, revenue, target, achievementPct }) => ({ month, revenue, target, achievementPct })), [
      { month: "2026-01", revenue: 100, target: 100, achievementPct: 100 },
      { month: "2026-02", revenue: 150, target: 300, achievementPct: 50 },
    ]);
    assert.strictEqual(result.highestMonth.month, "2026-01");
    assert.strictEqual(result.highestMonth.achievementPct, 100);
    assert.strictEqual(result.excludedRows, 2);
  });

  test("Monthly sales question returns the verified month instead of an employee ranking", () => {
    const question = "Which month had the highest sales target achievement percentage?";
    const salesContext = {
      ...mockContext,
      salesRecords: [
        { salesDate: "2026-01-05", department: "Sales", revenue: 60, target: 100 },
        { salesDate: "2026-01-20", department: "Sales", revenue: 40, target: 100 },
        { salesDate: "2026-02-05", department: "Sales", revenue: 90, target: 100 },
        { salesDate: "2026-02-20", department: "Sales", revenue: 60, target: 200 },
      ],
    };
    const finding = analyzeSalesQuestion(salesContext, question);
    assert.strictEqual(finding.intent, "sales_monthly_target_achievement");
    assert.strictEqual(finding.metrics.highestMonth.month, "2026-01");
    const response = runExecutiveAgent({
      message: question,
      findings: [{ agent: "Sales Agent", available: true, canAnswer: true, data: finding.metrics, findings: finding.findings }],
      context: salesContext,
      queryPlan: buildQueryPlan(question, salesContext),
      aiStatus: "offline",
    });

    test("Sales performance stays focused on Sales and does not invoke mixed-domain synthesis", () => {
      const question = "Analyze sales performance.";
      assert.strictEqual(detectIntent(question), "sales");
      const plan = buildQueryPlan(question, mockContext);
      assert.strictEqual(plan.domain, "Sales");
      assert.strictEqual(selectAgents(question, mockContext, "sales").join(","), "Sales Agent");
      const result = analyzeSalesQuestion(mockContext, question);
      assert.strictEqual(result.intent, "sales_revenue");
      assert.ok(result.findings.some((finding) => /sales revenue|target attainment/i.test(finding)));
      const response = runExecutiveAgent({
        message: question,
        findings: [{ agent: "Sales Agent", available: true, canAnswer: true, intent: result.intent, data: result.metrics, findings: result.findings }],
        context: mockContext,
        queryPlan: plan,
        aiStatus: "offline",
      });
      assert.match(response.answer, /Sales|sales/i);
      assert.doesNotMatch(response.answer, /Top Performing Employee|average employee performance|defect rate/i);
      assert.strictEqual(validateResponse({
        answer: response.answer,
        message: question,
        findings: [{ agent: "Sales Agent", available: true, canAnswer: true }],
        queryPlan: plan,
      }).valid, true);
    });

    test("Marketing lead count uses the leads field and does not substitute conversions", () => {
      const marketingContext = {
        ...mockContext,
        marketingRecords: [
          { marketingDate: "2026-01-01", channel: "Search", campaign: "A", spend: 10, revenue: 40, conversions: 3, leads: 12 },
          { marketingDate: "2026-01-02", channel: "Social", campaign: "B", spend: 20, revenue: 50, conversions: 4, leads: 8 },
        ],
      };
      const question = "How many leads were generated across all marketing records?";
      const result = analyzeMarketingQuestion(marketingContext, question);
      assert.strictEqual(result.intent, "marketing_lead_count");
      assert.strictEqual(result.metrics.leadCount, 20);
      const response = runExecutiveAgent({
        message: question,
        findings: [{ agent: "Marketing Agent", available: true, canAnswer: true, intent: result.intent, data: result.metrics, findings: result.findings }],
        context: marketingContext,
        queryPlan: buildQueryPlan(question, marketingContext),
        aiStatus: "offline",
      });
      assert.match(response.answer, /\*\*20 leads\*\*/);
      assert.doesNotMatch(response.answer, /spend|attributed revenue|conversions/i);
    });

    test("Missing marketing leads returns an explicit limitation", () => {
      const question = "How many leads were generated across all marketing records?";
      const result = analyzeMarketingQuestion(mockContext, question);
      assert.strictEqual(result.canAnswer, false);
      assert.match(result.unsupportedReason, /leads/i);
    });

    test("Lead aggregation preserves numeric sum semantics and metric metadata", () => {
      const context = {
        ...mockContext,
        marketingRecords: [
          { marketingDate: "2026-01-01", channel: "Search", campaign: "A", leads: 4, spend: 900, revenue: 1000 },
          { marketingDate: "2026-01-02", channel: "Search", campaign: "B", leads: "6", spend: 800, revenue: 2000 },
          { marketingDate: "2026-01-03", channel: "Search", campaign: "C", leads: null, spend: 700, revenue: 3000 },
          { marketingDate: "2026-01-04", channel: "Search", campaign: "D", leads: "invalid", spend: 600, revenue: 4000 },
        ],
      };
      const result = analyzeMarketingQuestion(context, "How many leads were generated?");
      assert.strictEqual(result.metrics.leadCount, 10);
      assert.strictEqual(result.metrics.aggregation, "sum");
      assert.strictEqual(result.metrics.sourceColumn, "leads");
      assert.strictEqual(result.metrics.validationStatus, "verified");
      assert.strictEqual(result.metrics.recordsIncluded, 2);
    });

    test("Lead record and distinct-lead requests use their explicit counting semantics", () => {
      const context = {
        ...mockContext,
        marketingRecords: [
          { marketingDate: "2026-01-01", channel: "Search", campaign: "A", leadId: "L1", spend: 1, revenue: 2 },
          { marketingDate: "2026-01-02", channel: "Search", campaign: "B", leadId: "L1", spend: 1, revenue: 2 },
          { marketingDate: "2026-01-03", channel: "Search", campaign: "C", leadId: "L2", spend: 1, revenue: 2 },
        ],
      };
      const recordResult = analyzeMarketingQuestion(context, "How many lead records are there?");
      assert.strictEqual(recordResult.metrics.leadCount, 3);
      assert.strictEqual(recordResult.metrics.aggregation, "count");
      const distinctResult = analyzeMarketingQuestion(context, "How many distinct leads are there?");
      assert.strictEqual(distinctResult.metrics.leadCount, 2);
      assert.strictEqual(distinctResult.metrics.aggregation, "distinct_count");
    });

    test("Unsupported lead analytics cannot be replaced by marketing summary evidence", () => {
      const question = "How many leads were generated across all marketing records?";
      const result = analyzeMarketingQuestion({
        ...mockContext,
        marketingRecords: [{ marketingDate: "2026-01-01", channel: "Search", campaign: "A", spend: 0, revenue: 8600310, conversions: 0 }],
      }, question);
      const response = runExecutiveAgent({
        message: question,
        findings: [{
          agent: "Marketing Agent",
          available: true,
          canAnswer: result.canAnswer,
          unsupportedReason: result.unsupportedReason,
          data: result.metrics,
          findings: result.findings,
        }],
        context: mockContext,
        queryPlan: buildQueryPlan(question, mockContext),
        aiStatus: "offline",
      });
      assert.match(response.answer, /cannot determine|unsupported|not contain|required field/i);
      assert.doesNotMatch(response.answer, /8,600,310|attributed revenue|conversions/i);
    });

    test("Subjective employee ranking uses a transparent proxy and limitation", () => {
      const question = "Which employee is the hard working?";
      assert.strictEqual(classifyOperation(question), "employee_ranking");
      const plan = buildQueryPlan(question, mockContext);
      const result = analyzeHrQuestion(mockContext, question);
      assert.strictEqual(result.intent, "hr_subjective_employee_ranking");
      assert.strictEqual(result.metrics.proxyMetric, "performance rating");
      const response = runExecutiveAgent({
        message: question,
        findings: [{ agent: "HR Agent", available: true, canAnswer: true, intent: result.intent, data: result.metrics, findings: result.findings }],
        context: mockContext,
        queryPlan: plan,
        aiStatus: "offline",
      });
      assert.match(response.answer, /not directly measured|proxy/i);
      assert.doesNotMatch(response.answer, /overall attrition rate|average employee job satisfaction/i);
    });
    assert.match(response.answer, /\*\*2026-01\*\* had the highest sales target achievement at \*\*100%/);
    assert.doesNotMatch(response.answer, /Top Performing Employee|EMP\d+|ranking score/i);
  });

  test("Ambiguous performance wording remains a clarification instead of a guessed domain", () => {
    assert.strictEqual(detectIntent("How is performance?"), "ambiguous");
    assert.strictEqual(buildQueryPlan("How is performance?", mockContext).missingInformation[0], "The business domain is not clear.");
  });

  test("risk, department attention, and executive summary receive distinct routes", () => {
    const questions = [
      ["Identify the biggest business risks.", "risk_analysis", "risk identification"],
      ["Give me an executive summary of my organization.", "executive", "executive summary"],
      ["Which department needs the most attention?", "department_prioritization", "department prioritization"],
    ];
    for (const [question, intent, task] of questions) {
      assert.strictEqual(detectIntent(question), intent);
      assert.strictEqual(buildQueryPlan(question, mockContext).task, task);
      assert.ok(selectAgents(question, mockContext, intent).length > 1);
    }
    assert.strictEqual(buildQueryPlan("Analyze sales performance.", mockContext).task, "sales analysis");
  });

  test("Cross-domain priorities expose benchmark evidence without a composite score", () => {
    const priorities = assessCrossDomainPriorities(mockContext);
    assert.strictEqual(priorities.selectionStatus, "no_single_defensible_priority");
    assert.strictEqual(priorities.primaryConcern, null);
    assert.ok(priorities.signals.some((signal) => signal.evidence.includes("break-even")));
    assert.ok(priorities.limitation.includes("not combined into a composite score"));
  });

  test("Department prioritization still runs the cross-domain analyst contract when only HR data exists", () => {
    const hrOnly = { employees: mockContext.employees, salesRecords: [], marketingRecords: [], financeRecords: [], operationsRecords: [] };
    const result = runDataAnalystAgent(hrOnly, [], "Which department needs the most attention?");
    assert.ok(result.data.priorities.available);
    assert.ok(result.data.departmentPriorities.available);
    assert.strictEqual(result.data.priorities.availableDomains, 1);
  });

  test("Cross-domain response states when evidence cannot select one priority", () => {
    const result = runExecutiveAgent({
      message: "Identify the biggest business risks.",
      queryPlan: { task: "risk identification", originalQuestion: "Identify the biggest business risks." },
      findings: [{
        agent: "Data Analyst Agent",
        available: true,
        canAnswer: true,
        data: {
          priorities: {
            available: true,
            selectionStatus: "no_single_defensible_priority",
            validation: { valid: true, errors: [] },
            availableDomains: 2,
            missingDomains: [],
            signals: [{ domain: "HR", areaType: "Department", areaName: "Sales", metric: "Attrition rate", value: 10, unit: "%", period: "2026-09", evidenceSource: "Deterministic HR analytics", comparison: { type: "relative_baseline", value: 8, unit: "%", label: "Organization rate for same period; descriptive baseline, not a target", period: "2026-09" }, classification: "relative_observation", severity: "relative_underperformance", interpretation: "Sales is above the organization attrition rate for the same period." }],
            primaryConcern: null,
          },
        },
        findings: ["Sales has higher attrition."],
      }],
      context: mockContext,
      aiStatus: "offline",
    });
    assert.ok(result.answer.includes("no single priority can be selected"));
    assert.ok(result.answer.includes("not proof of cause"));
  });

  test("Risk evidence does not treat equal zero defect rates as an adverse signal", () => {
    const priorities = assessCrossDomainPriorities({}, {
      hr: { available: false },
      sales: { available: false },
      finance: { available: false },
      marketing: { available: false },
      operations: {
        available: true,
        defectRatePct: 0,
        highestDefectDepartment: { department: "Assembly", defectRatePct: 0 },
      },
    });
    assert.strictEqual(priorities.signals.length, 0);
    assert.strictEqual(priorities.selectionStatus, "no_risk_rule_triggered");
  });

  test("Cross-domain risk selection does not rank incompatible relative differences against a threshold breach", () => {
    const priorities = assessCrossDomainPriorities({}, {
      hr: {
        available: true,
        attritionRate: 2.8,
        averagePerformanceRating: 3.32,
        highestAttritionDepartment: { department: "HR", attritionRate: 7.4 },
        lowestPerformanceDepartment: { department: "Marketing", performanceRating: 3.08 },
      },
      sales: {
        available: true,
        byDepartment: [{ department: "Sales", attainmentPct: 99.4 }],
      },
      finance: { available: false },
      marketing: { available: false },
      operations: { available: false },
    });
    assert.strictEqual(priorities.primaryConcern, null);
    assert.strictEqual(priorities.selectionStatus, "no_single_defensible_priority");
    assert.ok(priorities.signals.every((signal) => signal.calculationStatus === "verified"));
    assert.ok(priorities.signals.some((signal) => signal.classification === "relative_observation"));
    assert.ok(priorities.signals.some((signal) => signal.classification === "threshold_breach"));
  });

  test("A documented sole threshold breach may be selected without inventing a common severity score", () => {
    const priorities = assessCrossDomainPriorities({}, {
      hr: { available: false },
      sales: { available: true, byDepartment: [{ department: "Sales", attainmentPct: 99.4 }] },
      finance: { available: false },
      marketing: { available: false },
      operations: { available: false },
    });
    assert.strictEqual(priorities.primaryConcern.domain, "Sales");
    assert.strictEqual(priorities.primaryConcern.classification, "threshold_breach");
    assert.match(priorities.primaryConcern.benchmarkSource, /documented/i);
  });

  test("Best employee answers use an employee ID from the active dataset", () => {
    const result = runExecutiveAgent({
      message: "Who is the best employee?",
      findings: [],
      context: mockContext,
      aiStatus: "offline",
    });
    assert.ok(result.answer.includes("E004"));
    assert.ok(!result.answer.includes("emp0008"));
    assert.ok(result.insights[0].includes("employee ID: E004"));
    assert.ok(result.answer.includes("Ranking Score"));
  });

  test("Follow-up questions keep the current context grounded to the previous department", () => {
    const enriched = normalizeFollowUpQuestion("Why is that department performing poorly?", ["Which department has the highest employee satisfaction?"]);
    assert.ok(enriched.includes("highest employee satisfaction"));
  });

  test("Follow-up references include the prior entity and response context", () => {
    const enriched = normalizeFollowUpQuestion("Why is it performing poorly?", [
      { type: "question", message: "Which region generated the highest revenue?" },
      { type: "response", payload: { answer: "South region generated the highest sales revenue." } },
    ]);
    assert.ok(enriched.includes("South"));
    assert.ok(enriched.includes("highest revenue"));
  });

  // 1. HR Question Test
  test("HR Routing & Analysis - Attrition Question", () => {
    const res = analyzeHrQuestion(mockContext, "Which department has the highest attrition?");
    assert.strictEqual(res.agent, "HR Agent");
    assert.strictEqual(res.canAnswer, true);
    assert.strictEqual(res.metrics.highestAttritionDepartment.department, "Sales");
    assert.ok(res.findings.some((f) => f.includes("Sales department has the highest attrition rate")));
  });

  // 2. Sales Question Test
  test("Sales Routing & Analysis - Revenue Question", () => {
    const res = analyzeSalesQuestion(mockContext, "Which region generated the highest revenue?");
    assert.strictEqual(res.agent, "Sales Agent");
    assert.strictEqual(res.canAnswer, true);
    assert.strictEqual(res.metrics.topRegion.region, "South");
    assert.ok(res.findings.some((f) => f.includes("South region generated the highest sales revenue")));
  });

  // 3. Finance Question Test
  test("Finance Routing & Analysis - Total Expenses Question", () => {
    const res = analyzeFinanceQuestion(mockContext, "What are our total expenses?");
    assert.strictEqual(res.agent, "Finance Agent");
    assert.strictEqual(res.canAnswer, true);
    assert.strictEqual(res.metrics.totalExpenses, 2670000);
    assert.ok(res.findings.some((f) => f.includes("Total financial expenses across all departments equal $2,670,000")));
  });

  // 4. Marketing Question Test
  test("Marketing Routing & Analysis - Best Campaign Question", () => {
    const res = analyzeMarketingQuestion(mockContext, "Which campaign performed best?");
    assert.strictEqual(res.agent, "Marketing Agent");
    assert.strictEqual(res.canAnswer, true);
    assert.strictEqual(res.metrics.topCampaign.campaign, "Q3 Growth");
    assert.ok(res.findings.some((f) => f.includes("Q3 Growth")));
  });

  // 5. Operations Question Test
  test("Operations Routing & Analysis - Bottlenecks & Efficiency Question", () => {
    const res = analyzeOperationsQuestion(mockContext, "Which operational area has the lowest efficiency?");
    assert.strictEqual(res.agent, "Operations Agent");
    assert.strictEqual(res.canAnswer, true);
    assert.strictEqual(res.metrics.highestDefectDepartment.department, "Assembly");
    assert.strictEqual(res.metrics.requestedIndicator, "utilizationPct");
    assert.ok(res.findings.some((f) => f.includes("Assembly has the lowest average capacity utilization")));
  });

  test("Attrition counts use source records instead of reversing rounded percentages", () => {
    const res = analyzeHrQuestion({
      ...mockContext,
      employees: [
        { employeeId: "A1", department: "A", performanceRating: 3, jobSatisfaction: 3, attrition: true },
        { employeeId: "A2", department: "A", performanceRating: 3, jobSatisfaction: 3, attrition: false },
        { employeeId: "A3", department: "A", performanceRating: 3, jobSatisfaction: 3, attrition: false },
      ],
    }, "What is the attrition breakdown?");
    assert.strictEqual(res.metrics.departments[0].attritionCount, 1);
    assert.ok(res.findings.some((finding) => finding.includes("(1/3 employees)")));
  });

  test("Zero denominators are reported as unavailable rather than zero performance", () => {
    const res = analyzeSalesQuestion({
      ...mockContext,
      salesRecords: [{ salesDate: "2026-01-01", department: "Sales", revenue: 100, target: 0 }],
    }, "What is target attainment?");
    assert.strictEqual(res.metrics.targetAttainmentPct, null);
    assert.ok(res.findings.some((finding) => finding.includes("null") || finding.includes("unavailable")));
  });

  test("Aggregation query plans produce direct metric answers", () => {
    const result = runExecutiveAgent({
      message: "What is the attrition rate?",
      queryPlan: { task: "aggregation", originalQuestion: "What is the attrition rate?" },
      findings: [{
        agent: "HR Agent",
        available: true,
        canAnswer: true,
        data: { companyAttritionRate: 40, totalEmployees: 5 },
        findings: ["Overall company-wide attrition rate is 40% across 5 total employees."],
      }],
      context: mockContext,
      aiStatus: "offline",
    });
    assert.ok(result.answer.startsWith("**Attrition rate:** 40%"));
  });

  // 6. Unsupported Question Test
  test("Unsupported Question Handling - Customer Lifetime Value", () => {
    const res = analyzeSalesQuestion(mockContext, "What is the average customer lifetime value?");
    assert.strictEqual(res.canAnswer, false);
    assert.ok(res.unsupportedReason.includes("customer lifetime value"));
    assert.ok(res.findings[0].includes("can't determine"));
  });

  test("Unsupported causal explanations do not become causal claims", () => {
    const result = runExecutiveAgent({
      message: "Why is employee performance changing?",
      findings: [{ agent: "HR Agent", available: true, canAnswer: true, data: { averagePerformanceRating: 3.8, averageSatisfaction: 3.5 }, findings: ["Current average performance is 3.8/5."] }],
      context: mockContext,
      aiStatus: "offline",
    });
    assert.ok(/does not provide historical|cannot reliably determine why/i.test(result.answer));
    assert.ok(!/caused by/i.test(result.answer));
  });

  // 7. Distinct Answers Test
  test("Different questions produce meaningfully different output answers", () => {
    const hrAns = analyzeHrQuestion(mockContext, "Which department has the highest attrition?");
    const salesAns = analyzeSalesQuestion(mockContext, "Which region generated the highest revenue?");
    const finAns = analyzeFinanceQuestion(mockContext, "What are total expenses?");

    assert.notStrictEqual(hrAns.findings[0], salesAns.findings[0]);
    assert.notStrictEqual(salesAns.findings[0], finAns.findings[0]);
    assert.ok(hrAns.findings[0].includes("attrition"));
    assert.ok(salesAns.findings[0].includes("South region"));
    assert.ok(finAns.findings[0].includes("2,670,000"));
  });

  test("Attrition = Yes is a conditional count, not a rate", () => {
    const result = analyzeHrQuestion(mockContext, "How many HR records are marked as attrition = Yes?");
    assert.strictEqual(result.intent, "hr_attrition_count");
    assert.strictEqual(result.metrics.attritionCount, 2);
    const response = runExecutiveAgent({
      message: "How many HR records are marked as attrition = Yes?",
      findings: [{ agent: "HR Agent", available: true, canAnswer: true, data: result.metrics, findings: result.findings }],
      context: mockContext,
      aiStatus: "offline",
    });
    assert.match(response.answer, /^\*\*2 HR records\*\*/);
    assert.doesNotMatch(response.answer, /attrition rate/i);
  });

  test("Broad business risks route to prioritization without domain clarification", () => {
    assert.strictEqual(detectIntent("Identify the biggest business risks."), "risk_analysis");
    assert.strictEqual(buildQueryPlan("Identify the biggest business risks.", mockContext).task, "risk identification");
  });

  test("A domain clarification answer preserves the pending operation", () => {
    const history = [
      { type: "question", message: "Which area has the biggest risk?" },
      { type: "response", payload: { answer: "I need one clarification before I calculate this." } },
    ];
    assert.match(normalizeFollowUpQuestion("sales", history), /biggest risk.*Domain clarification answer: sales/i);
  });

  test("Highest marketing-channel revenue uses channel grouping and revenue, not ROI", () => {
    const context = {
      ...mockContext,
      marketingRecords: [
        { marketingDate: "2026-01-01", channel: "Search", campaign: "A", spend: 100, revenue: 500, leads: 10, conversions: 5 },
        { marketingDate: "2026-01-02", channel: "Social", campaign: "B", spend: 10, revenue: 300, leads: 20, conversions: 8 },
        { marketingDate: "2026-01-03", channel: "Search", campaign: "C", spend: 50, revenue: 100, leads: 4, conversions: 2 },
      ],
    };
    const question = "Which marketing channel generated the highest revenue?";
    const result = analyzeMarketingQuestion(context, question);
    assert.strictEqual(result.intent, "marketing_channel_revenue_ranking");
    assert.strictEqual(result.metrics.grouping, "channel");
    assert.strictEqual(result.metrics.aggregation, "sum");
    assert.strictEqual(result.metrics.selected.channel, "Search");
    assert.strictEqual(result.metrics.selected.revenue, 600);
    const response = runExecutiveAgent({
      message: question,
      findings: [{ agent: "Marketing Agent", available: true, canAnswer: true, intent: result.intent, data: result.metrics, findings: result.findings }],
      context,
      queryPlan: buildQueryPlan(question, context),
      aiStatus: "offline",
    });
    assert.match(response.answer, /Search/);
    assert.match(response.answer, /600/);
    assert.doesNotMatch(response.answer, /ROI|leads|conversions/i);
  });

  test("Missing marketing channel data produces an explicit limitation", () => {
    const context = {
      ...mockContext,
      marketingRecords: [{ marketingDate: "2026-01-01", campaign: "A", spend: 10, revenue: 100 }],
    };
    const result = analyzeMarketingQuestion(context, "Which marketing channel generated the highest revenue?");
    assert.strictEqual(result.canAnswer, false);
    assert.match(result.unsupportedReason, /channel/i);
  });

  test("Lowest and highest average satisfaction use the requested sort direction", () => {
    const context = {
      ...mockContext,
      employees: [
        { employeeId: "A", department: "A", performanceRating: 5, jobSatisfaction: 3.8, attrition: false },
        { employeeId: "B", department: "B", performanceRating: 3, jobSatisfaction: 2.9, attrition: false },
        { employeeId: "C", department: "C", performanceRating: 4, jobSatisfaction: 3.4, attrition: false },
        { employeeId: "D", department: "C", performanceRating: 4, jobSatisfaction: null, attrition: false },
      ],
    };
    const lowestQuestion = "Which department has the lowest average job satisfaction?";
    const lowest = analyzeHrQuestion(context, lowestQuestion);
    assert.strictEqual(lowest.metrics.selected.department, "B");
    assert.strictEqual(lowest.metrics.selected.satisfaction, 2.9);
    const lowestResponse = runExecutiveAgent({
      message: lowestQuestion,
      findings: [{ agent: "HR Agent", available: true, canAnswer: true, intent: lowest.intent, data: lowest.metrics, findings: lowest.findings }],
      context,
      queryPlan: buildQueryPlan(lowestQuestion, context),
      aiStatus: "offline",
    });
    assert.match(lowestResponse.answer, /B/);
    assert.match(lowestResponse.answer, /2\.9/);
    assert.doesNotMatch(lowestResponse.answer, /A.*ranks first/i);

    const highestQuestion = "Which department has the highest average job satisfaction?";
    const highest = analyzeHrQuestion(context, highestQuestion);
    assert.strictEqual(highest.metrics.selected.department, "A");
    assert.strictEqual(highest.metrics.selected.satisfaction, 3.8);
  });

  test("Grouped ranking selection is deterministic when the first source group is not the minimum", () => {
    const context = {
      ...mockContext,
      marketingRecords: [
        { marketingDate: "2026-01-01", channel: "First", campaign: "A", spend: 10, revenue: 20 },
        { marketingDate: "2026-01-02", channel: "Second", campaign: "B", spend: 10, revenue: 200 },
      ],
    };
    const result = analyzeMarketingQuestion(context, "Which marketing channel generated the lowest revenue?");
    assert.strictEqual(result.metrics.selected.channel, "First");
    assert.strictEqual(result.metrics.selected.revenue, 20);
  });

  log(`\nResults: ${passed}/${total} tests passed.\n`);
  const outputPath = fileURLToPath(new URL("./test_output.txt", import.meta.url));
  fs.writeFileSync(outputPath, outputLines.join("\n"));
  if (passed !== total) process.exit(1);
}

runTests();
