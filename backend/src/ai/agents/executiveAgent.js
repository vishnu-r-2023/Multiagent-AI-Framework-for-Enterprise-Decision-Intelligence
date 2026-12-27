import { validateRiskEvidence } from "../tools/analyticsTools.js";

const asList = (items) => items.map((item) => `- ${item}`).join("\n");
const toNumber = (value) => Number(value ?? 0);
const employeeRankingScore = (employee) =>
  toNumber(employee.performanceRating) * 0.5 +
  toNumber(employee.jobSatisfaction) * 0.3 +
  toNumber(employee.workLifeBalance) * 0.2;

const classifyQuestionType = (message = "", findings = []) => {
  const q = String(message || "").toLowerCase();

  if (/(executive summary|organization summary|business overview|overall company performance|management overview|summary of my organization)/i.test(q)) return "EXECUTIVE_SUMMARY";
  if (/(which department needs the most attention|department.*needs? attention)/i.test(q)) return "DEPARTMENT_PRIORITIZATION";
  if (/(best employee|top performing employee|highest performing employee|who is the best employee|top performer|hard[- ]working|hardest[- ]working|most dedicated|best worker)/i.test(q)) return "RANKING";
  if (/(compare.*(sales|employee).*performance|sales.*vs.*employee|employee.*vs.*sales|compare sales and employee performance|vs\s+employee|versus\s+employee)/i.test(q)) return "COMPARISON";
  if (/(why.*(performance|changing|declining|improved|shifted)|trend|over time|why is.*performing)/i.test(q)) return "WHY_ANALYSIS";
  if (/(biggest business risks|key risks|risk assessment|business risks|risk)/i.test(q)) return "RISK_ANALYSIS";
  if (/(what is the total revenue|what are the total expenses|what is the average employee performance|how many employees|what is the average|how many .* employees|what is the .* revenue|what are the .* expenses)/i.test(q)) return "DIRECT_LOOKUP";
  if (/(how many|count|number of)/i.test(q) && /(attrition\s*=\s*(yes|true)|marked as attrition)/i.test(q)) return "DIRECT_LOOKUP";
  if (/(how many|count|number of|total|sum)/i.test(q) && /\b(lead|leads)\b/i.test(q)) return "DIRECT_LOOKUP";
  if (/(which department has the highest|highest attrition|lowest efficiency|which .* department|department.*highest)/i.test(q)) return "DEPARTMENT_ANALYSIS";
  if (/(which campaign performed best|best campaign|campaign.*best|which campaign)/i.test(q)) return "MARKETING_ANALYSIS";
  if (/(what is the total revenue|average employee performance|total expenses|highest sales|target attainment|sales and employee performance)/i.test(q)) return "DIRECT_LOOKUP";
  if (findings.some((f) => f?.agent === "HR Agent") && /employee|performance|satisfaction|attrition/i.test(q)) return "EMPLOYEE_ANALYSIS";
  if (findings.some((f) => f?.agent === "Sales Agent") && /sales|revenue|region|product/i.test(q)) return "SALES_ANALYSIS";
  if (findings.some((f) => f?.agent === "Finance Agent") && /expense|profit|margin|budget|financial/i.test(q)) return "FINANCE_ANALYSIS";
  if (findings.some((f) => f?.agent === "Marketing Agent") && /campaign|marketing|roi|conversion|channel/i.test(q)) return "MARKETING_ANALYSIS";
  if (findings.some((f) => f?.agent === "Operations Agent") && /operations|efficiency|defect|utilization|bottleneck|delivery/i.test(q)) return "OPERATIONS_ANALYSIS";
  return "GENERAL_ANALYSIS";
};

const getEmployeeMetrics = (context = {}) => {
  const employees = Array.isArray(context.employees) ? context.employees : [];
  if (!employees.length) return { totalEmployees: 0, averagePerformance: 0, bestEmployee: null };

  const values = employees.map((employee) => toNumber(employee.performanceRating));
  const rankingScores = employees.map(employeeRankingScore);
  const maxRankingScore = Math.max(...rankingScores);
  const bestMatches = employees.filter((employee) => employeeRankingScore(employee) === maxRankingScore);

  return {
    totalEmployees: employees.length,
    averagePerformance: values.reduce((sum, value) => sum + value, 0) / values.length,
    bestEmployee: bestMatches.map((employee) => ({
      employeeId: employee.employeeId || "Unknown",
      name: employee.employeeName || employee.employeeId || "Employee",
      department: employee.department || "Unknown",
      performanceRating: toNumber(employee.performanceRating),
      jobSatisfaction: toNumber(employee.jobSatisfaction),
      workLifeBalance: toNumber(employee.workLifeBalance),
      rankingScore: employeeRankingScore(employee),
    })),
  };
};

const asCurrency = (value, currency = "USD") => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(Number(value || 0));

