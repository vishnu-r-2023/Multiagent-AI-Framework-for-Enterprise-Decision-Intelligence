import { runExecutiveAgent } from "./agents/executiveAgent.js";
import {
  runDataAnalystAgent,
  runFinanceAgent,
  runHrAgent,
  runMarketingAgent,
  runOperationsAgent,
  runSalesAgent,
} from "./agents/specialistAgents.js";
import { createFinalAnswer, getOllamaStatus } from "./ollamaClient.js";
import { getActiveDatasetContext, lookupEmployeeRecord } from "./tools/analyticsTools.js";

const KEYWORDS = {
  hr: /\bhr\b|employee|employees|people|workforce|attrition|turnover|satisfaction|job role|staff|talent|salary|income|compensation|work-life|attendance|absent|late|payroll|performance rating|performance|rating/i,
  sales: /sales|revenue|target|attainment|customer|product|segment|region|territory|pipeline|order|units sold|sales rep|department revenue/i,
  finance: /finance|profit|expense|expenses|margin|budget|financial|cost|spending|spent|net profit|cash flow/i,
  marketing: /marketing|campaign|channel|conversion|lead|roi|spend|impressions|clicks|visitors|brand|acquisition/i,
  operations: /operation|operational|efficien|process|bottleneck|utilization|defect|delivery|inventory|downtime|cycle time|shift|sla|capacity/i,
  executive: /executive|organization|organisation|summary|risk|attention|complete|business|overall|compare sales and employee|relationship|correlation|business performance/i,
};
const asList = (items) => items.map((item) => `- ${item}`).join("\n");

const matchDomains = (message) => {
  const text = String(message || "").toLowerCase();
  if (!text.trim()) return {};

  const scoreMap = { hr: 0, sales: 0, finance: 0, marketing: 0, operations: 0, executive: 0 };
  for (const [domain, pattern] of Object.entries(KEYWORDS)) {
    const matches = text.match(new RegExp(pattern.source, "gi")) || [];
    scoreMap[domain] += matches.length;
  }
  if (/(employee|hr|people|workforce).*performance|performance.*(employee|hr|people|workforce)/i.test(text)) scoreMap.hr += 2;
  if (/(sales|revenue|region).*performance|performance.*(sales|revenue|region)/i.test(text)) scoreMap.sales += 2;
  if (/(finance|expense|profit).*performance|performance.*(finance|expense|profit)/i.test(text)) scoreMap.finance += 2;
  if (/(marketing|campaign|channel).*performance|performance.*(marketing|campaign|channel)/i.test(text)) scoreMap.marketing += 2;
  if (/(operational|efficiency|bottleneck|defect).*performance|performance.*(operational|efficiency|bottleneck|defect)/i.test(text)) scoreMap.operations += 2;

  if (/(overall|business|organization|executive|summary|performance summary|business performance)/i.test(text)) {
    scoreMap.executive += 2;
  }

  if (/how\s+is\s+performance\??/i.test(text)) {
    scoreMap.hr += 0;
    scoreMap.sales += 0;
    scoreMap.finance += 0;
    scoreMap.marketing += 0;
    scoreMap.operations += 0;
    scoreMap.executive = 0;
  }

  return scoreMap;
};

const TASK_PATTERNS = [
  ["business prioritization", /\b(needs?\s+the\s+most\s+attention|biggest\s+business\s+problem|where\s+are\s+we\s+underperforming|management\s+focus|focus\s+on\s+first|greatest\s+risk|most\s+important\s+issues?|priority|prioritize)\b/i],
  ["ranking", /\b(which|who|what)\b.*\b(highest|lowest|top|bottom|best|worst|most|least)\b|\b(rank|ranking|top \d+|bottom \d+)\b/i],
  ["comparison", /\b(compare|comparison|versus|vs\.?|against|difference between)\b/i],
  ["trend analysis", /\b(trend|over time|month[- ]over[- ]month|quarter[- ]over[- ]quarter|increased|decreased|declined|improved|changing)\b/i],
  ["risk identification", /\b(risk|risks|exposure|vulnerability|warning sign|needs attention)\b/i],
  ["recommendation", /\b(recommend|recommendation|what should we|how can we|action plan|next step)\b/i],
  ["explanation", /\b(why|what explains|what is driving|cause|reason)\b/i],
  ["executive summary", /\b(executive summary|business overview|overall business|organization summary|summary of)\b/i],
  ["aggregation", /\b(total|sum|average|mean|count|how many|percentage|rate|margin|roi)\b/i],
  ["lookup", /\b(what is|what are|show me|tell me|which .* is)\b/i],
];

export function classifyOperation(message = "") {
  const text = String(message).toLowerCase();
  if (/\b(?:employee\s*(?:id\s*)?:?\s*)?(?:employee|emp|e)[-_]?\d{3,}\b/i.test(text)) return "employee_lookup";
  if (/\b(employee|staff|worker|people)\b.*\b(best|highest|top|lowest|worst|rank|hard[- ]working|hardest[- ]working)|\b(best|highest|top|lowest|worst|hard[- ]working|hardest[- ]working)\b.*\b(employee|staff|worker|people)\b/i.test(text)) return "employee_ranking";
  if (/\b(month|monthly|period|quarter|weekly|week)\b/i.test(text) && /\b(target|attainment|achievement|quota|kpi)\b/i.test(text)) return "monthly_target_achievement";
  if (/\b(month|monthly|period|quarter|weekly|week)\b/i.test(text) && /\b(highest|lowest|trend|over time|compare)\b/i.test(text)) return "periodic_aggregation";
  if (/\bhow many\b|\bcount\b|\bnumber of\b/i.test(text)) return "conditional_count";
  if (/\b(risk|risks|exposure|vulnerability|warning sign)\b/i.test(text)) return "risk_assessment";
  if (/\bwhy\b|\bwhat explains\b|\bwhat is driving\b|\broot cause\b/i.test(text)) return "root_cause";
  if (/\brecommend|what should we|action plan|next step/i.test(text)) return "recommendation";
  if (/\b(compare|comparison|versus|vs\.?|difference between)\b/i.test(text)) return "comparison";
  if (/\b(highest|lowest|top|bottom|best|worst|rank|ranking)\b/i.test(text)) return "group_ranking";
  if (/\b(total|sum|average|mean|percentage|rate|margin|roi)\b/i.test(text)) return "aggregation";
  if (/\bexecutive summary|business overview|organization summary/i.test(text)) return "executive_summary";
  return "lookup";
}

