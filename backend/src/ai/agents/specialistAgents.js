import {
  analyzeFinanceQuestion,
  analyzeHrQuestion,
  analyzeMarketingQuestion,
  analyzeOperationsQuestion,
  assessDepartmentAttention,
  assessCrossDomainPriorities,
  analyzeSalesQuestion,
  compareEmployeeAndSales,
  getFinanceSummary,
  getEmployeeStatistics,
  getMarketingSummary,
  getOperationsSummary,
  getSalesSummary,
} from "../tools/analyticsTools.js";

const unavailableFinding = (agent, result) => ({
  agent,
  available: false,
  canAnswer: false,
  unsupportedReason: result?.unsupportedReason || result?.message || "Data unavailable",
  findings: result?.findings || [result?.message || "Data unavailable"],
  data: result?.metrics || {},
  metricContract: result?.metrics?.metric
    ? {
      metric: result.metrics.metric,
      aggregation: result.metrics.aggregation || null,
      sourceColumn: result.metrics.sourceColumn || null,
      value: result.metrics.leadCount ?? null,
      validationStatus: result.metrics.validationStatus || "unsupported",
    }
    : null,
  evidence: result?.evidence || [],
  caveats: result?.caveats || [],
  missingData: result?.missingData || result?.unsupportedReason || null,
});

const toStructuredFinding = (agent, result) => ({
  agent,
  available: true,
  canAnswer: result.canAnswer !== false,
  unsupportedReason: result.unsupportedReason || null,
  findings: result.findings || [],
  data: result.metrics || {},
  metricContract: result.metrics?.metric
    ? {
      metric: result.metrics.metric,
      aggregation: result.metrics.aggregation || null,
      sourceColumn: result.metrics.sourceColumn || null,
      value: result.metrics.leadCount ?? null,
      validationStatus: result.metrics.validationStatus || (result.canAnswer === false ? "unsupported" : "verified"),
    }
    : null,
  evidence: result.evidence || result.findings || [],
  caveats: result.caveats || ["Values are descriptive calculations over the active dataset."],
  missingData: result.missingData || null,
  intent: result.intent,
});

export function runHrAgent(context, message = "", _requestTrace = null) {
  const result = analyzeHrQuestion(context, message);
  if (!result.available) return unavailableFinding("HR Agent", result);
  return toStructuredFinding("HR Agent", result);
}

export function runSalesAgent(context, message = "", _requestTrace = null) {
  const result = analyzeSalesQuestion(context, message);
  if (!result.available) return unavailableFinding("Sales Agent", result);
  return toStructuredFinding("Sales Agent", result);
}

export function runFinanceAgent(context, message = "", _requestTrace = null) {
  const result = analyzeFinanceQuestion(context, message);
  if (!result.available) return unavailableFinding("Finance Agent", result);
  return toStructuredFinding("Finance Agent", result);
}

export function runMarketingAgent(context, message = "", _requestTrace = null) {
  const result = analyzeMarketingQuestion(context, message);
  if (!result.available) return unavailableFinding("Marketing Agent", result);
  return toStructuredFinding("Marketing Agent", result);
}

export function runOperationsAgent(context, message = "", _requestTrace = null) {
  const result = analyzeOperationsQuestion(context, message);
  if (!result.available) return unavailableFinding("Operations Agent", result);
  return toStructuredFinding("Operations Agent", result);
}

export function runDataAnalystAgent(context, agentResults = [], message = "", _requestTrace = null) {
  const summaries = {
    hr: getEmployeeStatistics(context),
    sales: getSalesSummary(context),
    finance: getFinanceSummary(context),
    marketing: getMarketingSummary(context),
    operations: getOperationsSummary(context),
  };
  const agentDomains = { "HR Agent": "hr", "Sales Agent": "sales", "Finance Agent": "finance", "Marketing Agent": "marketing", "Operations Agent": "operations" };
  agentResults.filter((finding) => finding?.status === "failed").forEach((finding) => {
    const domain = agentDomains[finding.agent];
    if (domain) summaries[domain] = { available: false, message: finding.unsupportedReason || `${finding.agent} failed to produce verified evidence.` };
  });
  const comparison = compareEmployeeAndSales(context, summaries.hr, summaries.sales);
  const priorities = assessCrossDomainPriorities(context, summaries);
  const departmentPriorities = assessDepartmentAttention(context, summaries);
  const findings = [];
  const domainLabels = { hr: "HR", sales: "Sales", finance: "Finance", marketing: "Marketing", operations: "Operations" };
  for (const [key, summary] of Object.entries(summaries)) {
    if (summary?.available) findings.push(`${domainLabels[key]} analytics completed from ${summary.recordCount ?? summary.observedEmployeeCount ?? "available"} source records.`);
    else findings.push(`${domainLabels[key]} data unavailable: ${summary?.message || "No supported records are available."}`);
  }
  if (priorities.available) {
    findings.push(...priorities.signals.map((signal) => signal.evidence));
  }
  if (comparison.available && comparison.correlation?.available) {
    findings.push(
      `Across ${comparison.comparedDepartments} comparable departments, employee performance and sales revenue have a ${comparison.correlation.strength} correlation (r=${comparison.correlation.coefficient}). Correlation does not establish causation.`
    );
  } else if (comparison.available && comparison.correlation?.message) {
    findings.push(comparison.correlation.message);
  } else if (comparison.message) {
    findings.push(comparison.message);
  }

  const available = Object.values(summaries).some((summary) => summary?.available);
  return {
    agent: "Data Analyst Agent", available, canAnswer: available, findings,
    data: { summaries, comparison, priorities, departmentPriorities },
    evidence: priorities.available ? priorities.signals : [],
    caveats: [priorities.limitation, "Domain metrics use their source table's grain; HR employee-month events are not employee counts."].filter(Boolean),
    missingData: Object.entries(summaries).filter(([, summary]) => !summary?.available).map(([key, summary]) => `${domainLabels[key]}: ${summary?.message || "unavailable"}`),
  };
}