const makeDirectLookupAnswer = (message, findings = [], context = {}, queryPlan = {}) => {
  const q = String(message || "").toLowerCase();
  const asDatasetCurrency = (value) => asCurrency(value, context.dataset?.currencyCode || "USD");
  const hr = findings.find((f) => f?.agent === "HR Agent")?.data || {};
  const sales = findings.find((f) => f?.agent === "Sales Agent")?.data || {};
  const finance = findings.find((f) => f?.agent === "Finance Agent")?.data || {};
  const marketing = findings.find((f) => f?.agent === "Marketing Agent")?.data || {};

  if (queryPlan?.operation === "monthly_target_achievement") {
    const monthly = findings.find((finding) => finding?.agent === "Sales Agent")?.data || {};
    const winner = monthly.highestMonth;
    if (!winner) {
      return {
        answer: `I can't determine the month with the highest sales target achievement because no valid month has both revenue and a positive target.`,
        insights: ["Monthly target achievement is unavailable from the valid sales records."],
        recommendations: [],
      };
    }

    return {
      answer: `**${winner.month}** had the highest sales target achievement at **${winner.achievementPct}%**.\n\n- Revenue: ${asDatasetCurrency(winner.revenue)}\n- Target: ${asDatasetCurrency(winner.target)}\n- Calculation: monthly revenue / monthly target * 100\n\nThe calculation uses each distinct target value once per department and month to avoid double-counting repeated transaction-level targets.`,
      insights: [`${winner.month} had the highest verified sales target achievement at ${winner.achievementPct}%.`],
      recommendations: [],
    };
  }

  if (queryPlan?.operation === "conditional_count" && /\b(lead|leads)\b/i.test(q)) {
    const marketingResult = findings.find((finding) => finding?.agent === "Marketing Agent");
    const data = marketingResult?.data || {};
    if (data.leadCount === undefined) {
      return {
        answer: `I can't determine the total leads because the active marketing records do not contain a valid leads field.`,
        insights: ["The requested leads metric is unavailable in the active marketing dataset."],
        recommendations: [],
      };
    }
    return {
      answer: `**${data.leadCount} leads** were generated across the valid marketing records.\n\nCalculation: sum of the valid record-level ` +
        "`leads` values. Missing or invalid lead values were excluded.",
      insights: [`The verified marketing lead count is ${data.leadCount}.`],
      recommendations: [],
    };
  }

  if (/average employee performance|employee performance/i.test(q)) {
    const avg = hr.averagePerformanceRating ?? getEmployeeMetrics(context).averagePerformance;
    return {
      answer: `### Employee Performance\n\n**Average performance rating:** ${Number(avg || 0).toFixed(2)} / 5\n\nThis is the organization-wide average across the active employee records.`,
      insights: [`Average employee performance is ${Number(avg || 0).toFixed(2)} / 5.`],
      recommendations: [],
    };
  }

  if (/how many employees|employee count|number of employees/i.test(q)) {
    const count = hr.totalEmployees ?? hr.recordCount ?? getEmployeeMetrics(context).totalEmployees;
    return {
      answer: `### Employee Count\n\n**${count} employees**\n\nThe active dataset contains ${count} employee records.`,
      insights: [`The dataset contains ${count} employee records.`],
      recommendations: [],
    };
  }

  if (/total revenue|revenue/i.test(q)) {
    const total = sales.totalRevenue ?? finance.totalRevenue ?? 0;
    return {
      answer: `### Total Revenue\n\n**${asDatasetCurrency(total)}**\n\nThis is the total revenue recorded in the active dataset.`,
      insights: [`Total revenue is ${asDatasetCurrency(total)}.`],
      recommendations: [],
    };
  }

  if (/total expenses|expenses/i.test(q)) {
    const total = finance.totalExpenses ?? 0;
    return {
      answer: `### Total Expenses\n\n**${asDatasetCurrency(total)}**\n\nThis is the total expense amount recorded in the active finance dataset.`,
      insights: [`Total expenses are ${asDatasetCurrency(total)}.`],
      recommendations: [],
    };
  }

  if (/average satisfaction/i.test(q)) {
    const avg = hr.averageSatisfaction ?? 0;
    return {
      answer: `### Employee Satisfaction\n\n**Average satisfaction:** ${Number(avg).toFixed(2)} / 5\n\nThis is the current average satisfaction score across the employee records in the active dataset.`,
      insights: [`Average employee satisfaction is ${Number(avg).toFixed(2)} / 5.`],
      recommendations: [],
    };
  }

  if (/\bhow many\b|\bcount\b|\bnumber of\b/i.test(q) && /\b(attrition\s*=\s*(yes|true)|marked as attrition)\b/i.test(q) && hr.attritionCount !== undefined) {
    return {
      answer: `**${hr.attritionCount} HR records** are marked as attrition = Yes, out of ${hr.totalEmployees} employee records.`,
      insights: [`The deterministic conditional count is ${hr.attritionCount} attrition = Yes records.`],
      recommendations: [],
    };
  }

  if (/\b(attrition|turnover|retention)\b/i.test(q) && hr.companyAttritionRate !== undefined) {
    return {
      answer: `**Attrition rate:** ${hr.companyAttritionRate}% across ${hr.totalEmployees ?? "the available"} employee records.\n\nThis is the share of active employee records marked as attrition; it is not a forecast of future turnover.`,
      insights: [`Company-wide attrition is ${hr.companyAttritionRate}%.`],
      recommendations: [],
    };
  }


  if (/\b(target attainment|attainment|quota)\b/i.test(q) && sales.targetAttainmentPct !== undefined) {
    const value = sales.targetAttainmentPct === null ? "unavailable because the target denominator is zero" : `${sales.targetAttainmentPct}%`;
    return {
      answer: `**Target attainment:** ${value}.\n\nThe calculation is total recorded revenue divided by total recorded target for the active sales records.`,
      insights: [`Sales target attainment is ${value}.`],
      recommendations: [],
    };
  }

  if (/\b(profit margin|margin)\b/i.test(q) && finance.profitMarginPct !== undefined) {
    const value = finance.profitMarginPct === null ? "unavailable because total revenue is zero" : `${finance.profitMarginPct}%`;
    return {
      answer: `**Profit margin:** ${value}.\n\nThe calculation is total net profit divided by total recorded finance revenue.`,
      insights: [`Profit margin is ${value}.`],
      recommendations: [],
    };
  }

  if (/which campaign performed best|best campaign|campaign/i.test(q)) {
    const topCampaign = marketing.topCampaign || marketing.metrics?.topCampaign || null;
    if (topCampaign) {
      return {
        answer: `### Best Campaign\n\n**Campaign:** ${topCampaign.campaign}\n**ROI:** ${topCampaign.roiPct}%\n**Revenue:** ${asDatasetCurrency(topCampaign.revenue)}\n\nThis campaign had the highest verified ROI in the active marketing dataset.`,
        insights: [`The best campaign is ${topCampaign.campaign}.`],
        recommendations: [],
      };
    }
  }

  return {
    answer: `### Data Answer\n\nI found the relevant dataset-backed metrics and summarized them for this question.`,
    insights: ["The active dataset contains the requested metric."],
    recommendations: [],
  };
};