const getTask = (message) => {
  const operation = classifyOperation(message);
  if (/\b(executive summary|business overview|organization summary|summary of my organization)\b/i.test(message)) return "executive summary";
  if (/\b(risk|risks|exposure|vulnerability|warning sign)\b/i.test(message)) return "risk identification";
  if (/\b(which\s+)?department\b.*\b(needs?\s+the\s+most\s+attention|most\s+attention|attention)\b/i.test(message)
    || /\bwhich department needs? the most attention\b/i.test(message)) return "department prioritization";
  if (/\b(analy[sz]e|analysis of|analyze the)\b.*\b(sales|finance|marketing|operations?|hr|employee)\b.*\b(performance|results?|metrics?)?\b/i.test(message)
    || /\b(sales|finance|marketing|operations?|hr)\s+(performance|analysis)\b/i.test(message)) {
    const domain = message.match(/\b(sales|finance|marketing|operations?|hr)\b/i)?.[1]?.toLowerCase();
    return domain === "sales" ? "sales analysis" : domain === "finance" ? "finance analysis" : domain === "marketing" ? "marketing analysis" : domain?.startsWith("operation") ? "operations analysis" : "HR analysis";
  }
  if (/\b(needs?\s+the\s+most\s+attention|biggest\s+business\s+problem|where\s+are\s+we\s+underperforming|management\s+focus|focus\s+on\s+first|most\s+important\s+issues?|priority|prioritize)\b/i.test(message)
    && !/\b(sales|revenue|finance|profit|expense|marketing|campaign|operations?|employee|attrition|satisfaction)\b/i.test(message)) {
    return "business prioritization";
  }
  return {
    employee_lookup: "employee lookup",
    employee_ranking: "ranking",
    group_ranking: "ranking",
    monthly_target_achievement: "aggregation",
    periodic_aggregation: "aggregation",
    conditional_count: "aggregation",
    risk_assessment: "risk identification",
    root_cause: "explanation",
    executive_summary: "executive summary",
  }[operation] || TASK_PATTERNS.find(([, pattern]) => pattern.test(message))?.[0] || "lookup";
};

const getDomain = (message, intent) => {
  if (["cross_domain", "business_prioritization", "department_prioritization", "risk_analysis"].includes(intent)) return "Cross-domain";
  if (intent === "executive") return "General";
  return { hr: "HR", sales: "Sales", finance: "Finance", marketing: "Marketing", operations: "Operations" }[intent] || "General";
};

const applyDateFilters = (context, queryPlan) => {
  const years = queryPlan.filters
    .filter((filter) => filter.type === "date")
    .flatMap((filter) => filter.values)
    .map((value) => Number(String(value).slice(0, 4)))
    .filter(Number.isFinite);
  if (!years.length) return context;
  const dateFields = {
    employees: "snapshotDate",
    hrMonthlyRecords: "Period",
    salesRecords: "salesDate",
    financeRecords: "financeDate",
    marketingRecords: "marketingDate",
    operationsRecords: "operationsDate",
  };
  const filtered = { ...context };
  for (const [collection, field] of Object.entries(dateFields)) {
    if (!Array.isArray(context[collection])) continue;
    filtered[collection] = context[collection].filter((record) => {
      const date = new Date(record?.[field]);
      return !Number.isNaN(date.getTime()) && years.includes(date.getUTCFullYear());
    });
  }
  return filtered;
};

export function buildQueryPlan(message, context = {}, history = [], intent = detectIntent(message)) {
  const question = String(message || "").trim();
  const operation = classifyOperation(question);
  const task = getTask(question);
  const tasks = decomposeQuestion(question).map((taskQuestion) => ({
    question: taskQuestion,
    operation: classifyOperation(taskQuestion),
    intent: detectIntent(taskQuestion),
    task: getTask(taskQuestion),
  }));
  const domain = getDomain(question, intent);
  const text = question.toLowerCase();
  const metricPatterns = [
    ["attrition rate", /\b(attrition|turnover|retention)\b/],
    ["satisfaction", /\b(satisfaction|morale|happiness)\b/],
    ["performance rating", /\b(performance|productivity|rating)\b/],
    ["revenue", /\b(revenue|sales)\b/],
    ["target attainment", /\b(target|attainment|quota)\b/],
    ["expenses", /\b(expense|expenses|cost|spending)\b/],
    ["net profit", /\b(profit|margin|bottom line)\b/],
    ["ROI", /\b(roi|return on investment)\b/],
    ["defect rate", /\b(defect|quality)\b/],
    ["utilization", /\b(utilization|efficiency|capacity)\b/],
    ["delivery performance", /\b(delivery|on[- ]time|sla)\b/],
  ];
  const metrics = metricPatterns.filter(([, pattern]) => pattern.test(text)).map(([metric]) => metric);
  if (/\b(lead|leads)\b/i.test(text)) {
    metrics.splice(0, metrics.length, "leads");
  }
  if (operation === "conditional_count" && /\battrition\s*=\s*(yes|true)\b|\bmarked as attrition\b/i.test(text)) {
    metrics.splice(0, metrics.length, "attrition count");
  }
  if (operation === "monthly_target_achievement") {
    metrics.splice(0, metrics.length, "sales target achievement percentage");
  }
  const employeeId = question.match(/\b(?:employee\s*(?:id\s*)?:?\s*)?((?:EMPLOYEE|EMP|E)[-_]?\d{3,})\b/i)?.[1]?.toUpperCase() || null;
  const dimensions = [];
  if (/\bdepartment|team|business unit\b/.test(text)) dimensions.push("department");
  if (/\bchannel|channels\b/.test(text)) dimensions.push("channel");
  if (operation === "monthly_target_achievement" || operation === "periodic_aggregation") dimensions.push("month");
  if (/\bregion|territory|geography|location\b/.test(text)) dimensions.push("region");
  if (/\bcampaign\b/.test(text)) dimensions.push("campaign");
  if (/\bproduct|category\b/.test(text)) dimensions.push("productCategory");
  const sortDirection = /\b(lowest|bottom|least|minimum|min)\b/i.test(text) ? "asc" : "desc";
  const selectionRule = /\b(lowest|bottom|least|minimum|min|highest|top|most|max)\b/i.test(text) ? "select_extreme" : null;
  const filters = [];
  const dateMatch = question.match(/\b(20\d{2}(?:-\d{2}(?:-\d{2})?)?)\b/g);
  if (dateMatch?.length) filters.push({ type: "date", values: dateMatch });
  const comparisonGroups = question.match(/\b(?:between|versus|vs\.?|against)\s+([^?.]+)/i)?.[1]?.trim() || null;
  const datasets = {
    HR: ["employees"],
    Sales: ["salesRecords"],
    Finance: ["financeRecords"],
    Marketing: ["marketingRecords"],
    Operations: ["operationsRecords"],
    "Cross-domain": ["employees", "salesRecords", "financeRecords", "marketingRecords", "operationsRecords"],
    General: ["employees", "salesRecords", "financeRecords", "marketingRecords", "operationsRecords"],
  };
  const relevantDatasetColumns = (datasets[domain] || []).flatMap((key) => {
    const rows = Array.isArray(context[key]) ? context[key] : [];
    return rows.length ? Object.keys(rows[0]).slice(0, 40).map((column) => `${key}.${column}`) : [];
  });
  const missingInformation = [];
  if (!question) missingInformation.push("A question is required.");
  if (intent === "ambiguous") missingInformation.push("The business domain is not clear.");
  if (task === "trend analysis" && !filters.length && !relevantDatasetColumns.some((column) => /Date|date|month|period/i.test(column))) {
    missingInformation.push("No dated records are available for a trend analysis.");
  }

  return {
    originalQuestion: question,
    domain,
    task,
    operation,
    entities: { employeeId },
    tasks,
    metrics,
    dimensions,
    relevantDatasetColumns,
    filters,
    grouping: dimensions,
    comparisonGroups,
    sortDirection,
    selectionRule,
    calculationMethod: operation === "monthly_target_achievement"
      ? "group valid sales records by UTC month, sum revenue, use each distinct department-month target once, then calculate revenue / target * 100 and select the maximum"
      : operation === "conditional_count"
        ? "count source records matching the requested condition"
        : /\b(lead|leads)\b/i.test(text)
          ? /\b(distinct|unique)\b/i.test(text)
            ? "count distinct valid lead identifiers from active marketing records"
            : "sum valid numeric marketing leads values; use record count only when each valid row represents one lead"
        : task === "ranking"
      ? `sort ${metrics[0] || "the requested metric"} after filtering`
      : task === "aggregation"
        ? `calculate the requested ${metrics[0] || "aggregate"} from valid source records`
        : "use the domain analytics tool for the requested operation",
    expectedResponseType: task,
    missingInformation,
    contextMessages: history.length,
  };
}

