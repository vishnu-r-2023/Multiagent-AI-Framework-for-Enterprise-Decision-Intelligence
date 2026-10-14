import { runExecutiveAgent } from "./agents/executiveAgent.js";
import {
  runDataAnalystAgent,
  runFinanceAgent,
  runHrAgent,
  runMarketingAgent,
  runOperationsAgent,
  runSalesAgent,
} from "./agents/specialistAgents.js";
import { getOllamaStatus } from "./ollamaClient.js";
import { getActiveDatasetContext } from "./tools/analyticsTools.js";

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
  if (/\b(needs?\s+the\s+most\s+attention|biggest\s+business\s+problem|where\s+are\s+we\s+underperforming|management\s+focus|focus\s+on\s+first|greatest\s+risk|biggest\s+business\s+risks?|most\s+important\s+issues?|priority|prioritize)\b/i.test(message)
    && !/\b(sales|revenue|finance|profit|expense|marketing|campaign|operations?|employee|attrition|satisfaction)\b/i.test(message)) {
    return "business prioritization";
  }
  return {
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
  if (intent === "cross_domain" || intent === "business_prioritization") return "Cross-domain";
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

export function detectIntent(message) {
  const text = String(message || "").trim();
  if (!text) return "ambiguous";
  const lower = text.toLowerCase();

  if (/^\s*how\s+is\s+performance\??\s*$/i.test(text)) return "ambiguous";
  if (/\b(needs?\s+the\s+most\s+attention|biggest\s+business\s+problem|where\s+are\s+we\s+underperforming|management\s+focus|focus\s+on\s+first|greatest\s+risk|biggest\s+business\s+risks?|most\s+important\s+issues?|priority|prioritize)\b/i.test(lower)
    && !/\b(sales|revenue|finance|profit|expense|marketing|campaign|operations?|employee|attrition|satisfaction)\b/i.test(lower)) {
    return "business_prioritization";
  }
  if (/\b(executive summary|overall business performance|organization summary|business performance|summary of.*business|give me an executive summary|business performance summary)\b/i.test(text)) {
    return "executive";
  }

  const categoryPatterns = [
    { domain: "hr", pattern: /\bhr\b|employee|employees|workforce|attrition|turnover|satisfaction|job role|salary|income|payroll|performance rating|employee performance|rating/ },
    { domain: "sales", pattern: /sales|revenue|region|territory|target|attainment|product|orders|pipeline/ },
    { domain: "finance", pattern: /finance|expenses?|profit|margin|budget|cost|spending|net profit/ },
    { domain: "marketing", pattern: /marketing|campaign|channel|conversion|lead|roi|spend|clicks|impressions|visitors/ },
    { domain: "operations", pattern: /operations?|efficiency|bottleneck|utilization|defect|delivery|inventory|downtime|cycle time|capacity/ },
  ];

  const matches = categoryPatterns.filter(({ pattern }) => pattern.test(lower)).map(({ domain }) => domain);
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
  if (!matches.length && /\b(risk|risks|underperform|business problem|attention)\b/i.test(lower)) {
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
  } else if (intent === "cross_domain" || intent === "executive" || intent === "business_prioritization") {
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

export function validateResponse({ answer, message, findings, queryPlan = {} }) {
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

  if (queryPlan.task === "business prioritization" && !(/overall assessment/i.test(answer) && /evidence/i.test(answer))) {
    return { valid: false, reason: "Prioritization response omitted its assessment or evidence section." };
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
  const evidence = findings.flatMap((finding) => finding?.evidence || finding?.findings || []).filter(Boolean).slice(0, 6);
  return `I could not safely format a complete answer to **${message}**. The verified evidence available is:\n\n${asList(evidence.length ? evidence : ["No verified evidence was returned by the selected analytics."])}\n\nNo additional conclusion was added.`;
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

export async function runAiOrchestration({ userId, message, history = [] }) {
  const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const effectiveMessage = normalizeFollowUpQuestion(message, history);

  const [context, ollama] = await Promise.all([getActiveDatasetContext(userId), getOllamaStatus()]);

  if (!context.hasDataset) {
    return {
      success: true,
      answer: "## Executive Summary\nNo active dataset is available for data-driven analysis. Upload and select a dataset first.\n\n## Key Findings\n- Insufficient data is available to determine this.\n\n## Recommendations\n- Upload a CSV or enterprise XLSX dataset, then ask your question again.",
      agentsUsed: ["Orchestrator Agent", "Executive Insight Agent"],
      insights: ["No active dataset is available."],
      recommendations: ["Upload and select a dataset before requesting data-driven analysis."],
      metadata: { requestId, aiStatus: ollama.status, provider: ollama.provider, model: ollama.model, dataset: null, localInterpretation: null },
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
      metadata: { requestId, aiStatus: ollama.status, provider: ollama.provider, model: ollama.model, dataset: context.dataset, queryPlan },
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

  const findings = selectedAgents.map((name) => executors[name](analysisContext, effectiveMessage, requestTrace));
  requestTrace.specialistResults = findings;

  if (selectedAgents.length > 1 || detectedIntent === "cross_domain" || detectedIntent === "business_prioritization" || detectedIntent === "executive") {
    const analyst = runDataAnalystAgent(analysisContext, findings, effectiveMessage, requestTrace);
    findings.push(analyst);
  }
  requestTrace.actualAgents = findings.map((finding) => ({
    agent: finding.agent,
    selected: selectedAgents.includes(finding.agent) || finding.agent === "Data Analyst Agent",
    status: finding.available === false ? "unavailable" : finding.canAnswer === false ? "unsupported" : "completed",
    resultIncludedInSynthesis: true,
    validationStatus: finding.available === false ? "failed" : finding.canAnswer === false ? "unsupported" : "verified",
  }));

  console.log(`[AI] Specialist Results: ${JSON.stringify(findings.map((f) => ({ agent: f.agent, canAnswer: f.canAnswer, findingsCount: f.findings?.length })))}`);

  const executive = runExecutiveAgent({ message: effectiveMessage, findings, dataset: context.dataset, context: analysisContext, aiStatus: ollama.status, requestTrace, queryPlan });
  console.log(`[AI] Executive Response Synthesized: "${executive.answer.substring(0, 120)}..."`);

  const validation = validateResponse({ answer: executive.answer, message: effectiveMessage, findings, queryPlan });
  if (!validation.valid) {
    console.warn(`[AI] Response validation failed (${validation.reason}). Returning verified evidence fallback.`);
  }

  // Keep the final answer deterministic: optional language-model prose must not add
  // unverified numbers or causal explanations to the measured result.
  const finalAnswer = validation.valid ? executive.answer : buildGroundedFallback(effectiveMessage, findings);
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
      localInterpretation: false,
      queryPlan,
      responseValidation: validation,
    },
  };
}