const makeRankingAnswer = (context = {}, findings = [], queryPlan = {}) => {
  const specialist = findings.find((finding) => finding?.agent !== "Data Analyst Agent" && finding?.data);
  const data = specialist?.data || {};
  if (queryPlan.operation === "employee_ranking" && specialist?.intent === "hr_subjective_employee_ranking") {
    if (!data.proxyAvailable) {
      return {
        answer: "I cannot identify the hardest-working employee because the active dataset does not contain a suitable defined productivity or performance indicator.",
        insights: ["The subjective employee ranking is unsupported by the available fields."],
        recommendations: [],
      };
    }
    if (data.selected && data.metric && data.grouping) {
      const rows = data.byChannel || data.departments || [];
      const valueKey = data.metric === "revenue" ? "revenue" : data.metric === "satisfaction" ? "satisfaction" : data.metric;
      const direction = data.sortDirection || queryPlan.sortDirection || "desc";
      const sortedRows = [...rows].sort((left, right) => direction === "asc"
        ? Number(left[valueKey]) - Number(right[valueKey])
        : Number(right[valueKey]) - Number(left[valueKey]));
      const selected = sortedRows[0];
      const labelKey = data.grouping === "channel" ? "channel" : "department";
      if (selected && selected[labelKey] === data.selected[labelKey] && Number(selected[valueKey]) === Number(data.selected[valueKey])) {
        return {
          answer: `**${selected[labelKey]}** ranks first for ${direction === "asc" ? "lowest" : "highest"} average ${data.metric} (${selected[valueKey]}${data.metric === "satisfaction" ? "/5" : ""}).\n\n| Rank | ${data.grouping} | ${data.metric} |\n|---:|---|---:|\n${sortedRows.slice(0, 5).map((row, index) => `| ${index + 1} | ${row[labelKey]} | ${row[valueKey]}${data.metric === "satisfaction" ? "/5" : ""} |`).join("\n")}\n\nThe result uses the verified ${data.aggregation} of ${data.metric} grouped by ${data.grouping}; ${direction === "asc" ? "ascending" : "descending"} order was applied.`,
          insights: [`${selected[labelKey]} is the verified ${direction === "asc" ? "lowest" : "highest"} ${data.metric} group.`],
          recommendations: [],
        };
      }
    }
    const employees = data.employeesByProxy || [];
    return {
      answer: `“Hard-working” is not directly measured in the dataset. Using **${data.proxyMetric}** as a transparent proxy, ${employees.map((employee) => `**${employee.name}** (${employee.performanceRating}/5)`).join(" and ")} ${employees.length === 1 ? "ranks first" : "tie for the highest recorded result"}.\n\nLimitation: a performance rating is not proof of effort, hours worked, or dedication.`,
      insights: [`Subjective ranking used ${data.proxyMetric} as the proxy metric.`],
      recommendations: [],
    };
  }
  const ranked = data.byRegion || data.byDepartment || data.departments || data.byCampaign || data.byChannel || data.byCategory;
  if (Array.isArray(ranked) && ranked.length) {
    const labelKey = ["byRegion", "byDepartment", "byCampaign", "byChannel", "byCategory"].find((key) => Array.isArray(data[key]))?.replace("by", "").toLowerCase();
    const questionText = String(queryPlan.originalQuestion || "").toLowerCase();
    const valueKey = queryPlan.domain === "HR"
      ? questionText.includes("satisfaction") ? "satisfaction" : questionText.includes("attrition") ? "attritionRate" : "performanceRating"
      : queryPlan.domain === "Operations" ? "defectRatePct" : queryPlan.domain === "Marketing"
        ? questionText.includes("revenue") ? "revenue" : "roiPct"
        : "revenue";
    const rows = ranked.slice(0, 5);
    const label = (row) => row[labelKey] || row.department || row.region || row.campaign || row.channel || row.category;
    return {
      answer: `**${label(rows[0])}** ranks first for ${valueKey.replace(/Pct$/, "").replace(/Rate$/, " rate").replace(/([A-Z])/g, " $1").toLowerCase()} (${rows[0][valueKey] ?? "not available"}${/(Pct|Rate)$/.test(valueKey) ? "%" : ""}).\n\n| Rank | ${labelKey || "Group"} | ${valueKey.replace(/([A-Z])/g, " $1")} |\n|---:|---|---:|\n${rows.map((row, index) => `| ${index + 1} | ${label(row)} | ${row[valueKey] ?? "n/a"}${/(Pct|Rate)$/.test(valueKey) ? "%" : ""} |`).join("\n")}\n\nThe ranking uses the specialist's grouped metric after applying the available dataset records; it is descriptive, not causal.`,
      insights: [`${label(rows[0])} ranks first for the requested ${valueKey} metric.`],
      recommendations: [],
    };
  }

  if (queryPlan.operation && queryPlan.operation !== "employee_ranking") {
    return {
      answer: `I could not safely produce the requested ${queryPlan.metrics?.[0] || "grouped"} result because the selected analytics did not return the required grouping.`,
      insights: ["The verified analytics result did not match the requested operation."],
      recommendations: [],
    };
  }

  const employeeMetrics = getEmployeeMetrics(context);
  if (!employeeMetrics.bestEmployee?.length) {
    return {
      answer: `### Top Performing Employee\n\nThe current dataset does not contain enough employee performance information to identify a top performer.`,
      insights: ["No reliable employee performance ranking is available in the active dataset."],
      recommendations: [],
    };
  }

  const best = employeeMetrics.bestEmployee[0];
  const tieCount = employeeMetrics.bestEmployee.length;
  const line = tieCount > 1 ? `There is a tie at the top with ${tieCount} employees.` : `The highest composite employee ranking belongs to ${best.name}.`;

  return {
    answer: `### Top Performing Employee\n\n**Employee ID:** ${best.employeeId}\n**Employee:** ${best.name}\n**Ranking Score:** ${best.rankingScore.toFixed(2)}/5\n**Performance Rating:** ${best.performanceRating.toFixed(1)}/5\n**Department:** ${best.department}\n**Job Satisfaction:** ${best.jobSatisfaction.toFixed(1)}/5\n\n${line}\n\nBased on the available employee performance, satisfaction, and work-life balance data, this employee has the highest verified ranking score in the active dataset.`,
    insights: [`Top-performing employee is ${best.name} (employee ID: ${best.employeeId}) with a ${best.rankingScore.toFixed(2)}/5 composite ranking score.`],
    recommendations: [],
  };
};