// Split explicit clauses only; do not split arbitrary uses of “and” inside a
// metric, department, or category name.
export function decomposeQuestion(message = "") {
  const question = String(message || "").trim();
  if (!question) return [];
  const clauses = question
    .replace(/\?\s*/g, ";")
    .split(/;\s*|\s+and\s+(?=(?:what|which|who|how|why|compare|identify|recommend|show|calculate|tell|give)\b)|,\s*(?=(?:what|which|who|how|why|compare|identify|recommend|show|calculate|tell|give)\b)/i)
    .map((part) => part.trim().replace(/^(?:and\s+|also\s+)/i, "").replace(/[?.!]+$/, "").trim())
    .filter(Boolean);
  return clauses.length ? clauses : [question];
}

export function detectIntent(message) {
  const text = String(message || "").trim();
  if (!text) return "ambiguous";
  const lower = text.toLowerCase();
  if (/\b(?:employee\s*(?:id\s*)?:?\s*)?(?:employee|emp|e)[-_]?\d{3,}\b/i.test(text)) return "hr";

  if (/^\s*how\s+is\s+performance\??\s*$/i.test(text)) return "ambiguous";
  if (/\b(executive summary|overall business performance|organization summary|business performance|summary of.*business|give me an executive summary|business performance summary)\b/i.test(text)) {
    return "executive";
  }
  if (/\b(risk|risks|exposure|vulnerability|warning sign)\b/i.test(lower)) return "risk_analysis";
  if (/\bwhich department needs? the most attention\b|\bdepartment\b.*\bneeds?\s+attention\b/i.test(lower)) return "department_prioritization";
  if (/\b(needs?\s+the\s+most\s+attention|biggest\s+business\s+problem|where\s+are\s+we\s+underperforming|management\s+focus|focus\s+on\s+first|most\s+important\s+issues?|priority|prioritize)\b/i.test(lower)
    && !/\b(sales|revenue|finance|profit|expense|marketing|campaign|operations?|employee|attrition|satisfaction)\b/i.test(lower)) return "business_prioritization";

  const categoryPatterns = [
    { domain: "hr", pattern: /\bhr\b|employee|employees|workforce|attrition|turnover|satisfaction|job role|salary|income|payroll|performance rating|employee performance|rating/ },
    { domain: "sales", pattern: /sales|revenue|region|territory|target|attainment|product|orders|pipeline|customer lifetime value|customer acquisition cost/ },
    { domain: "finance", pattern: /finance|expenses?|profit|margin|budget|cost|spending|net profit/ },
    { domain: "marketing", pattern: /marketing|campaign|channel|conversion|lead|roi|spend|clicks|impressions|visitors/ },
    { domain: "operations", pattern: /operations?|efficiency|bottleneck|utilization|defect|delivery|inventory|downtime|cycle time|capacity/ },
  ];

  const matches = categoryPatterns.filter(({ pattern }) => pattern.test(lower)).map(({ domain }) => domain);
  if (/\b(marketing|campaign|channel|attribution|leads?)\b/i.test(lower)
    && !/\b(sales|sales records?|sales performance|sales department)\b/i.test(lower)) {
    const salesIndex = matches.indexOf("sales");
    if (salesIndex >= 0 && /\brevenue\b/i.test(lower)) matches.splice(salesIndex, 1);
  }
  if (matches.length > 1) return "cross_domain";

  const explicitDomain = lower.match(/\b(sales|revenue|marketing|campaign|finance|profit|expense|operations?|operational|employee|employees|hr|workforce|attrition)\b/);
  if (explicitDomain && /\b(analy[sz]e|analysis|performance|results?|metrics?|report)\b/i.test(lower)) {
    const domain = /sales|revenue/.test(explicitDomain[1]) ? "sales"
      : /marketing|campaign/.test(explicitDomain[1]) ? "marketing"
        : /finance|profit|expense/.test(explicitDomain[1]) ? "finance"
          : /operations?/.test(explicitDomain[1]) ? "operations"
            : "hr";
    return domain;
  }
  if (!matches.length && /\b(underperform|business problem|attention)\b/i.test(lower)) {
    return "business_prioritization";
  }
  if (!matches.length) return "ambiguous";
  if (matches.length > 1) return "cross_domain";
  return matches[0];
}