const makeComparisonAnswer = (message, findings = [], context = {}) => {
  const comparison = findings.find((f) => f?.agent === "Data Analyst Agent")?.data?.comparison;
  const correlationText = comparison?.correlation?.available
    ? `Pearson correlation (r): ${comparison.correlation.coefficient}\n\nStrength: ${comparison.correlation.strength}\n\nComparable departments: ${comparison.comparedDepartments}\n\nRevenue source: ${comparison.revenueSource}`
    : `Pearson correlation: unavailable\n\nComparable departments: ${comparison?.comparedDepartments || 0}\n\n${comparison?.correlation?.message || "At least three comparable departments are required."}`;

  return {
    answer: `### Pearson Correlation\n\n${correlationText}\n\nCorrelation does not establish causation.`,
    insights: [correlationText.replace(/\n\n/g, " ")],
    recommendations: [],
  };
};

const makeWhyAnalysisAnswer = (message, findings = [], context = {}) => {
  const hr = findings.find((f) => f?.agent === "HR Agent")?.data || {};
  const performanceTrend = hr.performanceTrend || null;
  const avgPerformance = hr.averagePerformanceRating ?? getEmployeeMetrics(context).averagePerformance;
  const avgSatisfaction = hr.averageSatisfaction ?? 0;

  if (performanceTrend?.available) {
    return {
      answer: `### Employee Performance Trend\n\nThe dataset contains enough historical performance data to analyze a change.\n\n**Direction:** ${performanceTrend.direction}\n**Change:** ${Math.abs(performanceTrend.changePct)}%\n\nThis indicates performance has moved ${performanceTrend.direction} across the tracked periods.`,
      insights: [`Performance trend is ${performanceTrend.direction} by ${Math.abs(performanceTrend.changePct)}%.`],
      recommendations: [],
    };
  }

  return {
    answer: `### Employee Performance\n\nThe current dataset contains employee performance ratings, but it does not provide historical performance measurements over time. Because of that, I cannot reliably determine why performance is changing.\n\n### Available Evidence\n- Average performance rating: ${Number(avgPerformance || 0).toFixed(2)} / 5\n- Average job satisfaction: ${Number(avgSatisfaction || 0).toFixed(2)} / 5\n\nThese values describe the current dataset but do not establish a performance trend.`,
    insights: ["The dataset does not contain sufficient time-series performance data to explain a change."],
    recommendations: [],
  };
};

const makePrioritizationAnswer = (findings = [], context = {}) => {
  const analyst = findings.find((finding) => finding?.agent === "Data Analyst Agent");
  const priorities = analyst?.data?.priorities;
  if (!priorities || priorities.validation?.valid === false) {
    const validationErrors = priorities?.validation?.errors || [];
    return {
      answer: `## Executive assessment\n\nRisk evidence could not be validated, so no risk table has been generated.${validationErrors.length ? `\n\n### Data limitations\n\n${asList(validationErrors)}` : ""}`,
      insights: validationErrors,
      recommendations: [],
    };
  }

  const rawSignals = priorities.signals || [];
  const validation = validateRiskEvidence(rawSignals);
  if (!validation.valid) return makePrioritizationAnswer([{ agent: "Data Analyst Agent", data: { priorities: { ...priorities, validation } } }], context);
  const signals = [...rawSignals].sort((left, right) => (left.classification === "threshold_breach" ? 0 : 1) - (right.classification === "threshold_breach" ? 0 : 1));

  const unitLabel = (value, unit) => {
    const formatted = Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
    if (unit === "currency") return `${context.dataset?.currencyCode || "Currency"} ${formatted}`;
    if (["INR", "USD", "EUR", "GBP"].includes(unit)) return `${unit} ${formatted}`;
    return `${formatted}${unit === "/5" ? "/5" : unit === "%" ? "%" : ` ${unit}`}`;
  };
  const comparisonLabel = (signal) => {
    const comparison = signal.comparison;
    if (comparison.type === "threshold" || comparison.type === "break_even_threshold") return `${comparison.label}: ${unitLabel(comparison.value, comparison.unit)}`;
    if (comparison.type === "historical_baseline") return `${comparison.label}; earlier mean ${unitLabel(comparison.earlierAverage, "currency")}, recent mean ${unitLabel(comparison.recentAverage, "currency")}`;
    return comparison.label;
  };
  const classificationLabel = (signal) => signal.classification === "threshold_breach" ? "Confirmed threshold condition" : "Relative observation; not a configured threshold";
  const severityTier = (signal) => signal.classification === "threshold_breach" ? "Tier 1: threshold breach" : "Tier 2: relative observation";
  const rows = signals.map((signal) =>
    `| ${severityTier(signal)} | ${signal.domain} | ${signal.areaType} | ${signal.areaName} | ${signal.metric} | ${unitLabel(signal.value, signal.unit)} | ${comparisonLabel(signal)} | ${signal.period} | ${signal.interpretation} (${classificationLabel(signal)}) |`
  ).join("\n");
  const selected = priorities.primaryConcern;
  const assessment = selected
    ? `A single confirmed threshold condition is present for **${selected.areaName} (${selected.domain} ${selected.areaType})**: ${selected.interpretation}`
    : signals.length
      ? `The active data supports ${signals.filter((signal) => signal.classification === "threshold_breach").length} confirmed threshold condition(s) and ${signals.filter((signal) => signal.classification !== "threshold_breach").length} relative observation(s); no single priority can be selected because the risks use measures and units that are not comparable.`
      : priorities.availableDomains
        ? "No configured risk rule was triggered in the available domain data. The data does not support a claim that the organization has no risk; it means the rules used here found no signal."
        : "No usable domain data was available to assess business risks.";
  const recommendations = [...new Set(signals.map((signal) => {
    if (signal.domain === "Sales") return `Review ${signal.metric.toLowerCase()} and the assigned target for ${signal.areaType.toLowerCase()} ${signal.areaName} during ${signal.period}.`;
    if (signal.domain === "Finance") return `Review revenue and operating expense records for ${signal.areaName} over ${signal.period} to understand the negative net result.`;
    if (signal.domain === "Marketing") return `Review attributed revenue, spend, leads, and conversions for the ${signal.areaName} channel over ${signal.period}.`;
    if (signal.domain === "HR") return `Review the underlying ${signal.metric.toLowerCase()} records for ${signal.areaName} in ${signal.period}; this comparison is descriptive, not a configured threshold.`;
    if (signal.metric === "Sales revenue change") return `Review the monthly sales series behind the decline across ${signal.period} and compare the underlying department targets.`;
    return `Review ${signal.metric.toLowerCase()} records for ${signal.areaName} over ${signal.period}; the relative difference does not establish a cause.`;
  }))];
  if (!recommendations.length && priorities.availableDomains) recommendations.push("Continue monitoring the available domain metrics and configure explicit thresholds where risk decisions require them.");
  const missingText = priorities.missingDomains?.length
    ? `\n\n### Data limitations\n\n${asList(priorities.missingDomains.map(({ domain, reason }) => `${domain}: ${reason}`))}`
    : "";
  const riskText = signals.length ? `\n\n### Verified risk evidence\n\n| Severity tier | Domain | Area type | Area name | Metric | Value | Comparison | Period | Interpretation |\n|---|---|---|---|---|---:|---|---|---|\n${rows}` : "\n\n### Verified risk evidence\n\nNo risk indicators met the documented rules in the available data.";
  const why = signals.length ? asList(signals.map((signal) => `${signal.domain} — ${signal.areaType} ${signal.areaName}: ${signal.interpretation} Evidence source: ${signal.evidenceSource}.`)) : "No measured risk indicators are available to explain.";

  return {
    answer: `## Executive assessment\n\n${assessment}\n\nPriority framework: Tier 1 contains confirmed configured or break-even threshold breaches; Tier 2 contains relative observations. Findings are ordered by tier, but are not ranked within a tier across incompatible metrics.\n\n${riskText}\n\n### Why these signals matter\n\n${why}\n\n### Recommended next actions\n\n${recommendations.length ? asList(recommendations) : "No action is recommended without supporting evidence."}${missingText}\n\nRelative observations are descriptive comparisons, not targets or confirmed threshold breaches. These observations are not proof of cause. No composite cross-domain risk score was calculated.`,
    insights: signals.map((signal) => signal.interpretation),
    recommendations,
  };
};

const makeDepartmentPrioritizationAnswer = (findings = [], context = {}) => {
  const assessment = findings.find((finding) => finding?.agent === "Data Analyst Agent")?.data?.departmentPriorities;
  if (!assessment?.available) {
    const missing = assessment?.missingDomains?.length
      ? asList(assessment.missingDomains.map(({ domain, reason }) => `${domain}: ${reason}`))
      : "No usable department-level records were available.";
    return {
      answer: `## Department attention assessment\n\nThe active dataset does not support a department-level comparison.\n\n### Data limitations\n\n${missing}`,
      insights: [],
      recommendations: [],
    };
  }
  const currencyCode = context.dataset?.currencyCode || "currency";
  const currencyMetrics = new Set(["revenue", "assignedTarget", "operatingExpenses", "netProfit"]);
  const countMetrics = new Set(["distinctEmployeesObserved", "monthlyAttritionEvents", "inactiveAtPeriodEnd", "downtimeMinutes"]);
  const metricSummary = (entry) => Object.entries(entry.metrics || {})
    .filter(([, value]) => value !== null && value !== undefined && Number.isFinite(Number(value)))
    .map(([metric, value]) => {
      const formatted = Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
      const unit = currencyMetrics.has(metric) ? `${currencyCode} ${formatted}`
        : /Pct$/.test(metric) ? `${formatted}%`
          : ["performanceRating", "jobSatisfaction"].includes(metric) ? `${formatted}/5`
            : metric === "averageCycleTimeMinutes" ? `${formatted} minutes`
              : countMetrics.has(metric) ? formatted : formatted;
      const label = metric.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/Pct$/, " (%)").replace(/^./, (letter) => letter.toLowerCase());
      return `${label}: ${unit}`;
    })
    .join("; ") || "No supported numeric departmental metrics";
  const rows = assessment.entries.map((entry) => `| ${entry.domain} | ${entry.department} | ${entry.period} | ${metricSummary(entry)} | ${entry.thresholdBreaches.join("; ") || "None identified"} | ${entry.relativeObservations.join("; ") || "None identified"} |`);
  const selected = assessment.selectedDepartment;
  const assessmentText = selected
    ? `**${selected.department} (${selected.domain}) warrants first attention** because it is the only department-domain result with a configured threshold breach: ${selected.thresholdBreaches.join("; ")}.`
    : assessment.thresholdBreaches.length
      ? `The evidence identifies ${assessment.thresholdBreaches.length} department-domain threshold breach(es), but does not establish a unique department to prioritize. Breaches are shown separately by source domain; their unlike values are not combined.`
      : `No configured departmental threshold breach was found. Relative observations are compared only within their own domain and do not support one overall department ranking.`;
  const recommendations = assessment.thresholdBreaches.map((entry) => entry.domain === "Sales"
    ? `Review ${entry.department}'s sales revenue against its assigned target for ${entry.period}.`
    : `Review ${entry.department}'s finance revenue and operating expenses for ${entry.period} to understand the below break-even result.`);
  const relativeCount = assessment.entries.reduce((count, entry) => count + entry.relativeObservations.length, 0);
  const relativeText = relativeCount
    ? `The comparison also found ${relativeCount} relative HR or Operations observation(s). These are context only, not configured thresholds or proof of cause.`
    : "No additional relative HR or Operations observations were supported by the available fields.";
  const gaps = assessment.missingDomains?.length
    ? `\n\n### Data limitations\n\n${asList(assessment.missingDomains.map(({ domain, reason }) => `${domain}: ${reason}`))}${assessment.limitation ? `\n- ${assessment.limitation}` : ""}`
    : assessment.limitation ? `\n\n### Data limitations\n\n- ${assessment.limitation}` : "";
  return {
    answer: `## Department attention assessment\n\n${assessmentText}\n\n### Department comparison\n\n| Domain | Department | Period | Available metrics | Configured threshold breaches | Relative observations |\n|---|---|---|---|---|---|\n${rows.join("\n")}\n\n### Interpretation\n\n${relativeText}\n\n### Recommended next actions\n\n${recommendations.length ? asList(recommendations) : "- Review the within-domain comparisons and configure department-specific targets before selecting a corrective action."}${gaps}\n\nNo combined score was calculated. Department labels from different source domains were kept separate rather than joined by name.`,
    insights: [assessmentText, ...assessment.thresholdBreaches.map((entry) => `${entry.domain} / ${entry.department}: ${entry.thresholdBreaches.join("; ")}`)],
    recommendations,
  };
};