export function selectAgents(message, context, intent) {
  const selected = [];

  const addIfData = (name, hasData, condition) => {
    if (hasData && condition && !selected.includes(name)) {
      selected.push(name);
    }
  };

  const hasHr = Boolean(context.employees?.length);
  const hasSales = Boolean(context.salesRecords?.length);
  const hasFinance = Boolean(context.financeRecords?.length);
  const hasMarketing = Boolean(context.marketingRecords?.length);
  const hasOps = Boolean(context.operationsRecords?.length);

  if (classifyOperation(message) === "employee_lookup") return ["HR Agent"];

  const domainMatches = matchDomains(message);
  const matchedDomains = Object.entries(domainMatches)
    .filter(([, value]) => value > 0)
    .map(([domain]) => domain)
    .filter((domain) => domain !== "executive");

  if (intent === "hr") {
    addIfData("HR Agent", hasHr, true);
  } else if (intent === "sales") {
    addIfData("Sales Agent", hasSales, true);
  } else if (intent === "finance") {
    addIfData("Finance Agent", hasFinance, true);
  } else if (intent === "marketing") {
    addIfData("Marketing Agent", hasMarketing, true);
  } else if (intent === "operations") {
    addIfData("Operations Agent", hasOps, true);
  } else if (["cross_domain", "executive", "business_prioritization", "department_prioritization", "risk_analysis"].includes(intent)) {
    if (matchedDomains.includes("hr")) addIfData("HR Agent", hasHr, true);
    if (matchedDomains.includes("sales")) addIfData("Sales Agent", hasSales, true);
    if (matchedDomains.includes("finance")) addIfData("Finance Agent", hasFinance, true);
    if (matchedDomains.includes("marketing")) addIfData("Marketing Agent", hasMarketing, true);
    if (matchedDomains.includes("operations")) addIfData("Operations Agent", hasOps, true);

    if (!selected.length) {
      if (hasHr) selected.push("HR Agent");
      if (hasSales) selected.push("Sales Agent");
      if (hasFinance) selected.push("Finance Agent");
      if (hasMarketing) selected.push("Marketing Agent");
      if (hasOps) selected.push("Operations Agent");
    }
  } else if (matchedDomains.length) {
    if (matchedDomains.includes("hr")) addIfData("HR Agent", hasHr, true);
    if (matchedDomains.includes("sales")) addIfData("Sales Agent", hasSales, true);
    if (matchedDomains.includes("finance")) addIfData("Finance Agent", hasFinance, true);
    if (matchedDomains.includes("marketing")) addIfData("Marketing Agent", hasMarketing, true);
    if (matchedDomains.includes("operations")) addIfData("Operations Agent", hasOps, true);
  }

  if (!selected.length) {
    if (hasHr && /employee|attrition|satisfaction|performance/i.test(message)) selected.push("HR Agent");
    if (hasSales && /sales|revenue|region|target|product/i.test(message)) selected.push("Sales Agent");
    if (hasFinance && /expense|profit|finance|margin|budget/i.test(message)) selected.push("Finance Agent");
    if (hasMarketing && /campaign|marketing|lead|conversion|channel/i.test(message)) selected.push("Marketing Agent");
    if (hasOps && /operations|efficiency|defect|utilization|downtime|delivery/i.test(message)) selected.push("Operations Agent");
  }

  return selected;
}