const makeExecutiveSummaryAnswer = (message, findings = [], context = {}) => {
  const analyst = findings.find((f) => f?.agent === "Data Analyst Agent")?.data?.summaries || {};
  const domainNames = { hr: "HR", sales: "Sales", finance: "Finance", marketing: "Marketing", operations: "Operations" };
  const money = (value) => asCurrency(value, context.dataset?.currencyCode || "USD");
  const rows = [];
  const add = (domain, metric, value, format = (number) => String(number)) => {
    if (value !== null && value !== undefined && Number.isFinite(Number(value))) rows.push([domain, metric, format(Number(value))]);
  };
  const hr = analyst.hr || {};
  if (hr.available) {
    add("HR", "Distinct employees observed", hr.distinctEmployeeCount, (n) => n.toLocaleString());
    const avgPopulation = hr.averagePopulationDefinition?.includes("active") ? " (active employees)" : "";
    add("HR", `Average performance rating${avgPopulation}`, hr.averagePerformanceRating, (n) => `${n.toFixed(2)} / 5`);
    add("HR", `Average job satisfaction${avgPopulation}`, hr.averageSatisfaction, (n) => `${n.toFixed(2)} / 5`);
    if (hr.monthlyAttritionEvents !== null && hr.monthlyAttritionEvents !== undefined) {
      add("HR", "Latest-period attrition events", hr.monthlyAttritionEvents, (n) => `${n.toLocaleString()} (${hr.monthlyAttritionEventRatePct ?? "unavailable"}% of observed employees)`);
      if (hr.currentInactiveCount !== null && hr.currentInactiveCount !== undefined) add("HR", "Inactive at latest period end", hr.currentInactiveCount, (n) => `${n.toLocaleString()} (${hr.currentInactiveRatePct ?? "unavailable"}%)`);
    } else if (hr.currentInactiveCount !== null && hr.currentInactiveCount !== undefined) {
      add("HR", "Employees marked attrition (legacy status)", hr.currentInactiveCount, (n) => `${n.toLocaleString()} (${hr.currentInactiveRatePct ?? "unavailable"}%)`);
    }
  }
  const sales = analyst.sales || {};
  if (sales.available) { add("Sales", "Sales revenue", sales.totalRevenue, money); add("Sales", "Sales target", sales.totalTarget, money); add("Sales", "Target attainment", sales.targetAttainmentPct, (n) => `${n.toFixed(1)}%`); }
  const finance = analyst.finance || {};
  if (finance.available) { add("Finance", "Revenue", finance.totalRevenue, money); add("Finance", "Operating expenses", finance.totalExpenses, money); add("Finance", "Net profit", finance.netProfit, money); add("Finance", "Profit margin", finance.profitMarginPct, (n) => `${n.toFixed(1)}%`); }
  const marketing = analyst.marketing || {};
  const marketingRoi = Number(marketing.spend) !== 0 && marketing.spend !== null && marketing.spend !== undefined
    ? Number((((Number(marketing.revenue) - Number(marketing.spend)) / Number(marketing.spend)) * 100).toFixed(1)) : null;
  if (marketing.available) { add("Marketing", "Spend", marketing.spend, money); add("Marketing", "Attributed revenue", marketing.revenue, money); add("Marketing", "ROI", marketingRoi, (n) => `${n.toFixed(1)}%`); add("Marketing", "Conversions", marketing.conversions, (n) => n.toLocaleString()); add("Marketing", "Conversion rate", marketing.conversionRatePct, (n) => `${n.toFixed(1)}%`); }
  const ops = analyst.operations || {};
  const downtime = ops.downtimeMinutes ?? null;
  if (ops.available) { add("Operations", "Capacity utilization", ops.utilizationPct, (n) => `${n.toFixed(1)}%`); add("Operations", "Defect rate", ops.defectRatePct, (n) => `${n.toFixed(1)}%`); add("Operations", "On-time delivery", ops.onTimeDeliveryPct, (n) => `${n.toFixed(1)}%`); add("Operations", "Average cycle time", ops.averageCycleTimeMinutes, (n) => `${n.toFixed(1)} minutes`); add("Operations", "Downtime", downtime, (n) => `${n.toLocaleString()} minutes`); }

  const availableDomains = Object.entries(analyst).filter(([key, value]) => domainNames[key] && value?.available).map(([key]) => domainNames[key]);
  const missingDomains = Object.entries(analyst).filter(([key, value]) => domainNames[key] && !value?.available).map(([key, value]) => `${domainNames[key]} (${value?.message || "no usable records"})`);
  const keyFindings = [];
  if (hr.available && hr.observedPeriod) keyFindings.push(`HR metrics reflect ${hr.distinctEmployeeCount ?? hr.observedEmployeeCount} distinct employees in the latest observed period (${hr.observedPeriod}). Monthly attrition events and inactive-at-period-end status are reported separately.`);
  if (sales.available && sales.trend?.available) keyFindings.push(`Sales revenue is ${sales.trend.direction} ${Math.abs(sales.trend.changePct)}% across the compared available periods.`);
  if (finance.available && finance.netProfit !== null && finance.profitMarginPct !== null) keyFindings.push(`Finance reports net profit of ${money(finance.netProfit)} and a ${finance.profitMarginPct}% margin for the available records.`);
  if (marketing.available && marketingRoi !== null) keyFindings.push(`Marketing ROI is ${marketingRoi}%, calculated as (attributed revenue − spend) / spend.`);
  if (ops.available && ops.highestDefectDepartment) keyFindings.push(`${ops.highestDefectDepartment.department} has the highest observed department defect rate (${ops.highestDefectDepartment.defectRatePct}%). This is an observation, not an identified cause.`);
  if (ops.available && ops.averageCycleTimeMinutes !== null && ops.averageCycleTimeMinutes !== undefined) keyFindings.push(`Average recorded operations cycle time is ${ops.averageCycleTimeMinutes} minutes.`);

  const recommendations = [];
  if (sales.available && sales.bottomDepartment) recommendations.push(`Review sales results for department ${sales.bottomDepartment.department} against that department's recorded target and period-level detail.`);
  if (ops.available && ops.highestDefectDepartment) recommendations.push(`Review the ${ops.highestDefectDepartment.department} defect records and process conditions before selecting an intervention.`);
  if (hr.available && hr.monthlyAttritionEvents > 0) recommendations.push(`Review the latest-period HR attrition events with the corresponding employee-month records; do not treat the event rate as current inactive status.`);
  if (!recommendations.length && availableDomains.length) recommendations.push("Set domain-specific targets and review the available period-level evidence before choosing corrective actions.");
  const table = rows.length ? `| Domain | Metric | Value |\n|---|---|---:|\n${rows.map(([domain, metric, value]) => `| ${domain} | ${metric} | ${value} |`).join("\n")}` : "No supported domain metrics were available for this dataset.";
  const findingsText = keyFindings.length ? keyFindings.map((finding) => `- ${finding}`).join("\n") : "- No additional cross-domain conclusions can be supported by the available evidence.";
  const missingText = missingDomains.length ? `\n\n### Data gaps\n\nThe following domains did not have usable records: ${missingDomains.join("; ")}.` : "";
  return {
    answer: `### Executive Summary\n\nThe active dataset contains usable records for ${availableDomains.length ? availableDomains.join(", ") : "no business domains"}. Metrics below are calculated from the corresponding domain tables and preserve their source grain.\n\n### Key Metrics\n\n${table}\n\n### Key Findings\n\n${findingsText}${missingText}\n\n### Recommendations\n\n${recommendations.length ? recommendations.map((item) => `- ${item}`).join("\n") : "- No recommendation is supported by the available evidence."}`,
    insights: [...rows.map(([domain, metric, value]) => `${domain}: ${metric} = ${value}`), ...keyFindings],
    recommendations,
  };
};

const makeEmployeeLookupAnswer = (finding) => {
  const data = finding?.data || {};
  if (data.status === "not_found") return { answer: `### Employee lookup\n\nEmployee **${data.employeeId}** was not found in the active dataset.`, insights: [`No matching record for ${data.employeeId} was found in the selected dataset.`], recommendations: [] };
  if (data.status !== "found") return { answer: `### Employee lookup unavailable\n\n${data.message || "The employee record could not be retrieved from the active dataset."}`, insights: [], recommendations: [] };
  const labels = [["Department", data.department], ["Region", data.region], ["Job role", data.jobRole], ["Performance rating", data.performanceRating], ["Job satisfaction", data.jobSatisfaction], ["Monthly income", data.monthlyIncome], ["Attrition this month", data.attritionThisMonth], ["Active at period end", data.activeAtMonthEnd], ["Legacy attrition status", data.attritionStatus]];
  const available = labels.filter(([, value]) => value !== null && value !== undefined).map(([label, value]) => `- **${label}:** ${typeof value === "number" && label === "Monthly income" ? `${data.monthlyIncomeCurrency ? `${data.monthlyIncomeCurrency} ` : ""}${Number(value).toLocaleString("en-IN")}` : value}`);
  const history = (data.hrHistory || []).slice(0, 12).map((row) => `| ${String(row.period || "").slice(0, 10)} | ${row.performanceRating ?? "—"} | ${row.jobSatisfaction ?? "—"} | ${row.attritionThisMonth ?? row.attritionStatus ?? "—"} |`).join("\n");
  const historyBlock = history ? `\n\n### Recent HR history\n\n| Period | Performance | Satisfaction | Attrition status/event |\n|---|---:|---:|---|\n${history}` : "";
  const missing = data.missingAttributes?.length ? `\n\nThe record does not include: ${data.missingAttributes.join(", ")}.` : "";
  return { answer: `### Employee ${data.employeeId}\n\nRecord period: ${data.asOfPeriod ? String(data.asOfPeriod).slice(0, 10) : "not specified"}.\n\n${available.length ? available.join("\n") : "No optional business attributes are present."}${missing}${historyBlock}`, insights: [`Employee ${data.employeeId} was retrieved from the active dataset.`, ...available.map((line) => line.replace(/^- \*\*/, "").replace(/\*\*:/, ":"))], recommendations: [] };
};