export function validateResponse({ answer, message, findings, queryPlan = {}, referenceAnswer = "" }) {
  if (!answer || typeof answer !== "string") {
    return { valid: false, reason: "Response answer is empty." };
  }
  const genericBoilerplate = "the analysis found 8 evidence-backed observations relevant to";
  const genericPatterns = [
    /overall business performance is strong/i,
    /overall business performance is healthy/i,
    /the analysis found .* evidence-backed observations/i,
    /business performance remains strong/i,
  ];
  if (answer.includes(genericBoilerplate) || genericPatterns.some((pattern) => pattern.test(answer))) {
    return { valid: false, reason: "Response contained static generic boilerplate." };
  }

  const numericTokens = (value) => String(value || "").match(/(?<![\w])\$?\d[\d,]*(?:\.\d+)?%?(?![\w])/g) || [];
  const normalizeNumber = (value) => {
    const numeric = Number(value.replace(/[$,%]/g, "").replace(/,/g, ""));
    return Number.isFinite(numeric) ? String(numeric) : value;
  };
  const findingNumbers = [...numericTokens(JSON.stringify(findings)), ...numericTokens(referenceAnswer)];
  const supportedNumbers = new Set([...findingNumbers, ...numericTokens(message)].map(normalizeNumber));
  const answerWithoutTableRanks = answer.replace(/\|\s*\d+\s*\|/g, "||");
  const inventedNumber = findingNumbers.length
    ? numericTokens(answerWithoutTableRanks).find((value) => !supportedNumbers.has(normalizeNumber(value)))
    : null;
  if (inventedNumber) return { valid: false, reason: `Response included an unverified numeric value (${inventedNumber}).` };

  // Verify that a combined answer mentions the requested metric from every
  // decomposed task; a response about only one part must not pass validation.
  if (Array.isArray(queryPlan.tasks) && queryPlan.tasks.length > 1) {
    const answerText = answer.toLowerCase();
    const concepts = ["attrition", "turnover", "satisfaction", "performance", "revenue", "sales", "expenses", "expense", "profit", "margin", "budget", "campaign", "channel", "leads", "lead", "conversion", "roi", "efficiency", "defect", "utilization", "delivery", "target", "attainment", "employee", "workforce"];
    const omittedTask = queryPlan.tasks.find((task) => {
      const expected = concepts.filter((concept) => new RegExp(`\\b${concept}\\b`, "i").test(task.question));
      return expected.length && !expected.some((concept) => new RegExp(`\\b${concept}\\b`, "i").test(answerText));
    });
    if (omittedTask) return { valid: false, reason: `Response omitted the requested analysis for: ${omittedTask.question}` };
    return { valid: true };
  }

  const normalizedQuestion = String(message || "").toLowerCase();
  const isCrossDomainComparison = queryPlan.task === "comparison"
    || /\b(compare|comparison|versus|vs\.?|relationship|correlation)\b/i.test(normalizedQuestion);
  const domainTerms = {
    hr: /(employee|attrition|satisfaction|performance|workforce)/i,
    sales: /(sales|revenue|region|product|revenue)/i,
    finance: /(expense|expenses|profit|margin|budget|financial)/i,
    marketing: /(campaign|marketing|lead|conversion|channel|roi)/i,
    operations: /(operation|efficiency|defect|utilization|bottleneck|delivery)/i,
  };

  const explicitDomain = normalizedQuestion.match(
    /\b(sales|revenue|finance|profit|expense|marketing|campaign|operations?|operational|employee|employees|hr|workforce|attrition|satisfaction)\b/i
  )?.[1];
  const explicitDomainKey = explicitDomain
    ? /sales|revenue/i.test(explicitDomain) ? "sales"
      : /finance|profit|expense/i.test(explicitDomain) ? "finance"
        : /marketing|campaign/i.test(explicitDomain) ? "marketing"
          : /operations?/i.test(explicitDomain) ? "operations"
            : "hr"
    : null;
  const matchedDomain = explicitDomainKey
    ? [explicitDomainKey, domainTerms[explicitDomainKey]]
    : Object.entries(domainTerms).find(([, regex]) => regex.test(normalizedQuestion));
  if (matchedDomain && !isCrossDomainComparison && !domainTerms[matchedDomain[0]].test(answer)) {
    return { valid: false, reason: `Response does not match the ${matchedDomain[0]} domain question.` };
  }
  if (isCrossDomainComparison && !/pearson correlation|correlation/i.test(answer)) {
    return { valid: false, reason: "Comparison response omitted the correlation result." };
  }

  if (["business prioritization", "risk identification"].includes(queryPlan.task) && !(/(?:overall|executive) assessment/i.test(answer) && /evidence/i.test(answer))) {
    return { valid: false, reason: "Risk response omitted its assessment or evidence section." };
  }
  if (queryPlan.task === "executive summary") {
    const requiredSections = ["Executive Summary", "Key Metrics", "Key Findings", "Recommendations"];
    const missingSection = requiredSections.find((heading) => !answer.toLowerCase().includes(heading.toLowerCase()));
    if (missingSection) return { valid: false, reason: `Executive summary omitted the ${missingSection} section.` };
    if (referenceAnswer) {
      const expectedNumbers = new Set(numericTokens(referenceAnswer).map(normalizeNumber));
      const returnedNumbers = new Set(numericTokens(answer).map(normalizeNumber));
      const omittedValue = [...expectedNumbers].find((value) => !returnedNumbers.has(value));
      if (omittedValue) return { valid: false, reason: `Executive summary omitted a verified metric value (${omittedValue}).` };
    }
  }
  if (queryPlan.task === "ranking" && findings.some((finding) => finding?.data?.byDepartment || finding?.data?.byRegion) && !/\|/.test(answer)) {
    return { valid: false, reason: "Ranking response omitted a structured ranking." };
  }
  if (queryPlan.operation === "monthly_target_achievement") {
    const salesFinding = findings.find((finding) => finding?.agent === "Sales Agent");
    const winner = salesFinding?.data?.highestMonth;
    if (salesFinding?.canAnswer === false) return { valid: /cannot|can't|unavailable|no valid month/i.test(answer) };
    if (!winner || !answer.includes(winner.month) || !answer.includes(`${winner.achievementPct}%`)) {
      return { valid: false, reason: "Response does not contain the verified monthly target-achievement result." };
    }
    if (/top performing employee|employee id|ranking score/i.test(answer)) {
      return { valid: false, reason: "Employee-ranking content cannot satisfy a monthly sales aggregation." };
    }
  }
  if (queryPlan.operation === "conditional_count" && /\b(lead|leads)\b/i.test(normalizedQuestion)) {
    const marketingFinding = findings.find((finding) => finding?.agent === "Marketing Agent");
    const leadCount = marketingFinding?.data?.leadCount;
    if (marketingFinding?.canAnswer === false) return { valid: /cannot|can't|unavailable|no valid leads/i.test(answer) };
    if (leadCount === undefined || !answer.includes(String(leadCount))) {
      return { valid: false, reason: "Response does not contain the verified marketing lead count." };
    }
    if (/spend|attributed revenue|conversions/i.test(answer) && !/lead/i.test(answer)) {
      return { valid: false, reason: "Marketing lead-count response substituted unrelated metrics." };
    }
  }
  if (queryPlan.operation === "employee_ranking" && /\b(hard[- ]working|hardest[- ]working|most dedicated|best worker)\b/i.test(normalizedQuestion)
    && !/proxy|not directly measured|performance rating/i.test(answer)) {
    return { valid: false, reason: "Subjective employee ranking omitted its proxy limitation." };
  }
  const groupedFinding = findings.find((finding) => finding?.data?.selected && finding?.data?.grouping);
  if (groupedFinding) {
    const selected = groupedFinding.data.selected;
    const selectedLabel = selected.channel || selected.department || selected.region;
    if (!selectedLabel || !answer.includes(String(selectedLabel)) || !answer.includes(String(selected[groupedFinding.data.metric]))) {
      return { valid: false, reason: "Grouped ranking headline does not match the verified selected row." };
    }
  }

  return { valid: true };
}

const buildGroundedFallback = (message, findings = []) => {
  const evidence = findings.flatMap((finding) => finding?.findings || []).filter(Boolean).slice(0, 10);
  return `## Analysis of your question\n\n**${message}**\n\n${asList(evidence.length ? evidence : ["The selected analytics did not return verified findings for this request."])}`;
};

export function normalizeFollowUpQuestion(message, history = []) {
  const current = String(message || "").trim();
  if (!current) return current;
  const lastResponse = [...history].reverse().find((entry) => entry?.type === "response" || entry?.payload?.answer);
  const lastAnswer = lastResponse?.payload?.answer || lastResponse?.answer || "";
  const clarification = /clarif|which domain|specify which|need one clarification/i.test(lastAnswer);
  if (clarification && /^(hr|human resources|sales|finance|marketing|operations?|employee)\s*$/i.test(current)) {
    const pendingQuestion = [...history].reverse().find((entry) => entry?.type === "question" || entry?.message || entry?.question);
    const pendingText = pendingQuestion?.message || pendingQuestion?.question || "";
    return `${pendingText} Domain clarification answer: ${current}`;
  }
  const isFollowUp = /^why\b|^what explains\b|^what caused\b|^what is driving\b/i.test(current)
    || /\b(it|that|this|they|those|there|previous quarter|same period|again)\b/i.test(current);
  if (!isFollowUp) return current;

  const lastUserQuestion = [...history].reverse().find((entry) => {
    const text = typeof entry === "string" ? entry : String(entry?.message || entry?.question || "");
    return text.trim();
  });
  if (!lastUserQuestion) return current;

  const lastQuestionText = typeof lastUserQuestion === "string" ? lastUserQuestion : String(lastUserQuestion.message || lastUserQuestion.question || "");
  const previousResponse = [...history].reverse().find((entry) => entry?.type === "response" || entry?.payload?.answer);
  const responseText = previousResponse?.payload?.answer || previousResponse?.answer || "";
  const entitySource = `${responseText} ${lastQuestionText}`;
  const entity = entitySource.match(/\b(["']?[A-Z][A-Za-z -]{1,30})\s+(?:department|region|campaign|channel|team|process|product|area)\b/)
    || entitySource.match(/\b(?:department|region|campaign|channel|team|process|product|area)\s+(?:is\s+)?["']?([A-Za-z][A-Za-z -]{1,40})["']?/i);
  if (entity && /\b(that|this|it|they)\b/i.test(current)) {
    return `${current} Resolve the reference to ${entity[1].trim()} from the previous question: ${lastQuestionText}`;
  }

  return `${current} Previous context: ${lastQuestionText}`;
}

export async function runAiOrchestration({ userId, message, history = [] }, dependencies = {}) {
  const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const effectiveMessage = normalizeFollowUpQuestion(message, history);

  const [context, ollama] = await Promise.all([
    (dependencies.getActiveDatasetContext || getActiveDatasetContext)(userId),
    (dependencies.getOllamaStatus || getOllamaStatus)(),
  ]);

  if (!context.hasDataset) {
    return {
      success: true,
      answer: `## Analysis unavailable\n\nI can’t answer **${effectiveMessage}** because no active dataset is available. Upload and activate a dataset, then submit the question again.`,
      agentsUsed: ["Orchestrator Agent", "Executive Insight Agent"],
      insights: ["No active dataset is available."],
      recommendations: ["Upload and select a dataset before requesting data-driven analysis."],
      metadata: {
        requestId, aiStatus: ollama.status, provider: ollama.provider, model: ollama.model, dataset: null, localInterpretation: null,
        actualAgents: [
          { agent: "Orchestrator Agent", selected: true, status: "completed", resultIncludedInSynthesis: true, validationStatus: "verified" },
          ...["HR Agent", "Sales Agent", "Finance Agent", "Marketing Agent", "Operations Agent", "Data Analyst Agent"].map((agent) => ({ agent, selected: false, status: "skipped", skipReason: "No active dataset is available.", resultIncludedInSynthesis: false, validationStatus: "not_run" })),
          { agent: "Executive Insight Agent", selected: true, status: "completed_with_warnings", resultIncludedInSynthesis: true, validationStatus: "partial" },
        ],
      },
    };
  }

  const detectedIntent = detectIntent(effectiveMessage);
  const queryPlan = buildQueryPlan(effectiveMessage, context, history, detectedIntent);
  const analysisContext = applyDateFilters(context, queryPlan);

  // Ask before selecting a specialist when a materially different domain could change the answer.
  if (detectedIntent === "ambiguous") {
    const optionsText = [
      "I need one clarification before I calculate this.",
      "",
      "Which domain do you mean: **employee**, **sales**, **marketing**, or **operations** performance?",
      "",
      "I will then use the matching records and metric definitions from the active dataset.",
    ].join("\n");

    return {
      success: true,
      answer: optionsText,
      agentsUsed: ["Orchestrator Agent"],
      insights: ["Question requires domain specification."],
      recommendations: [],
      metadata: {
        requestId, aiStatus: ollama.status, provider: ollama.provider, model: ollama.model, dataset: context.dataset, queryPlan,
        actualAgents: [
          { agent: "Orchestrator Agent", selected: true, status: "completed", resultIncludedInSynthesis: true, validationStatus: "verified" },
          ...["HR Agent", "Sales Agent", "Finance Agent", "Marketing Agent", "Operations Agent", "Data Analyst Agent"].map((agent) => ({ agent, selected: false, status: "skipped", skipReason: "The question needs clarification before analysis.", resultIncludedInSynthesis: false, validationStatus: "not_run" })),
          { agent: "Executive Insight Agent", selected: false, status: "skipped", skipReason: "Clarification is needed before generating an answer.", resultIncludedInSynthesis: false, validationStatus: "not_run" },
        ],
      },
    };
  }

  const selectedAgents = selectAgents(effectiveMessage, analysisContext, detectedIntent);

  const requestTrace = {
    requestId,
    userId,
    datasetId: context.dataset?.id || null,
    originalQuestion: effectiveMessage,
    detectedIntent,
    queryPlan,
    selectedAgents,
    specialistResults: [],
    finalResponse: null,
    actualAgents: [],
  };

  // Log server-side AI pipeline debug information (excluding sensitive credentials)
  console.log(`[AI] Request ID: ${requestId}`);
  console.log(`[AI] User Question: "${effectiveMessage}"`);
  console.log(`[AI] Dataset: ${context.dataset?.fileName || "None"} (${context.dataset?.recordCount || 0} records)`);
  console.log(`[AI] Detected Intent: ${detectedIntent}`);
  console.log(`[AI] Selected Agents: ${selectedAgents.join(", ")}`);

  const executors = {
    "HR Agent": runHrAgent,
    "Sales Agent": runSalesAgent,
    "Finance Agent": runFinanceAgent,
    "Marketing Agent": runMarketingAgent,
    "Operations Agent": runOperationsAgent,
  };

  const taskRoutes = queryPlan.tasks.map((task) => ({
    ...task,
    agents: selectAgents(task.question, analysisContext, task.intent),
  }));
  const findings = [];
  const routes = taskRoutes.length > 1
    ? taskRoutes.flatMap((task) => task.agents.map((name) => ({ task: task.question, name, question: task.question })))
    : selectedAgents.map((name) => ({ task: null, name, question: effectiveMessage }));
  for (const route of routes) {
    try {
      const routeEmployeeId = route.question.match(/\b(?:employee\s*(?:id\s*)?:?\s*)?((?:EMPLOYEE|EMP|E)[-_]?\d{3,})\b/i)?.[1]?.toUpperCase();
      if (route.name === "HR Agent" && routeEmployeeId) {
        const lookup = await (dependencies.lookupEmployeeRecord || lookupEmployeeRecord)(userId, context, routeEmployeeId);
        const finding = lookup.status === "found"
          ? {
            agent: "HR Agent", available: true, canAnswer: true, intent: "employee_lookup", data: lookup,
            findings: [
              `Employee ${lookup.employeeId} is present in the active dataset${lookup.department ? ` in ${lookup.department}` : ""}${lookup.region ? ` (${lookup.region} region)` : ""}.`,
              ...[["Job role", lookup.jobRole], ["Performance rating", lookup.performanceRating], ["Job satisfaction", lookup.jobSatisfaction], ["Monthly income", lookup.monthlyIncome], ["Attrition this month", lookup.attritionThisMonth], ["Active at period end", lookup.activeAtMonthEnd], ["Legacy attrition status", lookup.attritionStatus]]
                .filter(([, value]) => value !== null && value !== undefined)
                .map(([label, value]) => `${label}: ${value}.`),
              ...(lookup.missingAttributes?.length ? [`These attributes are not present in the available employee record: ${lookup.missingAttributes.join(", ")}.`] : []),
            ],
            evidence: [{ source: "active dataset employee lookup", datasetId: context.dataset.id, employeeId: lookup.employeeId, asOfPeriod: lookup.asOfPeriod }],
            caveats: ["Only requested business attributes from the active dataset are included; no unrelated personal fields are exposed."],
          }
          : {
            agent: "HR Agent", available: lookup.status !== "not_found", canAnswer: false, intent: "employee_lookup", data: lookup,
            unsupportedReason: lookup.message || (lookup.status === "not_found" ? `Employee ${queryPlan.entities.employeeId} was not found in the active dataset.` : "Employee lookup could not be completed."),
            findings: [lookup.status === "not_found" ? `Employee ${queryPlan.entities.employeeId} was not found in the active dataset.` : lookup.message || "Employee lookup could not be completed."],
            missingData: lookup.status === "not_found" ? "No matching employee record exists in the active dataset." : lookup.message,
          };
        findings.push(route.task ? { ...finding, task: route.task } : finding);
      } else {
        const result = executors[route.name](analysisContext, route.question, requestTrace);
        findings.push(route.task ? { ...result, task: route.task } : result);
      }
    } catch (error) {
      findings.push({
        agent: route.name, available: false, canAnswer: false, status: "failed",
        unsupportedReason: `${route.name} could not complete the requested operation: ${error?.message || "analytics operation failed"}`,
        findings: [`${route.name} could not complete the requested operation. The data retrieval or calculation failed.`],
        missingData: "Analytics execution failed; no result was inferred.", ...(route.task ? { task: route.task } : {}),
      });
    }
  }
  requestTrace.specialistResults = findings;

  if (selectedAgents.length > 1 || ["cross_domain", "business_prioritization", "department_prioritization", "risk_analysis", "executive"].includes(detectedIntent) || ["risk identification", "department prioritization"].includes(queryPlan.task)) {
    const analyst = runDataAnalystAgent(analysisContext, findings, effectiveMessage, requestTrace);
    findings.push(analyst);
  }
  requestTrace.actualAgents = [];

  console.log(`[AI] Specialist Results: ${JSON.stringify(findings.map((f) => ({ agent: f.agent, canAnswer: f.canAnswer, findingsCount: f.findings?.length })))}`);

  const executive = runExecutiveAgent({ message: effectiveMessage, findings, dataset: context.dataset, context: { ...analysisContext, dataset: context.dataset }, aiStatus: ollama.status, requestTrace, queryPlan });
  console.log(`[AI] Executive Response Synthesized: "${executive.answer.substring(0, 120)}..."`);

  const validation = validateResponse({ answer: executive.answer, message: effectiveMessage, findings, queryPlan });
  if (!validation.valid) {
    console.warn(`[AI] Response validation failed (${validation.reason}). Preserving the deterministic task-specific answer and recording a warning.`);
  }

  // Deterministic analytics remain the source of truth. Validate model synthesis
  // before exposing it so it cannot add unverified numbers or causal claims.
  // The executive formatter itself is deterministic and task-aware; replacing
  // it with a flat dump of every specialist finding loses the user's intent.
  const deterministicAnswer = typeof executive.answer === "string" && executive.answer.trim()
    ? executive.answer
    : buildGroundedFallback(effectiveMessage, findings);
  let finalAnswer = deterministicAnswer;
  let responseGeneration = { status: "deterministic", reason: null };
  const structuredRiskRequest = ["business prioritization", "risk identification"].includes(queryPlan.task);
  const structuredDepartmentRequest = queryPlan.task === "department prioritization";
  if (structuredRiskRequest || structuredDepartmentRequest) {
    responseGeneration = { status: "deterministic_structured", reason: structuredRiskRequest
      ? "Risk findings and table are rendered from validated deterministic evidence to preserve domain and area provenance."
      : "Department comparison is rendered from verified, domain-scoped metrics without combining unrelated scales." };
  } else if (ollama.status === "online") {
    const generator = dependencies.createFinalAnswer || createFinalAnswer;
    const synthesisFindings = queryPlan.task === "executive summary"
      ? findings.filter((finding) => finding.agent === "Data Analyst Agent").map((finding) => ({
        agent: finding.agent,
        available: finding.available,
        canAnswer: finding.canAnswer,
        data: { summaries: finding.data?.summaries || {} },
        findings: Object.entries(finding.data?.summaries || {}).map(([domain, summary]) => summary?.available ? `${domain}: verified summary metrics are available.` : `${domain}: ${summary?.message || "unavailable"}`),
        caveats: finding.caveats,
        missingData: finding.missingData,
      }))
      : findings;
    let generated;
    try {
      generated = await generator({
        message: String(message || ""),
        history,
        dataset: context.dataset,
        schema: queryPlan.relevantDatasetColumns,
        findings: synthesisFindings,
        verifiedAnswer: deterministicAnswer,
      });
    } catch (error) {
      generated = { answer: null, status: "failed", reason: error?.message || "Configured model response generation failed." };
    }
    const modelValidation = generated?.answer
      ? validateResponse({ answer: generated.answer, message: effectiveMessage, findings, queryPlan, referenceAnswer: deterministicAnswer })
      : { valid: false, reason: generated?.reason || "The configured model did not return a final answer." };
    if (generated?.answer && modelValidation.valid) {
      finalAnswer = generated.answer;
      responseGeneration = { status: generated.status || "completed", model: generated.model || ollama.model };
    } else {
      responseGeneration = { status: generated?.answer ? "rejected" : (generated?.status || "fallback"), reason: modelValidation.reason || generated?.reason || "Generated response failed validation." };
    }
  } else {
    responseGeneration = { status: ollama.status === "offline" ? "deterministic_offline" : "deterministic", reason: ollama.status === "offline" ? "Configured Ollama service is unavailable." : null };
  }
  const specialistNames = ["HR Agent", "Sales Agent", "Finance Agent", "Marketing Agent", "Operations Agent"];
  const agentFindings = new Map(findings.map((finding) => [finding.agent, finding]));
  const executedNames = new Set(findings.map((finding) => finding.agent));
  const priorityEvidence = findings.find((finding) => finding.agent === "Data Analyst Agent")?.data?.priorities;
  const missingRiskDomains = priorityEvidence?.missingDomains || [];
  const agentStatus = (finding) => {
    if (finding?.status === "failed") return "failed";
    if (finding?.available === false || finding?.canAnswer === false || (Array.isArray(finding?.missingData) && finding.missingData.length)) return "completed_with_warnings";
    return "completed";
  };
  requestTrace.actualAgents = [
    { agent: "Orchestrator Agent", selected: true, status: "completed", resultIncludedInSynthesis: true, validationStatus: "verified" },
    ...specialistNames.map((agent) => {
      const finding = agentFindings.get(agent);
      if (!executedNames.has(agent)) {
        const domain = agent.replace(/ Agent$/, "");
        const departmentMissing = findings.find((item) => item.agent === "Data Analyst Agent")?.data?.departmentPriorities?.missingDomains || [];
        const missingDomain = structuredRiskRequest ? missingRiskDomains : structuredDepartmentRequest ? departmentMissing : [];
        const missing = missingDomain.find((item) => item.domain.toLowerCase() === domain.toLowerCase());
        return { agent, selected: false, status: "skipped", skipReason: missing ? `${missing.domain} data unavailable: ${missing.reason}` : "The request did not require this specialist.", resultIncludedInSynthesis: false, validationStatus: missing ? "unavailable" : "not_run" };
      }
      return { agent, selected: true, status: agentStatus(finding), warningReason: agentStatus(finding) === "completed_with_warnings" ? finding?.unsupportedReason || (Array.isArray(finding?.missingData) ? finding.missingData.join("; ") : finding?.missingData) || "The agent completed without fully supported findings." : null, resultIncludedInSynthesis: true, validationStatus: finding?.status === "failed" ? "failed" : finding?.canAnswer === false ? "unsupported" : "verified" };
    }),
    executedNames.has("Data Analyst Agent")
      ? { agent: "Data Analyst Agent", selected: true, status: agentStatus(agentFindings.get("Data Analyst Agent")), resultIncludedInSynthesis: true, validationStatus: agentStatus(agentFindings.get("Data Analyst Agent")) === "completed" ? "verified" : "partial" }
      : { agent: "Data Analyst Agent", selected: false, status: "skipped", skipReason: "No cross-domain synthesis was needed.", resultIncludedInSynthesis: false, validationStatus: "not_run" },
    (() => {
      const modelFailure = ["failed", "timeout", "malformed", "rejected", "fallback"].includes(responseGeneration.status);
      const coverageWarning = structuredRiskRequest && missingRiskDomains.length > 0
        || structuredDepartmentRequest && (priorityEvidence?.missingDomains?.length || 0) > 0;
      const validationWarning = !validation.valid;
      const departmentMissing = findings.find((finding) => finding.agent === "Data Analyst Agent")?.data?.departmentPriorities?.missingDomains || [];
      const warningReason = modelFailure ? responseGeneration.reason : validationWarning ? validation.reason : coverageWarning
        ? structuredRiskRequest
          ? `Risk coverage is partial. Missing domain evidence: ${missingRiskDomains.map((item) => item.domain).join(", ")}.`
          : `Department comparison is partial. Missing domain evidence: ${departmentMissing.map((item) => item.domain).join(", ")}.`
        : null;
      return { agent: "Executive Insight Agent", selected: true, status: modelFailure || validationWarning || coverageWarning ? "completed_with_warnings" : "completed", warningReason, resultIncludedInSynthesis: Boolean(finalAnswer), validationStatus: validation.valid && finalAnswer ? "verified" : "partial" };
    })(),
  ];
  requestTrace.finalResponse = finalAnswer;

  console.log(`[AI] Final Response Delivered for Request ID: ${requestId}`);

  requestTrace.finalResponse = finalAnswer;

  return {
    success: true,
    answer: finalAnswer,
    agentsUsed: ["Orchestrator Agent", ...selectedAgents, ...(findings.some((f) => f.agent === "Data Analyst Agent") ? ["Data Analyst Agent"] : []), "Executive Insight Agent"],
    insights: executive.insights,
    recommendations: executive.recommendations,
    metadata: {
      requestId,
      userId,
      datasetId: context.dataset?.id || null,
      originalQuestion: effectiveMessage,
      detectedIntent,
      selectedAgents,
      actualAgents: requestTrace.actualAgents,
      specialistResults: findings,
      finalResponse: finalAnswer,
      aiStatus: ollama.status,
      provider: ollama.provider,
      model: ollama.model,
      dataset: context.dataset,
      localInterpretation: responseGeneration.status === "completed",
      responseGeneration,
      queryPlan,
      responseValidation: validation,
      riskEvidenceValidation: priorityEvidence?.validation || null,
    },
  };
}