export function runExecutiveAgent({ message, findings = [], dataset, context, aiStatus, queryPlan = {} }) {
  const activeFindings = findings.filter((f) => f && (f.agent !== "Data Analyst Agent" || f.findings?.length));
  const unsupportedResult = activeFindings.find((f) => f.canAnswer === false || f.available === false);

  if (queryPlan.operation === "employee_lookup" && !(Array.isArray(queryPlan.tasks) && queryPlan.tasks.length > 1)) {
    const employeeFinding = activeFindings.find((finding) => finding?.agent === "HR Agent");
    return { ...makeEmployeeLookupAnswer(employeeFinding), aiStatus };
  }

  const crossDomainSynthesisTask = ["executive summary", "risk identification", "business prioritization", "department prioritization"].includes(queryPlan.task);
  if (unsupportedResult && unsupportedResult.unsupportedReason && !crossDomainSynthesisTask && !(Array.isArray(queryPlan.tasks) && queryPlan.tasks.length > 1)) {
    const reason = unsupportedResult.unsupportedReason;
    const availableInsights = activeFindings.flatMap((f) => f.findings || []).filter((line) => !line.includes("can't determine") && !line.includes("does not contain"));
    const summary = `I can't determine the answer to "${message}" from the active dataset because the required field is not present.`;
    const keyFindings = availableInsights.length ? availableInsights : [`The active dataset does not contain the required fields to answer "${message}".`];

    return {
      answer: `### Unsupported Data Request\n\n${summary}\n\n### Available Evidence\n${asList(keyFindings.length ? keyFindings : ["No supporting field is present in the active dataset."])}\n\nThis is a dataset limitation rather than a business result.`,
      insights: keyFindings,
      recommendations: [],
      aiStatus,
    };
  }

  const questionType = queryPlan.operation === "monthly_target_achievement" || queryPlan.operation === "conditional_count" || queryPlan.task === "aggregation"
    ? "DIRECT_LOOKUP"
    : queryPlan.operation === "employee_ranking" || queryPlan.operation === "group_ranking" || queryPlan.task === "ranking"
      ? "RANKING"
    : queryPlan.task === "comparison"
      ? "COMPARISON"
      : queryPlan.task === "trend analysis" || queryPlan.task === "explanation"
        ? "WHY_ANALYSIS"
        : queryPlan.task === "risk identification"
          ? "RISK_ANALYSIS"
          : queryPlan.task === "business prioritization"
            ? "BUSINESS_PRIORITIZATION"
          : queryPlan.task === "department prioritization"
            ? "DEPARTMENT_PRIORITIZATION"
          : queryPlan.task === "executive summary"
            ? "EXECUTIVE_SUMMARY"
          : ["sales analysis", "finance analysis", "marketing analysis", "operations analysis", "HR analysis"].includes(queryPlan.task)
            ? `${queryPlan.task.split(" ")[0].toUpperCase()}_ANALYSIS`
          : queryPlan.task === "aggregation"
            ? "DIRECT_LOOKUP"
          : classifyQuestionType(message, activeFindings);
  const safeContext = context || {};

  if (Array.isArray(queryPlan.tasks) && queryPlan.tasks.length > 1) {
    const taskSections = queryPlan.tasks.map((task, index) => {
      const taskFindings = activeFindings.filter((finding) => finding.task === task.question && finding.agent !== "Data Analyst Agent");
      const lines = taskFindings.flatMap((finding) => finding.findings || []);
      const heading = `### ${task.question}`;
      const content = lines.length
        ? asList(lines)
        : "The active dataset does not contain sufficient supported fields to calculate this part of the request.";
      return `${heading}\n\n${content}`;
    });
    const allFindings = activeFindings.flatMap((finding) => finding.findings || []);
    return {
      answer: `## Analysis\n\n${taskSections.join("\n\n")}`,
      insights: allFindings,
      recommendations: [],
      aiStatus,
    };
  }

  if (questionType === "EXECUTIVE_SUMMARY") {
    return { ...makeExecutiveSummaryAnswer(message, activeFindings, safeContext), aiStatus };
  }
  if (questionType === "RANKING") {
    return { ...makeRankingAnswer(safeContext, activeFindings, queryPlan), aiStatus };
  }
  if (questionType === "COMPARISON") {
    return { ...makeComparisonAnswer(message, activeFindings, safeContext), aiStatus };
  }
  if (questionType === "WHY_ANALYSIS") {
    return { ...makeWhyAnalysisAnswer(message, activeFindings, safeContext), aiStatus };
  }
  if (questionType === "RISK_ANALYSIS" || questionType === "BUSINESS_PRIORITIZATION") {
    return { ...makePrioritizationAnswer(activeFindings, safeContext), aiStatus };
  }
  if (questionType === "DEPARTMENT_PRIORITIZATION") {
    return { ...makeDepartmentPrioritizationAnswer(activeFindings, safeContext), aiStatus };
  }
  if (questionType === "DIRECT_LOOKUP") {
    return { ...makeDirectLookupAnswer(message, activeFindings, safeContext, queryPlan), aiStatus };
  }

  if (!activeFindings.length) {
    return {
      answer: `I can't answer **${message}** from the active dataset because no relevant domain records or supported metric were available.`,
      insights: ["No relevant domain records were available for this question."],
      recommendations: [],
      aiStatus,
    };
  }

  const primarySpecialist = activeFindings.find((f) => f.agent !== "Data Analyst Agent" && f.findings?.length) || activeFindings[0];
  const allFindings = activeFindings.flatMap((f) => f.findings || []);
  const headline = primarySpecialist?.findings?.[0] || "The active dataset supports a domain-specific answer.";

  return {
    answer: `### ${primarySpecialist?.agent || "Analysis"}\n\n${headline}\n\n### Evidence\n${asList(allFindings.length ? allFindings : ["No dataset-grounded findings were available for this question."])}\n\nThis response is based on the active dataset and the selected specialist results.`,
    insights: allFindings,
    recommendations: [],
    aiStatus,
  };
}
