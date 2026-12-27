import { BusinessDataset } from "../../models/BusinessDataset.js";
import { DatasetMeta } from "../../models/DatasetMeta.js";
import { Employee } from "../../models/Employee.js";
import { NormalizedDatasetRecord } from "../../models/NormalizedDatasetRecord.js";

const numericValues = (values) => values
  .filter((value) => value !== null && value !== undefined && String(value).trim() !== "")
  .map(Number)
  .filter(Number.isFinite);
const isFiniteMetric = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const round = (value, digits = 1) => {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  return Number(Number(value).toFixed(digits));
};
const average = (values) => {
  const validValues = numericValues(values);
  return validValues.length ? validValues.reduce((total, value) => total + value, 0) / validValues.length : 0;
};
const averageOrNull = (values) => {
  const validValues = numericValues(values);
  return validValues.length ? validValues.reduce((total, value) => total + value, 0) / validValues.length : null;
};
const sum = (values) => numericValues(values).reduce((total, value) => total + value, 0);
const hasOwnValue = (record, field) => Object.prototype.hasOwnProperty.call(record || {}, field)
  && record[field] !== null
  && record[field] !== undefined
  && String(record[field]).trim() !== "";
const optionalSum = (records, field) => {
  const values = records.filter((record) => hasOwnValue(record, field)).map((record) => record[field]);
  return values.some((value) => Number.isFinite(Number(value))) ? round(sum(values)) : null;
};
const percent = (part, total) => (Number.isFinite(Number(total)) && Number(total) !== 0 ? (part / total) * 100 : null);
const formatCurrency = (value) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value || 0));
const currencySymbol = (context) => context?.dataset?.currencyCode === "INR" ? "₹" : "$";
const formatPercent = (value) => value === null || value === undefined ? "unavailable" : `${value}%`;
const toLabel = (value) => String(value || "Unspecified").trim() || "Unspecified";

const groupBy = (records, getKey) =>
  records.reduce((groups, record) => {
    const key = toLabel(getKey(record));
    groups[key] = groups[key] || [];
    groups[key].push(record);
    return groups;
  }, {});

const monthlyTotals = (records, dateField, valueField) => {
  const buckets = groupBy(records, (record) => {
    const date = new Date(record?.[dateField]);
    return Number.isNaN(date.getTime()) ? "Unknown" : `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });

  return Object.entries(buckets)
    .filter(([month]) => month !== "Unknown")
    .map(([month, rows]) => ({ month, value: round(sum(rows.map((row) => row[valueField])), 2) }))
    .sort((left, right) => left.month.localeCompare(right.month));
};

const firstPresentField = (record, fields) => fields.find((field) => record?.[field] !== undefined && record?.[field] !== null);

export function calculateMonthlyTargetAchievement(records = []) {
  const buckets = new Map();
  const excluded = [];
  records.forEach((record) => {
    const dateField = firstPresentField(record, ["salesDate", "date", "transactionDate", "month"]);
    const revenueField = firstPresentField(record, ["revenue", "sales", "salesRevenue", "amount"]);
    const targetField = firstPresentField(record, ["target", "salesTarget", "quota"]);
    const date = new Date(record?.[dateField]);
    const revenue = Number(record?.[revenueField]);
    const target = Number(record?.[targetField]);
    if (!dateField || Number.isNaN(date.getTime()) || !Number.isFinite(revenue) || !targetField || !Number.isFinite(target) || target <= 0) {
      excluded.push({ reason: !dateField || Number.isNaN(date.getTime()) ? "invalid date" : targetField && Number.isFinite(target) && target <= 0 ? "zero or negative target" : "missing or invalid metric" });
      return;
    }
    const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    if (!buckets.has(month)) buckets.set(month, { month, revenue: 0, targetByDepartment: new Map(), sourceRows: 0 });
    const bucket = buckets.get(month);
    bucket.revenue += revenue;
    bucket.sourceRows += 1;
    const department = toLabel(record.department);
    if (!bucket.targetByDepartment.has(department)) bucket.targetByDepartment.set(department, new Set());
    bucket.targetByDepartment.get(department).add(target);
  });

  const months = [...buckets.values()].map((bucket) => {
    const target = [...bucket.targetByDepartment.values()].reduce(
      (total, values) => total + [...values].reduce((subtotal, value) => subtotal + value, 0),
      0
    );
    return {
      month: bucket.month,
      revenue: round(bucket.revenue, 2),
      target: round(target, 2),
      achievementPct: round(percent(bucket.revenue, target), 2),
      sourceRows: bucket.sourceRows,
      targetDeduplication: "distinct target values per department and month",
    };
  }).sort((left, right) => left.month.localeCompare(right.month));

  const validMonths = months.filter((month) => month.achievementPct !== null);
  const highest = [...validMonths].sort((left, right) => right.achievementPct - left.achievementPct)[0] || null;
  return {
    available: validMonths.length > 0,
    metric: "sales target achievement percentage",
    grouping: "month",
    calculation: "monthly revenue / distinct department-month target * 100",
    months,
    highestMonth: highest,
    excludedRows: excluded.length,
    excludedReasons: excluded,
  };
};

export const calculateTrend = (points) => {
  if (!Array.isArray(points) || points.length < 2) {
    return { available: false, message: "Insufficient dated records are available to calculate a trend." };
  }

  const midpoint = Math.ceil(points.length / 2);
  const earlier = average(points.slice(0, midpoint).map((point) => point.value));
  const recent = average(points.slice(midpoint).map((point) => point.value));
  const changePct = earlier ? ((recent - earlier) / earlier) * 100 : 0;

  return {
    available: true,
    earlierAverage: round(earlier, 2),
    recentAverage: round(recent, 2),
    changePct: round(changePct, 1),
    direction: changePct > 1 ? "up" : changePct < -1 ? "down" : "stable",
    periods: points.length,
  };
};

export const calculateCorrelation = (pairs) => {
  const validPairs = (pairs || []).filter(
    (pair) => Number.isFinite(Number(pair?.x)) && Number.isFinite(Number(pair?.y))
  );
  if (validPairs.length < 3) return { available: false, message: "At least three comparable groups are required." };

  const xAverage = average(validPairs.map((pair) => Number(pair.x)));
  const yAverage = average(validPairs.map((pair) => Number(pair.y)));
  const numerator = sum(validPairs.map((pair) => (pair.x - xAverage) * (pair.y - yAverage)));
  const xDeviation = Math.sqrt(sum(validPairs.map((pair) => (pair.x - xAverage) ** 2)));
  const yDeviation = Math.sqrt(sum(validPairs.map((pair) => (pair.y - yAverage) ** 2)));
  if (!xDeviation || !yDeviation) {
    return {
      available: false,
      message: "Correlation is unavailable because one compared metric has no variation.",
      observations: validPairs.length,
    };
  }
  const coefficient = numerator / (xDeviation * yDeviation);

  return {
    available: true,
    coefficient: round(coefficient, 2),
    strength: Math.abs(coefficient) >= 0.7 ? "strong" : Math.abs(coefficient) >= 0.4 ? "moderate" : "weak",
    observations: validPairs.length,
  };
};

export const detectAnomalies = (items, getValue, getLabel, limit = 3) => {
  const values = items.map(getValue).filter((value) => Number.isFinite(Number(value)));
  if (values.length < 3) return [];
  const mean = average(values);
  const standardDeviation = Math.sqrt(average(values.map((value) => (value - mean) ** 2)));
  if (!standardDeviation) return [];

  return items
    .map((item) => ({ item, value: getValue(item), zScore: (getValue(item) - mean) / standardDeviation }))
    .filter(({ zScore }) => Math.abs(zScore) >= 1.5)
    .sort((left, right) => Math.abs(right.zScore) - Math.abs(left.zScore))
    .slice(0, limit)
    .map(({ item, value, zScore }) => ({ label: getLabel(item), value: round(value, 2), zScore: round(zScore, 2) }));
};

export async function getActiveDatasetContext(userId) {
  let meta = await DatasetMeta.findOne({ ownerUserId: userId, isActive: true })
    .sort({ uploadedAt: -1, createdAt: -1 })
    .lean();

  if (!meta) {
    const newestDataset = await DatasetMeta.findOne({ ownerUserId: userId })
      .sort({ uploadedAt: -1, createdAt: -1 })
      .lean();

    if (newestDataset?.datasetId) {
      await DatasetMeta.updateMany({ ownerUserId: userId, isActive: true }, { $set: { isActive: false } });
      await DatasetMeta.updateOne(
        { _id: newestDataset._id, ownerUserId: userId },
        { $set: { isActive: true } }
      );
      meta = { ...newestDataset, isActive: true };
    }
  }

  if (!meta?.datasetId) {
    return { hasDataset: false, dataset: null, employees: [], hrMonthlyRecords: [], salesRecords: [], marketingRecords: [], financeRecords: [], operationsRecords: [] };
  }

  const [allEmployees, businessDataset, normalizedHrRecords] = await Promise.all([
    Employee.find({ ownerUserId: userId, datasetId: meta.datasetId }).lean(),
    BusinessDataset.findOne({ ownerUserId: userId, datasetId: meta.datasetId }).lean(),
    meta.schemaType === "normalized-enterprise-v1"
      ? NormalizedDatasetRecord.find({ ownerUserId: userId, datasetId: meta.datasetId, tableName: "HR_Monthly" }).sort({ period: 1 }).lean()
      : Promise.resolve([]),
  ]);

  const hrMonthlyRecords = normalizedHrRecords.map((item) => item.record);
  const latestPeriod = normalizedHrRecords.reduce((latest, item) => !latest || item.period > latest ? item.period : latest, null);
  const employees = latestPeriod
    ? allEmployees.filter((employee) => new Date(employee.snapshotDate).getTime() === latestPeriod.getTime())
    : allEmployees;

  const uniqueEmployees = new Map();
  employees.forEach((employee) => {
    const key = String(employee.employeeId || "").trim();
    if (!key) return;
    const current = uniqueEmployees.get(key);
    if (!current || new Date(employee.snapshotDate || 0) > new Date(current.snapshotDate || 0)) uniqueEmployees.set(key, employee);
  });

  return {
    hasDataset: true,
    dataset: {
      id: meta.datasetId,
      fileName: meta.fileName,
      source: meta.source,
      schemaType: meta.schemaType || "legacy-v1",
      currencyCode: meta.schemaType === "normalized-enterprise-v1" ? "INR" : null,
      recordCount: Number(meta.recordCount || 0),
      sheetCounts: meta.sheetCounts || {},
    },
    employees: [...uniqueEmployees.values()],
    hrMonthlyRecords,
    salesRecords: businessDataset?.salesRecords || [],
    marketingRecords: businessDataset?.marketingRecords || [],
    financeRecords: businessDataset?.financeRecords || [],
    operationsRecords: businessDataset?.operationsRecords || [],
  };
}

export async function lookupEmployeeRecord(userId, context, employeeId) {
  const id = String(employeeId || "").trim();
  if (!id) return { status: "invalid_id", employeeId: id, message: "No employee ID was supplied." };
  const datasetId = context?.dataset?.id;
  if (!context?.hasDataset || !datasetId) return { status: "dataset_unavailable", employeeId: id, message: "There is no active dataset to search." };

  if (context.dataset.schemaType === "normalized-enterprise-v1") {
    const [master, hrRows] = await Promise.all([
      NormalizedDatasetRecord.findOne({ ownerUserId: userId, datasetId, tableName: "Employees", recordKey: id }).select("record").lean(),
      NormalizedDatasetRecord.find({ ownerUserId: userId, datasetId, tableName: "HR_Monthly", "record.EmployeeID": id })
        .sort({ period: -1 }).limit(120).select("period record").lean(),
    ]);
    const masterRecord = master?.record || null;
    if (!masterRecord && !hrRows.length) return { status: "not_found", employeeId: id, datasetId };
    const latest = hrRows[0]?.record || null;
    const optionalFields = {
      department: latest?.Department ?? masterRecord?.Department ?? null,
      region: latest?.Region ?? masterRecord?.Region ?? null,
      jobRole: latest?.JobRole ?? masterRecord?.JobRole ?? null,
      performanceRating: latest?.PerformanceRating ?? null,
      jobSatisfaction: latest?.JobSatisfaction ?? null,
      monthlyIncome: latest?.MonthlyIncomeINR ?? (Number.isFinite(Number(latest?.AnnualSalaryINR ?? masterRecord?.AnnualSalaryINR)) ? Number(((latest?.AnnualSalaryINR ?? masterRecord?.AnnualSalaryINR) / 12).toFixed(2)) : null),
      monthlyIncomeCurrency: latest?.MonthlyIncomeINR !== null && latest?.MonthlyIncomeINR !== undefined || latest?.AnnualSalaryINR !== null && latest?.AnnualSalaryINR !== undefined || masterRecord?.AnnualSalaryINR !== null && masterRecord?.AnnualSalaryINR !== undefined ? "INR" : null,
      attritionThisMonth: latest?.AttritionThisMonth ?? null,
      activeAtMonthEnd: latest?.ActiveAtMonthEnd ?? null,
    };
    return {
      status: "found",
      employeeId: id,
      datasetId,
      asOfPeriod: latest?.Period ?? hrRows[0]?.period ?? null,
      ...optionalFields,
      missingAttributes: Object.entries(optionalFields).filter(([, value]) => value === null || value === undefined).map(([field]) => field),
      hrHistory: hrRows.slice(0, 12).map(({ period, record }) => ({
        period: record?.Period || period,
        performanceRating: record?.PerformanceRating ?? null,
        jobSatisfaction: record?.JobSatisfaction ?? null,
        attritionThisMonth: record?.AttritionThisMonth ?? null,
        activeAtMonthEnd: record?.ActiveAtMonthEnd ?? null,
      })),
    };
  }

  const records = await Employee.find({ ownerUserId: userId, datasetId, employeeId: id })
    .sort({ snapshotDate: -1 }).limit(120).lean();
  if (!records.length) return { status: "not_found", employeeId: id, datasetId };
  const latest = records[0];
  const optionalFields = {
    department: latest.department ?? null,
    region: latest.region ?? null,
    jobRole: latest.jobRole ?? null,
    performanceRating: latest.performanceRating ?? null,
    jobSatisfaction: latest.jobSatisfaction ?? null,
    monthlyIncome: latest.monthlyIncome ?? null,
    attritionStatus: latest.attrition ?? null,
  };
  return {
    status: "found",
    employeeId: id,
    datasetId,
    asOfPeriod: latest.snapshotDate ?? null,
    ...optionalFields,
    missingAttributes: Object.entries(optionalFields).filter(([, value]) => value === null || value === undefined).map(([field]) => field),
    hrHistory: records.slice(0, 12).map((record) => ({
      period: record.snapshotDate,
      performanceRating: record.performanceRating ?? null,
      jobSatisfaction: record.jobSatisfaction ?? null,
      attritionStatus: record.attrition ?? null,
    })),
  };
}

export function getEmployeeStatistics(context) {
  const inputEmployees = Array.isArray(context.employees) ? context.employees : [];
  const employeeMap = new Map();
  inputEmployees.forEach((employee, index) => {
    const id = String(employee.employeeId || "").trim();
    if (!id) return;
    const current = employeeMap.get(id);
    if (!current || new Date(employee.snapshotDate || 0) > new Date(current.snapshotDate || 0)) employeeMap.set(id, employee);
  });
  const sourceEmployees = employeeMap.size ? [...employeeMap.values()] : inputEmployees;
  const historicalHrRows = Array.isArray(context.hrMonthlyRecords) ? context.hrMonthlyRecords : [];
  const normalizedHr = historicalHrRows.length > 0;
  let employees = sourceEmployees;
  let monthlyAttritionEvents = null;
  let monthlyAttritionEventRatePct = null;
  let currentInactiveCount = null;
  let currentInactiveRatePct = null;
  let activeEmployeeCount = null;
  let observedEmployeeCount = sourceEmployees.length;
  let observedPeriod = null;

  if (normalizedHr) {
    const latestPeriod = historicalHrRows.map((row) => new Date(row.Period)).filter((date) => Number.isFinite(date.getTime())).sort((a, b) => b - a)[0];
    const periodRows = latestPeriod
      ? historicalHrRows.filter((row) => new Date(row.Period).getTime() === latestPeriod.getTime())
      : [];
    const distinctPeriodRows = new Map();
    periodRows.forEach((row) => {
      const id = String(row.EmployeeID || "").trim();
      if (id && !distinctPeriodRows.has(id)) distinctPeriodRows.set(id, row);
    });
    const latestRows = [...distinctPeriodRows.values()];
    observedPeriod = latestPeriod?.toISOString().slice(0, 10) || null;
    observedEmployeeCount = latestRows.length;
    monthlyAttritionEvents = latestRows.filter((row) => row.AttritionThisMonth === true || String(row.AttritionThisMonth).toLowerCase() === "yes").length;
    monthlyAttritionEventRatePct = round(percent(monthlyAttritionEvents, observedEmployeeCount), 2);
    const activeRows = latestRows.filter((row) => row.ActiveAtMonthEnd === true || String(row.ActiveAtMonthEnd).toLowerCase() === "yes");
    activeEmployeeCount = activeRows.length;
    currentInactiveCount = latestRows.filter((row) => row.ActiveAtMonthEnd === false || String(row.ActiveAtMonthEnd).toLowerCase() === "no").length;
    currentInactiveRatePct = round(percent(currentInactiveCount, observedEmployeeCount), 2);
    employees = latestRows.map((row) => ({
      employeeId: row.EmployeeID,
      department: row.Department,
      jobRole: row.JobRole,
      region: row.Region,
      performanceRating: row.PerformanceRating,
      jobSatisfaction: row.JobSatisfaction,
      workLifeBalance: row.WorkLifeBalance,
      monthlyIncome: row.MonthlyIncomeINR ?? (Number.isFinite(Number(row.AnnualSalaryINR)) ? Number(row.AnnualSalaryINR) / 12 : null),
      attrition: row.AttritionThisMonth === true || String(row.AttritionThisMonth).toLowerCase() === "yes",
      activeAtMonthEnd: row.ActiveAtMonthEnd === true || String(row.ActiveAtMonthEnd).toLowerCase() === "yes",
      snapshotDate: row.Period,
    }));
  }
  if (!employees.length) return { available: false, message: "No HR employee records are available in the active dataset." };

  const departments = Object.entries(groupBy(employees, (employee) => employee.department))
    .map(([department, rows]) => ({
      department,
      employees: normalizedHr ? rows.filter((row) => row.activeAtMonthEnd).length : rows.length,
      observedEmployees: rows.length,
      attritionCount: rows.filter((row) => row.attrition === true).length,
      performanceRating: round(averageOrNull(rows.filter((row) => !normalizedHr || row.activeAtMonthEnd).map((row) => row.performanceRating)), 2),
      revenueGenerated: round(sum(rows.map((row) => row.revenueGenerated)), 2),
      satisfaction: round(averageOrNull(rows.filter((row) => !normalizedHr || row.activeAtMonthEnd).map((row) => row.jobSatisfaction)), 2),
      attritionRate: round(percent(rows.filter((row) => row.attrition === true).length, rows.length), 2),
      currentInactiveCount: normalizedHr ? rows.filter((row) => !row.activeAtMonthEnd).length : rows.filter((row) => row.attrition === true).length,
      currentInactiveRatePct: round(percent(normalizedHr ? rows.filter((row) => !row.activeAtMonthEnd).length : rows.filter((row) => row.attrition === true).length, rows.length), 2),
      goalAchievementPct: round(average(rows.map((row) => row.goalAchievementPct)), 1),
      qualityScore: round(average(rows.map((row) => row.qualityScore)), 1),
    }))
    .sort((left, right) => {
      if (left.performanceRating == null) return right.performanceRating == null ? 0 : 1;
      if (right.performanceRating == null) return -1;
      return left.performanceRating - right.performanceRating;
    });

  const attritionRows = employees.filter((employee) => employee.attrition);
  const metricEmployees = normalizedHr ? employees.filter((employee) => employee.activeAtMonthEnd) : employees;
  const performanceTrend = calculateTrend(
    historicalHrRows.length
      ? monthlyTotals(historicalHrRows, "Period", "PerformanceRating")
      : monthlyTotals(employees, "snapshotDate", "performanceRating")
  );

  return {
    available: true,
    recordCount: normalizedHr ? observedEmployeeCount : employees.length,
    distinctEmployeeCount: normalizedHr ? observedEmployeeCount : new Set(employees.map((employee) => employee.employeeId).filter(Boolean)).size,
    observedEmployeeCount,
    activeEmployeeCount: normalizedHr ? activeEmployeeCount : employees.filter((employee) => employee.attrition !== true).length,
    averagePerformanceRating: round(averageOrNull(metricEmployees.map((employee) => employee.performanceRating)), 2),
    averageSatisfaction: round(averageOrNull(metricEmployees.map((employee) => employee.jobSatisfaction)), 2),
    averagePopulationDefinition: normalizedHr ? "employees marked active at the latest observed HR period end" : "latest available legacy employee records",
    attritionRate: normalizedHr ? monthlyAttritionEventRatePct : round(percent(attritionRows.length, employees.length), 2),
    monthlyAttritionEvents,
    monthlyAttritionEventRatePct,
    currentInactiveCount: normalizedHr ? currentInactiveCount : attritionRows.length,
    currentInactiveRatePct: normalizedHr ? currentInactiveRatePct : round(percent(attritionRows.length, employees.length), 2),
    attritionDefinition: normalizedHr ? "monthly attrition events / distinct employees observed in the latest HR period; current inactive status is reported separately" : "distinct employees whose latest available legacy Attrition status is true / distinct employees",
    observedPeriod,
    averageWorkLifeBalance: round(average(metricEmployees.map((employee) => employee.workLifeBalance)), 2),
    departments,
    lowestPerformanceDepartment: departments.find((department) => department.performanceRating != null) || null,
    highestPerformanceDepartment: [...departments].reverse().find((department) => department.performanceRating != null) || null,
    highestAttritionDepartment: [...departments]
      .filter((department) => department.attritionRate != null)
      .sort((left, right) => right.attritionRate - left.attritionRate)[0] || null,
    performanceTrend,
  };
}

export function getSalesSummary(context) {
  const { salesRecords } = context;
  if (!salesRecords.length) return { available: false, message: "No sales records are available in the active dataset." };

  const byDepartment = Object.entries(groupBy(salesRecords, (record) => record.department)).map(([department, rows]) => ({
    department,
    revenue: round(sum(rows.map((row) => row.revenue)), 2),
    target: round(sum(rows.map((row) => row.target)), 2),
    attainmentPct: round(percent(sum(rows.map((row) => row.revenue)), sum(rows.map((row) => row.target))), 1),
    orders: optionalSum(rows, "orders"),
  }));
  const trend = calculateTrend(monthlyTotals(salesRecords, "salesDate", "revenue"));

  return {
    available: true,
    recordCount: salesRecords.length,
    totalRevenue: round(sum(salesRecords.map((record) => record.revenue)), 2),
    totalTarget: round(sum(salesRecords.map((record) => record.target)), 2),
    targetAttainmentPct: round(percent(sum(salesRecords.map((record) => record.revenue)), sum(salesRecords.map((record) => record.target))), 1),
    totalOrders: optionalSum(salesRecords, "orders"),
    trend,
    byDepartment: byDepartment.sort((left, right) => right.revenue - left.revenue),
    topDepartment: [...byDepartment].sort((left, right) => right.revenue - left.revenue)[0] || null,
    bottomDepartment: [...byDepartment].sort((left, right) => left.revenue - right.revenue)[0] || null,
    revenueAnomalies: detectAnomalies(salesRecords, (record) => Number(record.revenue), (record) => `${toLabel(record.department)} sales record`),
  };
}

export function getFinanceSummary(context) {
  const { financeRecords } = context;
  if (!financeRecords.length) return { available: false, message: "No finance records are available in the active dataset." };
  const totalRevenue = sum(financeRecords.map((record) => record.revenue));
  const totalExpenses = sum(financeRecords.map((record) => record.expenses));
  const totalProfit = totalRevenue - totalExpenses;
  const byDepartment = Object.entries(groupBy(financeRecords, (record) => record.department)).map(([department, rows]) => ({
    department,
    revenue: round(sum(rows.map((row) => row.revenue)), 2),
    expenses: round(sum(rows.map((row) => row.expenses)), 2),
    netProfit: round(sum(rows.map((row) => row.revenue)) - sum(rows.map((row) => row.expenses)), 2),
    profitMarginPct: round(percent(sum(rows.map((row) => row.revenue)) - sum(rows.map((row) => row.expenses)), sum(rows.map((row) => row.revenue))), 1),
  }));

  return {
    available: true,
    recordCount: financeRecords.length,
    totalRevenue: round(totalRevenue, 2),
    totalExpenses: round(totalExpenses, 2),
    netProfit: round(totalProfit, 2),
    profitMarginPct: round(percent(totalProfit, totalRevenue), 1),
    trend: calculateTrend(monthlyTotals(financeRecords.map((record) => ({ ...record, calculatedNetProfit: Number(record.revenue) - Number(record.expenses) })), "financeDate", "calculatedNetProfit")),
    byDepartment: byDepartment.sort((left, right) => left.netProfit - right.netProfit),
    lowestProfitDepartment: [...byDepartment].sort((left, right) => left.netProfit - right.netProfit)[0] || null,
  };
}

export function getMarketingSummary(context) {
  const { marketingRecords } = context;
  if (!marketingRecords.length) return { available: false, message: "No marketing records are available in the active dataset." };

  const byChannel = Object.entries(groupBy(marketingRecords, (record) => record.channel)).map(([channel, rows]) => {
    const spend = sum(rows.map((row) => row.spend));
    const revenue = sum(rows.map((row) => row.revenue));
    const conversions = sum(rows.map((row) => row.conversions));
    const leads = optionalSum(rows, "leads");
    return {
      channel,
      spend: round(spend, 2),
      revenue: round(revenue, 2),
      roiPct: spend === 0 ? null : round(percent(revenue - spend, spend), 1),
      conversions: round(conversions),
      leads,
      costPerLead: leads ? round(spend / leads, 2) : null,
      conversionRatePct: leads ? round(percent(conversions, leads), 2) : null,
    };
  });
  const totalSpend = sum(marketingRecords.map((record) => record.spend));
  const totalLeads = optionalSum(marketingRecords, "leads");
  const totalConversions = sum(marketingRecords.map((record) => record.conversions));
  const totalRevenue = sum(marketingRecords.map((record) => record.revenue));

  return {
    available: true,
    recordCount: marketingRecords.length,
    spend: round(totalSpend, 2),
    revenue: round(totalRevenue, 2),
    roiPct: totalSpend === 0 ? null : round(percent(totalRevenue - totalSpend, totalSpend), 1),
    conversions: round(totalConversions),
    leads: totalLeads,
    costPerLead: totalLeads ? round(totalSpend / totalLeads, 2) : null,
    conversionRatePct: totalLeads ? round(percent(totalConversions, totalLeads), 2) : null,
    byChannel: byChannel.sort((left, right) => right.roiPct - left.roiPct),
    topChannel: [...byChannel].filter((item) => item.roiPct !== null).sort((left, right) => right.roiPct - left.roiPct)[0] || null,
    bottomChannel: [...byChannel].filter((item) => item.roiPct !== null).sort((left, right) => left.roiPct - right.roiPct)[0] || null,
  };
}

export function getOperationsSummary(context) {
  const { operationsRecords } = context;
  if (!operationsRecords.length) return { available: false, message: "No operations records are available in the active dataset." };

  const byDepartment = Object.entries(groupBy(operationsRecords, (record) => record.department)).map(([department, rows]) => ({
    department,
    utilizationPct: round(averageOrNull(rows.map((row) => row.utilizationPct)), 1),
    defectRatePct: round(averageOrNull(rows.map((row) => row.defectRatePct)), 1),
    onTimeDeliveryPct: round(averageOrNull(rows.map((row) => row.onTimeDeliveryPct)), 1),
    averageCycleTimeMinutes: round(averageOrNull(rows.map((row) => row.cycleTimeMinutes)), 1),
    downtimeMinutes: optionalSum(rows, "downtimeMinutes"),
  }));

  return {
    available: true,
    recordCount: operationsRecords.length,
    utilizationPct: round(averageOrNull(operationsRecords.map((record) => record.utilizationPct)), 1),
    defectRatePct: round(averageOrNull(operationsRecords.map((record) => record.defectRatePct)), 1),
    onTimeDeliveryPct: round(averageOrNull(operationsRecords.map((record) => record.onTimeDeliveryPct)), 1),
    averageCycleTimeMinutes: round(averageOrNull(operationsRecords.map((record) => record.cycleTimeMinutes)), 1),
    downtimeMinutes: optionalSum(operationsRecords, "downtimeMinutes"),
    byDepartment: byDepartment.sort((left, right) => (right.defectRatePct ?? -Infinity) - (left.defectRatePct ?? -Infinity)),
    highestDefectDepartment: [...byDepartment].filter((item) => item.defectRatePct !== null).sort((left, right) => right.defectRatePct - left.defectRatePct)[0] || null,
    lowestUtilizationDepartment: [...byDepartment].filter((item) => item.utilizationPct !== null).sort((left, right) => left.utilizationPct - right.utilizationPct)[0] || null,
  };
}

const periodSpan = (records = [], field = "") => {
  const months = [...new Set((records || []).map((record) => {
    const date = new Date(record?.[field]);
    return Number.isNaN(date.getTime()) ? null : `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  }).filter(Boolean))].sort();
  if (!months.length) return "Reporting period unavailable";
  return months.length === 1 ? months[0] : `${months[0]} to ${months.at(-1)}`;
};

export function assessDepartmentAttention(context = {}, summaries = {}) {
  const entries = [];
  const add = (domain, department, period, metrics, thresholdBreaches = [], relativeObservations = []) => {
    if (!department || department === "Unspecified") return;
    entries.push({ domain, department, period, metrics, thresholdBreaches, relativeObservations });
  };
  const hr = summaries.hr || getEmployeeStatistics(context);
  if (hr.available) {
    const period = hr.observedPeriod ? String(hr.observedPeriod).slice(0, 7) : periodSpan(context.employees || [], "snapshotDate");
    (hr.departments || []).forEach((row) => {
      const observations = [];
      if (isFiniteMetric(row.performanceRating) && isFiniteMetric(hr.averagePerformanceRating) && row.performanceRating < hr.averagePerformanceRating) observations.push("performance rating below HR organization average");
      if (isFiniteMetric(row.satisfaction) && isFiniteMetric(hr.averageSatisfaction) && row.satisfaction < hr.averageSatisfaction) observations.push("job satisfaction below HR organization average");
      if (isFiniteMetric(row.attritionRate) && isFiniteMetric(hr.attritionRate) && row.attritionRate > hr.attritionRate) observations.push("attrition rate above HR organization average");
      add("HR", row.department, period, {
        distinctEmployeesObserved: row.observedEmployees ?? row.employees ?? null,
        performanceRating: row.performanceRating ?? null,
        jobSatisfaction: row.satisfaction ?? null,
        monthlyAttritionEvents: row.attritionCount ?? null,
        attritionRatePct: row.attritionRate ?? null,
        inactiveAtPeriodEnd: row.currentInactiveCount ?? null,
      }, [], observations);
    });
  }
  const sales = summaries.sales || getSalesSummary(context);
  if (sales.available) {
    const period = periodSpan(context.salesRecords || [], "salesDate");
    (sales.byDepartment || []).forEach((row) => {
      const breaches = isFiniteMetric(row.attainmentPct) && row.attainmentPct < 100 ? ["assigned sales target attainment below 100%"] : [];
      add("Sales", row.department, period, { revenue: row.revenue ?? null, assignedTarget: row.target ?? null, targetAttainmentPct: row.attainmentPct ?? null }, breaches, []);
    });
  }
  const finance = summaries.finance || getFinanceSummary(context);
  if (finance.available) {
    const period = periodSpan(context.financeRecords || [], "financeDate");
    (finance.byDepartment || []).forEach((row) => {
      const breaches = isFiniteMetric(row.netProfit) && row.netProfit < 0 ? ["net profit below break-even"] : [];
      const observations = isFiniteMetric(row.profitMarginPct) && isFiniteMetric(finance.profitMarginPct) && row.profitMarginPct < finance.profitMarginPct
        ? ["profit margin below finance organization average"] : [];
      add("Finance", row.department, period, { revenue: row.revenue ?? null, operatingExpenses: row.expenses ?? null, netProfit: row.netProfit ?? null, profitMarginPct: row.profitMarginPct ?? null }, breaches, observations);
    });
  }
  const operations = summaries.operations || getOperationsSummary(context);
  if (operations.available) {
    const period = periodSpan(context.operationsRecords || [], "operationsDate");
    (operations.byDepartment || []).forEach((row) => {
      const observations = [];
      if (isFiniteMetric(row.defectRatePct) && isFiniteMetric(operations.defectRatePct) && row.defectRatePct > operations.defectRatePct) observations.push("defect rate above operations organization average");
      if (isFiniteMetric(row.utilizationPct) && isFiniteMetric(operations.utilizationPct) && row.utilizationPct < operations.utilizationPct) observations.push("capacity utilization below operations organization average");
      if (isFiniteMetric(row.averageCycleTimeMinutes) && isFiniteMetric(operations.averageCycleTimeMinutes) && row.averageCycleTimeMinutes > operations.averageCycleTimeMinutes) observations.push("cycle time above operations organization average");
      add("Operations", row.department, period, {
        capacityUtilizationPct: row.utilizationPct ?? null,
        defectRatePct: row.defectRatePct ?? null,
        onTimeDeliveryPct: row.onTimeDeliveryPct ?? null,
        averageCycleTimeMinutes: row.averageCycleTimeMinutes ?? null,
        downtimeMinutes: row.downtimeMinutes ?? null,
      }, [], observations);
    });
  }
  const thresholdBreaches = entries.filter((entry) => entry.thresholdBreaches.length);
  const selectedDepartment = thresholdBreaches.length === 1 ? thresholdBreaches[0] : null;
  const missingDomains = Object.entries({ HR: hr, Sales: sales, Finance: finance, Operations: operations })
    .filter(([, summary]) => !summary?.available)
    .map(([domain, summary]) => ({ domain, reason: summary?.message || "No usable department-level data is available." }));
  const marketing = summaries.marketing || getMarketingSummary(context);
  if (!marketing?.available) missingDomains.push({ domain: "Marketing", reason: marketing?.message || "No usable marketing data is available." });
  return {
    available: entries.length > 0,
    entries,
    thresholdBreaches,
    selectedDepartment,
    missingDomains,
    selectionRule: "A department is singled out only when exactly one department-domain row has an explicit breach: Sales target attainment below 100% of its assigned target, or Finance net profit below break-even. Relative HR and Operations observations are shown as context and do not decide the selection. Domain rows are not joined by matching department names.",
    limitation: marketing?.available ? "Marketing results are channel-level and are not assigned to departments because the available data does not establish a department relationship." : null,
  };
}

export function validateRiskEvidence(signals = []) {
  const allowedDomains = new Set(["HR", "Sales", "Finance", "Marketing", "Operations"]);
  const allowedAreaTypes = new Set(["Department", "Region", "Product", "Channel", "Organization"]);
  const domainMetrics = {
    HR: new Set(["Attrition rate", "Average performance rating", "Job satisfaction"]),
    Sales: new Set(["Sales target attainment", "Sales revenue change"]),
    Finance: new Set(["Net profit", "Profit margin"]),
    Marketing: new Set(["Marketing ROI", "Conversion rate"]),
    Operations: new Set(["Defect rate", "Capacity utilization", "Average cycle time"]),
  };
  const errors = [];
  signals.forEach((signal, index) => {
    if (!allowedDomains.has(signal?.domain)) errors.push(`Risk ${index + 1}: invalid domain.`);
    if (!allowedAreaTypes.has(signal?.areaType)) errors.push(`Risk ${index + 1}: invalid area type.`);
    if (typeof signal?.areaName !== "string" || !signal.areaName.trim() || signal.areaName === "Unspecified") errors.push(`Risk ${index + 1}: area name is missing or unspecified.`);
    if (typeof signal?.metric !== "string" || !signal.metric.trim()) errors.push(`Risk ${index + 1}: metric is missing.`);
    else if (Object.hasOwn(domainMetrics, signal.domain) && !domainMetrics[signal.domain].has(signal.metric)) errors.push(`Risk ${index + 1}: metric does not belong to ${signal.domain}.`);
    if (signal?.domain === "Marketing" && signal.areaType !== "Channel") errors.push(`Risk ${index + 1}: Marketing evidence must identify a channel area.`);
    if (["HR", "Finance", "Operations"].includes(signal?.domain) && signal.areaType !== "Department") errors.push(`Risk ${index + 1}: ${signal.domain} evidence must identify a department area.`);
    if (signal?.domain === "Sales" && !["Department", "Organization"].includes(signal.areaType)) errors.push(`Risk ${index + 1}: Sales evidence must identify a department or organization area.`);
    if (signal?.value === null || signal?.value === undefined || !Number.isFinite(Number(signal.value))) errors.push(`Risk ${index + 1}: metric value is not numeric.`);
    if (typeof signal?.unit !== "string" || !signal.unit.trim()) errors.push(`Risk ${index + 1}: unit is missing.`);
    if (typeof signal?.period !== "string" || !signal.period.trim()) errors.push(`Risk ${index + 1}: reporting period is missing.`);
    if (typeof signal?.evidenceSource !== "string" || !signal.evidenceSource.trim()) errors.push(`Risk ${index + 1}: evidence source is missing.`);
    if (typeof signal?.interpretation !== "string" || !signal.interpretation.trim()) errors.push(`Risk ${index + 1}: interpretation is missing.`);
    if (!signal?.comparison || typeof signal.comparison.label !== "string" || !signal.comparison.label.trim()) errors.push(`Risk ${index + 1}: comparison basis is missing.`);
    if (signal?.comparison && (signal.comparison.value === null || signal.comparison.value === undefined || !Number.isFinite(Number(signal.comparison.value)) || !signal.comparison.unit)) errors.push(`Risk ${index + 1}: comparison value or unit is invalid.`);
    if (signal?.comparison && signal.unit !== signal.comparison.unit) errors.push(`Risk ${index + 1}: comparison uses an incompatible unit.`);
    if (signal?.comparison?.period && signal.comparison.period !== signal.period) errors.push(`Risk ${index + 1}: comparison period does not match the risk period.`);
    if (signal?.classification === "threshold_breach" && !["threshold", "break_even_threshold"].includes(signal?.comparison?.type)) errors.push(`Risk ${index + 1}: confirmed threshold classification has no configured threshold.`);
    if (signal?.classification !== "threshold_breach" && ["threshold", "break_even_threshold"].includes(signal?.comparison?.type)) errors.push(`Risk ${index + 1}: threshold evidence is incorrectly labeled as a relative observation.`);
  });
  return { valid: errors.length === 0, errors };
}

export function assessCrossDomainPriorities(context = {}, summaries = {}) {
  const summaryByDomain = {
    HR: summaries.hr || getEmployeeStatistics(context),
    Sales: summaries.sales || getSalesSummary(context),
    Finance: summaries.finance || getFinanceSummary(context),
    Marketing: summaries.marketing || getMarketingSummary(context),
    Operations: summaries.operations || getOperationsSummary(context),
  };
  const signals = [];
  const source = {
    HR: "Deterministic analytics: getEmployeeStatistics (Employee / HR_Monthly)",
    Sales: "Deterministic analytics: getSalesSummary (Sales_Monthly)",
    Finance: "Deterministic analytics: getFinanceSummary (Finance_Monthly)",
    Marketing: "Deterministic analytics: getMarketingSummary (Marketing_Campaigns)",
    Operations: "Deterministic analytics: getOperationsSummary (Operations_Monthly)",
  };
  const observedHrPeriod = summaryByDomain.HR.observedPeriod;
  const periods = {
    HR: observedHrPeriod ? String(observedHrPeriod).slice(0, 7) : periodSpan(context.hrMonthlyRecords?.length ? context.hrMonthlyRecords : context.employees, context.hrMonthlyRecords?.length ? "Period" : "snapshotDate"),
    Sales: periodSpan(context.salesRecords, "salesDate"),
    Finance: periodSpan(context.financeRecords, "financeDate"),
    Marketing: periodSpan(context.marketingRecords, "marketingDate"),
    Operations: periodSpan(context.operationsRecords, "operationsDate"),
  };
  const add = (signal) => {
    const candidate = { ...signal, areaName: String(signal.areaName || "").trim(), evidenceSource: source[signal.domain], benchmarkSource: signal.comparison?.source || signal.comparison?.label, period: signal.period || periods[signal.domain], calculationStatus: "verified" };
    if (candidate.areaName === "Unspecified") return;
    if (candidate.domain === "HR" && candidate.areaType === "Department" && (Array.isArray(context.hrMonthlyRecords) || Array.isArray(context.employees)) && !context.hrMonthlyRecords?.some((row) => row.Department === candidate.areaName) && !context.employees?.some((row) => row.department === candidate.areaName)) return;
    if (candidate.domain === "Sales" && candidate.areaType === "Department" && Array.isArray(context.salesRecords) && !context.salesRecords.some((row) => row.department === candidate.areaName)) return;
    if (candidate.domain === "Finance" && candidate.areaType === "Department" && Array.isArray(context.financeRecords) && !context.financeRecords.some((row) => row.department === candidate.areaName)) return;
    if (candidate.domain === "Marketing" && candidate.areaType === "Channel" && Array.isArray(context.marketingRecords) && !context.marketingRecords.some((row) => row.channel === candidate.areaName)) return;
    if (candidate.domain === "Operations" && candidate.areaType === "Department" && Array.isArray(context.operationsRecords) && !context.operationsRecords.some((row) => row.department === candidate.areaName)) return;
    candidate.evidence = `${candidate.domain} — ${candidate.areaType} ${candidate.areaName}; ${candidate.metric}: ${candidate.value}${candidate.unit === "currency" ? ` ${context.dataset?.currencyCode || "currency"}` : candidate.unit}; period ${candidate.period}. ${candidate.interpretation} Source: ${candidate.evidenceSource}.`;
    signals.push(candidate);
  };

  const hr = summaryByDomain.HR;
  if (hr.available) {
    const attrition = hr.highestAttritionDepartment;
    if (attrition && isFiniteMetric(attrition.attritionRate) && isFiniteMetric(hr.attritionRate) && attrition.attritionRate > hr.attritionRate) add({
      domain: "HR", areaType: "Department", areaName: attrition.department, metric: "Attrition rate", value: attrition.attritionRate, unit: "%",
      comparison: { type: "relative_baseline", value: hr.attritionRate, unit: "%", label: "Organization attrition rate for the same reporting period; descriptive baseline, not a target", period: periods.HR },
      classification: "relative_observation", severity: "relative_underperformance", supportedConcern: true,
      interpretation: `${attrition.department} is above the organization attrition rate for the same period. This is a relative observation, not a threshold breach.`,
    });
    const performance = hr.lowestPerformanceDepartment;
    if (performance && isFiniteMetric(performance.performanceRating) && isFiniteMetric(hr.averagePerformanceRating) && performance.performanceRating < hr.averagePerformanceRating) add({
      domain: "HR", areaType: "Department", areaName: performance.department, metric: "Average performance rating", value: performance.performanceRating, unit: "/5",
      comparison: { type: "relative_baseline", value: hr.averagePerformanceRating, unit: "/5", label: "Organization average for the same employee population; descriptive baseline, not a target", period: periods.HR },
      classification: "relative_observation", severity: "relative_underperformance", supportedConcern: true,
      interpretation: `${performance.department} is below the organization average for the same employee population. This is a relative observation, not a threshold breach.`,
    });
    const lowestSatisfaction = [...(hr.departments || [])].filter((item) => isFiniteMetric(item.satisfaction)).sort((left, right) => left.satisfaction - right.satisfaction)[0];
    if (lowestSatisfaction && isFiniteMetric(hr.averageSatisfaction) && lowestSatisfaction.satisfaction < hr.averageSatisfaction) add({
      domain: "HR", areaType: "Department", areaName: lowestSatisfaction.department, metric: "Job satisfaction", value: lowestSatisfaction.satisfaction, unit: "/5",
      comparison: { type: "relative_baseline", value: hr.averageSatisfaction, unit: "/5", label: "Organization average for the same employee population; descriptive baseline, not a target", period: periods.HR },
      classification: "relative_observation", severity: "relative_underperformance", supportedConcern: true,
      interpretation: `${lowestSatisfaction.department} is below the organization average for the same employee population. This is a relative observation, not a threshold breach.`,
    });
  }

  const sales = summaryByDomain.Sales;
  if (sales.available) {
    (sales.byDepartment || []).filter((item) => isFiniteMetric(item.attainmentPct) && item.attainmentPct < 100).forEach((item) => add({
      domain: "Sales", areaType: "Department", areaName: item.department, metric: "Sales target attainment", value: item.attainmentPct, unit: "%",
      comparison: { type: "threshold", value: 100, unit: "%", label: "Assigned sales target attainment threshold", source: "Documented assigned Sales_Monthly target; sales revenue / assigned target; 100% means target met", period: periods.Sales },
      classification: "threshold_breach", severity: "confirmed_threshold_breach", supportedConcern: true,
      interpretation: `${item.department} is below its assigned sales target for the reporting period.`,
    }));
    if (sales.trend?.available && isFiniteMetric(sales.trend.changePct) && sales.trend.changePct < 0) add({
      domain: "Sales", areaType: "Organization", areaName: "Organization", metric: "Sales revenue change", value: sales.trend.changePct, unit: "%",
      comparison: { type: "historical_baseline", value: 0, unit: "%", label: "Change versus the earlier half of observed monthly periods; descriptive baseline, not a target", earlierAverage: sales.trend.earlierAverage, recentAverage: sales.trend.recentAverage, period: periods.Sales },
      classification: "trend_observation", severity: "relative_underperformance", supportedConcern: true,
      interpretation: `Average monthly sales revenue declined ${Math.abs(sales.trend.changePct)}% between the earlier and more recent observed periods. This is a trend observation, not a configured threshold breach.`,
    });
  }

  const finance = summaryByDomain.Finance;
  if (finance.available) (finance.byDepartment || []).filter((item) => isFiniteMetric(item.netProfit) && item.netProfit < 0).forEach((item) => add({
    domain: "Finance", areaType: "Department", areaName: item.department, metric: "Net profit", value: item.netProfit, unit: context.dataset?.currencyCode || "currency",
    comparison: { type: "break_even_threshold", value: 0, unit: context.dataset?.currencyCode || "currency", label: "Break-even threshold", source: "Net Profit = Revenue - Operating Expenses", period: periods.Finance },
    classification: "threshold_breach", severity: "confirmed_threshold_breach", supportedConcern: true,
    interpretation: `${item.department} has negative net profit over the stated reporting period, below the break-even threshold.`,
  }));
  if (finance.available && isFiniteMetric(finance.profitMarginPct)) (finance.byDepartment || []).filter((item) => isFiniteMetric(item.profitMarginPct) && item.profitMarginPct < finance.profitMarginPct).forEach((item) => add({
    domain: "Finance", areaType: "Department", areaName: item.department, metric: "Profit margin", value: item.profitMarginPct, unit: "%",
    comparison: { type: "relative_baseline", value: finance.profitMarginPct, unit: "%", label: "Organization profit margin for the same reporting period; descriptive baseline, not a target", period: periods.Finance },
    classification: "relative_observation", severity: "relative_underperformance", supportedConcern: true,
    interpretation: `${item.department} is below the organization profit margin for the same reporting period. This is a relative observation, not a threshold breach.`,
  }));

  const marketing = summaryByDomain.Marketing;
  if (marketing.available) (marketing.byChannel || []).filter((item) => isFiniteMetric(item.roiPct) && item.roiPct < 0).forEach((item) => add({
    domain: "Marketing", areaType: "Channel", areaName: item.channel, metric: "Marketing ROI", value: item.roiPct, unit: "%",
    comparison: { type: "break_even_threshold", value: 0, unit: "%", label: "Break-even ROI threshold", source: "(Attributed revenue - marketing spend) / marketing spend", period: periods.Marketing },
    classification: "threshold_breach", severity: "confirmed_threshold_breach", supportedConcern: true,
    interpretation: `${item.channel} has negative ROI over the stated reporting period, below the break-even threshold.`,
  }));
  if (marketing.available && marketing.conversionRatePct !== null && marketing.conversionRatePct !== undefined && Number.isFinite(Number(marketing.conversionRatePct))) (marketing.byChannel || []).filter((item) => item.conversionRatePct !== null && item.conversionRatePct !== undefined && Number.isFinite(Number(item.conversionRatePct)) && item.conversionRatePct < marketing.conversionRatePct).forEach((item) => add({
    domain: "Marketing", areaType: "Channel", areaName: item.channel, metric: "Conversion rate", value: item.conversionRatePct, unit: "%",
    comparison: { type: "relative_baseline", value: marketing.conversionRatePct, unit: "%", label: "Organization conversion rate for the same reporting period; descriptive baseline, not a target", period: periods.Marketing },
    classification: "relative_observation", severity: "relative_underperformance", supportedConcern: true,
    interpretation: `${item.channel} is below the organization conversion rate for the same reporting period. This is a relative observation, not a threshold breach.`,
  }));

  const operations = summaryByDomain.Operations;
  const highestDefect = operations.highestDefectDepartment;
  if (operations.available && highestDefect && highestDefect.defectRatePct !== null && highestDefect.defectRatePct !== undefined && operations.defectRatePct !== null && operations.defectRatePct !== undefined && Number.isFinite(Number(highestDefect.defectRatePct)) && Number.isFinite(Number(operations.defectRatePct)) && highestDefect.defectRatePct > operations.defectRatePct) add({
    domain: "Operations", areaType: "Department", areaName: highestDefect.department, metric: "Defect rate", value: highestDefect.defectRatePct, unit: "%",
    comparison: { type: "relative_baseline", value: operations.defectRatePct, unit: "%", label: "Organization defect rate for the same reporting period; descriptive baseline, not a target", period: periods.Operations },
    classification: "relative_observation", severity: "relative_underperformance", supportedConcern: true,
    interpretation: `${highestDefect.department} is above the organization defect rate for the same reporting period. This is a relative observation, not a threshold breach.`,
  });
  if (operations.available) {
    const lowestUtilization = [...(operations.byDepartment || [])].filter((item) => item.utilizationPct !== null && item.utilizationPct !== undefined && Number.isFinite(Number(item.utilizationPct))).sort((left, right) => left.utilizationPct - right.utilizationPct)[0];
    if (lowestUtilization && operations.utilizationPct !== null && operations.utilizationPct !== undefined && Number.isFinite(Number(operations.utilizationPct)) && lowestUtilization.utilizationPct < operations.utilizationPct) add({
      domain: "Operations", areaType: "Department", areaName: lowestUtilization.department, metric: "Capacity utilization", value: lowestUtilization.utilizationPct, unit: "%",
      comparison: { type: "relative_baseline", value: operations.utilizationPct, unit: "%", label: "Organization capacity utilization for the same reporting period; descriptive baseline, not a target", period: periods.Operations },
      classification: "relative_observation", severity: "relative_underperformance", supportedConcern: true,
      interpretation: `${lowestUtilization.department} is below the organization utilization rate for the same reporting period. This is a relative observation, not a threshold breach.`,
    });
    const highestCycleTime = [...(operations.byDepartment || [])].filter((item) => item.averageCycleTimeMinutes !== null && item.averageCycleTimeMinutes !== undefined && Number.isFinite(Number(item.averageCycleTimeMinutes))).sort((left, right) => right.averageCycleTimeMinutes - left.averageCycleTimeMinutes)[0];
    const averageCycleTime = averageOrNull((context.operationsRecords || []).map((row) => row.cycleTimeMinutes));
    if (highestCycleTime && averageCycleTime !== null && highestCycleTime.averageCycleTimeMinutes > averageCycleTime) add({
      domain: "Operations", areaType: "Department", areaName: highestCycleTime.department, metric: "Average cycle time", value: highestCycleTime.averageCycleTimeMinutes, unit: "minutes",
      comparison: { type: "relative_baseline", value: round(averageCycleTime, 1), unit: "minutes", label: "Organization average cycle time for the same reporting period; descriptive baseline, not a target", period: periods.Operations },
      classification: "relative_observation", severity: "relative_underperformance", supportedConcern: true,
      interpretation: `${highestCycleTime.department} is above the organization average cycle time for the same reporting period. This is a relative observation, not a threshold breach.`,
    });
  }

  const uniqueSignals = [...new Map(signals.map((signal) => [`${signal.domain}|${signal.areaType}|${signal.areaName}|${signal.metric}|${signal.period}`, signal])).values()];
  const validation = validateRiskEvidence(uniqueSignals);
  const validSignals = validation.valid ? uniqueSignals : [];
  const confirmed = validSignals.filter((signal) => signal.classification === "threshold_breach");
  const relative = validSignals.filter((signal) => signal.classification !== "threshold_breach");
  const primaryConcern = confirmed.length === 1 && relative.length === 0 ? confirmed[0] : null;
  const availableDomains = Object.values(summaryByDomain).filter((summary) => summary?.available).length;
  const missingDomains = Object.entries(summaryByDomain).filter(([, summary]) => !summary?.available).map(([domain, summary]) => ({ domain, reason: summary?.message || "No usable records are available." }));

  return {
    available: validSignals.length > 0,
    availableDomains,
    missingDomains,
    signals: validSignals,
    primaryConcern,
    validation,
    selectionStatus: !validation.valid ? "invalid_evidence" : primaryConcern ? "selected_single_threshold_breach" : validSignals.length ? "no_single_defensible_priority" : availableDomains ? "no_risk_rule_triggered" : "insufficient_data",
    limitation: "Threshold breaches and relative observations are kept separate. Metrics with incompatible units are not ranked against each other and are not combined into a composite score.",
  };
}
export function compareEmployeeAndSales(context, employeeStats, salesSummary) {
  if (!employeeStats?.available || !salesSummary?.available) {
    return { available: false, message: "Both HR and sales records are required for this comparison." };
  }
  const normalizeDepartment = (value) => String(value || "")
    .toLowerCase()
    .replace(/\b(department|division|team)\b/g, "")
    .replace(/[^a-z0-9]/g, "");

  if (Array.isArray(context.hrMonthlyRecords) && context.hrMonthlyRecords.length) {
    const monthKey = (value) => {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? "" : `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    };
    const hrGroups = new Map();
    context.hrMonthlyRecords.forEach((row) => {
      const period = monthKey(row.Period);
      const department = normalizeDepartment(row.Department);
      if (!period || !department || !Number.isFinite(Number(row.PerformanceRating))) return;
      const key = `${period}|${department}`;
      const bucket = hrGroups.get(key) || { period, department, sum: 0, count: 0 };
      bucket.sum += Number(row.PerformanceRating);
      bucket.count += 1;
      hrGroups.set(key, bucket);
    });
    const salesGroups = new Map();
    (context.salesRecords || []).forEach((row) => {
      const period = monthKey(row.salesDate);
      const department = normalizeDepartment(row.department);
      if (!period || !department || !Number.isFinite(Number(row.revenue))) return;
      const key = `${period}|${department}`;
      const bucket = salesGroups.get(key) || { revenue: 0 };
      bucket.revenue += Number(row.revenue);
      salesGroups.set(key, bucket);
    });
    const monthlyPairs = [...hrGroups.entries()]
      .filter(([key]) => salesGroups.has(key))
      .map(([key, hr]) => ({ x: hr.sum / hr.count, y: salesGroups.get(key).revenue, period: hr.period, department: hr.department }));
    return {
      available: true,
      correlation: calculateCorrelation(monthlyPairs),
      comparedDepartments: new Set(monthlyPairs.map((pair) => pair.department)).size,
      comparedPeriods: new Set(monthlyPairs.map((pair) => pair.period)).size,
      comparableObservations: monthlyPairs.length,
      joinKeys: ["Period", "Department"],
      revenueSource: "Sales_Monthly",
    };
  }

  const salesByDepartment = new Map(
    (salesSummary.byDepartment || []).map((item) => [normalizeDepartment(item.department), item])
  );
  const pairs = (employeeStats.departments || [])
    .filter((department) => salesByDepartment.has(normalizeDepartment(department.department)))
    .map((department) => ({
      x: department.performanceRating,
      y: salesByDepartment.get(normalizeDepartment(department.department)).revenue,
      department: department.department,
    }));

  if (pairs.length >= 3) {
    return {
      available: true,
      correlation: calculateCorrelation(pairs),
      comparedDepartments: pairs.length,
      revenueSource: "Sales sheet",
    };
  }

  const fallbackPairs = (employeeStats.departments || [])
    .filter((department) => Number.isFinite(Number(department.revenueGenerated)))
    .map((department) => ({
      x: department.performanceRating,
      y: department.revenueGenerated,
      department: department.department,
    }));

  return {
    available: true,
    correlation: calculateCorrelation(fallbackPairs),
    comparedDepartments: fallbackPairs.length,
    revenueSource: fallbackPairs.length >= 3 ? "HR RevenueGenerated field" : "Sales sheet",
    salesSheetComparedDepartments: pairs.length,
  };
}

export function analyzeHrQuestion(context, message = "") {
  const stats = getEmployeeStatistics(context);
  if (!stats.available) {
    return { agent: "HR Agent", available: false, canAnswer: false, unsupportedReason: stats.message, findings: [stats.message], metrics: {} };
  }

  const msg = message.toLowerCase();
  const employees = context.employees || [];

  if (/\b(customer satisfaction|nps|shirt size|commute time|marital status|credit score)\b/i.test(msg)) {
    const match = msg.match(/\b(customer satisfaction|nps|shirt size|commute time|marital status|credit score)\b/i)[0];
    return {
      agent: "HR Agent",
      available: true,
      canAnswer: false,
      unsupportedReason: `The active dataset does not contain "${match}" data in employee records.`,
      findings: [`I can't determine "${match}" from the active dataset because it does not contain a "${match}" field for HR records.`],
      metrics: { recordCount: stats.recordCount },
    };
  }

  if (/\bhow many\b|\bcount\b|\bnumber of\b/i.test(msg) && (/\battrition\s*=\s*(yes|true)\b/i.test(msg) || /\bmarked as attrition\b/i.test(msg))) {
    const attritionCount = employees.filter((employee) => employee.attrition === true).length;
    return {
      agent: "HR Agent",
      available: true,
      canAnswer: true,
      intent: "hr_attrition_count",
      metrics: { attritionCount, totalEmployees: stats.recordCount },
      findings: [`${attritionCount} of ${stats.recordCount} HR records are marked as attrition = Yes.`],
    };
  }

  if (/\b(hard[- ]working|hardest[- ]working|most dedicated|best worker|works hardest)\b/i.test(msg)) {
    const performanceRows = employees.filter((employee) => Number.isFinite(Number(employee.performanceRating)));
    if (!performanceRows.length) {
      return {
        agent: "HR Agent",
        available: true,
        canAnswer: false,
        intent: "hr_subjective_employee_ranking",
        unsupportedReason: "The dataset does not contain a defined productivity or performance indicator for a transparent proxy.",
        findings: ["I cannot identify the hardest-working employee because the active dataset has no suitable defined productivity or performance indicator."],
        metrics: { proxyAvailable: false },
      };
    }
    const highestPerformance = Math.max(...performanceRows.map((employee) => Number(employee.performanceRating)));
    const employeesByProxy = performanceRows
      .filter((employee) => Number(employee.performanceRating) === highestPerformance)
      .map((employee) => ({
        employeeId: employee.employeeId || "Unknown",
        name: employee.employeeName || employee.employeeId || "Employee",
        department: employee.department || "Unknown",
        performanceRating: Number(employee.performanceRating),
      }));
    return {
      agent: "HR Agent",
      available: true,
      canAnswer: true,
      intent: "hr_subjective_employee_ranking",
      metrics: {
        proxyAvailable: true,
        proxyMetric: "performance rating",
        proxyDefinition: "highest recorded performance rating",
        employeesByProxy,
      },
      findings: [
        `“Hard-working” is not directly measured. Using highest recorded performance rating as a transparent proxy, ${employeesByProxy.map((employee) => `${employee.name} (${employee.performanceRating}/5)`).join(", ")} ${employeesByProxy.length === 1 ? "ranks first" : "tie for first"}.`,
      ],
      caveats: ["A performance rating is a proxy, not proof of effort or hours worked."],
    };
  }

  if (/\b(attrition|turnover|leaving|left|resign|retention)\b/i.test(msg)) {
    const highestAttr = stats.highestAttritionDepartment;
    const deptList = (stats.departments || [])
      .sort((a, b) => b.attritionRate - a.attritionRate)
      .map((d) => `${d.department}: ${d.attritionRate}% (${d.attritionCount}/${d.employees} employees)`);

    const findings = [
      `Overall company-wide attrition rate is ${stats.attritionRate}% across ${stats.recordCount} total employees.`,
    ];
    if (highestAttr) {
      findings.push(`${highestAttr.department} department has the highest attrition rate at ${highestAttr.attritionRate}%.`);
    }
    findings.push(`Attrition rate breakdown by department:\n${deptList.map((item) => `- ${item}`).join("\n")}`);

    return {
      agent: "HR Agent",
      available: true,
      canAnswer: true,
      intent: "hr_attrition",
      metrics: {
        totalEmployees: stats.recordCount,
        attritionCount: employees.filter((employee) => employee.attrition === true).length,
        companyAttritionRate: stats.attritionRate,
        highestAttritionDepartment: highestAttr,
        departments: stats.departments,
      },
      findings,
    };
  }

  if (/\b(satisfaction|happy|morale|work-life|work life|balance)\b/i.test(msg)) {
    const sortDirection = /\blowest|bottom|least|minimum\b/i.test(msg) ? "asc" : "desc";
    const deptsBySat = [...(stats.departments || [])]
      .filter((department) => department.satisfaction !== null)
      .sort((a, b) => (sortDirection === "asc" ? a.satisfaction - b.satisfaction : b.satisfaction - a.satisfaction));
    const selectedSat = deptsBySat[0];

    const findings = [
      `Average employee job satisfaction across the company is ${stats.averageSatisfaction} out of 5.`,
      `Average work-life balance rating is ${stats.averageWorkLifeBalance} out of 5.`,
    ];
    if (selectedSat) findings.push(`${selectedSat.department} department has the ${sortDirection === "asc" ? "lowest" : "highest"} average job satisfaction (${selectedSat.satisfaction}/5).`);

    return {
      agent: "HR Agent",
      available: true,
      canAnswer: true,
      intent: "hr_satisfaction",
      metrics: {
        averageSatisfaction: stats.averageSatisfaction,
        averageWorkLifeBalance: stats.averageWorkLifeBalance,
        topSatisfactionDepartment: deptsBySat.find((department) => department.satisfaction === Math.max(...deptsBySat.map((item) => item.satisfaction))) || null,
        lowestSatisfactionDepartment: deptsBySat.find((department) => department.satisfaction === Math.min(...deptsBySat.map((item) => item.satisfaction))) || null,
        departments: deptsBySat,
        selected: selectedSat,
        metric: "satisfaction",
        aggregation: "average",
        grouping: "department",
        sortDirection,
        selectionRule: "extreme",
      },
      findings,
    };
  }

  if (/\b(performance|rating|evaluation|score|trend|declined|improved)\b/i.test(msg)) {
    const lowestPerf = stats.lowestPerformanceDepartment;
    const highestPerf = stats.highestPerformanceDepartment;
    const findings = [
      `Average employee performance rating across all ${stats.recordCount} employees is ${stats.averagePerformanceRating} out of 5.`,
    ];
    if (lowestPerf) findings.push(`${lowestPerf.department} department has the lowest average performance rating (${lowestPerf.performanceRating}/5).`);
    if (highestPerf && highestPerf.department !== lowestPerf?.department) {
      findings.push(`${highestPerf.department} department has the highest average performance rating (${highestPerf.performanceRating}/5).`);
    }
    if (stats.performanceTrend?.available) {
      findings.push(`Employee performance trend is ${stats.performanceTrend.direction} by ${Math.abs(stats.performanceTrend.changePct)}% across recent tracking periods.`);
    }

    return {
      agent: "HR Agent",
      available: true,
      canAnswer: true,
      intent: "hr_performance",
      metrics: {
        averagePerformanceRating: stats.averagePerformanceRating,
        lowestPerformanceDepartment: lowestPerf,
        highestPerformanceDepartment: highestPerf,
        performanceTrend: stats.performanceTrend,
        departments: stats.departments,
      },
      findings,
    };
  }

  if (/\b(salary|income|compensation|pay|monthly income|payroll)\b/i.test(msg)) {
    const totalIncome = sum(employees.map((e) => e.monthlyIncome));
    const avgIncome = round(average(employees.map((e) => e.monthlyIncome)), 2);

    const deptIncome = Object.entries(groupBy(employees, (e) => e.department)).map(([dept, rows]) => ({
      department: dept,
      averageMonthlyIncome: round(average(rows.map((r) => r.monthlyIncome)), 2),
    })).sort((a, b) => b.averageMonthlyIncome - a.averageMonthlyIncome);

    const findings = [
      `Average monthly income across employees is ${currencySymbol(context)}${formatCurrency(avgIncome)}.`,
      `Total monthly payroll expense across ${employees.length} employees is ${currencySymbol(context)}${formatCurrency(round(totalIncome, 2))}.`,
    ];
    if (deptIncome.length) {
      findings.push(`Highest paying department on average: ${deptIncome[0].department} (${currencySymbol(context)}${formatCurrency(deptIncome[0].averageMonthlyIncome)}/month).`);
    }

    return {
      agent: "HR Agent",
      available: true,
      canAnswer: true,
      intent: "hr_compensation",
      metrics: { averageMonthlyIncome: avgIncome, totalMonthlyPayroll: totalIncome, departmentIncome: deptIncome },
      findings,
    };
  }

  const defaultFindings = [
    `The active dataset contains ${stats.recordCount} employee records.`,
    `Average employee performance rating is ${stats.averagePerformanceRating}/5 and average job satisfaction is ${stats.averageSatisfaction}/5.`,
    `Overall attrition rate is ${stats.attritionRate}%.`,
  ];
  if (stats.lowestPerformanceDepartment) defaultFindings.push(`${stats.lowestPerformanceDepartment.department} department has the lowest average performance rating (${stats.lowestPerformanceDepartment.performanceRating}).`);
  if (stats.highestAttritionDepartment) defaultFindings.push(`${stats.highestAttritionDepartment.department} department has the highest attrition rate (${stats.highestAttritionDepartment.attritionRate}%).`);

  return {
    agent: "HR Agent",
    available: true,
    canAnswer: true,
    intent: "hr_general",
    metrics: stats,
    findings: defaultFindings,
  };
}

export function analyzeSalesQuestion(context, message = "") {
  const summary = getSalesSummary(context);
  if (!summary.available) {
    return { agent: "Sales Agent", available: false, canAnswer: false, unsupportedReason: summary.message, findings: [summary.message], metrics: {} };
  }

  const msg = message.toLowerCase();
  const sales = context.salesRecords || [];

  if (/\b(customer lifetime value|clv|ltv|churn rate|nps|net promoter score|customer satisfaction)\b/i.test(msg)) {
    const match = msg.match(/\b(customer lifetime value|clv|ltv|churn rate|nps|net promoter score|customer satisfaction)\b/i)[0];
    return {
      agent: "Sales Agent",
      available: true,
      canAnswer: false,
      unsupportedReason: `The active dataset does not contain "${match}" data in sales records.`,
      findings: [`I can't determine "${match}" from the active dataset because it does not contain a "${match}" field in the sales records.`],
      metrics: { recordCount: summary.recordCount },
    };
  }

  if (/\b(risk|risks|underperform|warning|attention)\b/i.test(msg)) {
    const risks = [];
    if (summary.bottomDepartment) {
      risks.push(`${summary.bottomDepartment.department} has the lowest sales revenue at ${currencySymbol(context)}${formatCurrency(summary.bottomDepartment.revenue)} and ${formatPercent(summary.bottomDepartment.attainmentPct)} target attainment.`);
    }
    if (summary.trend?.available && summary.trend.direction === "down") {
      risks.push(`Recorded sales revenue is down ${Math.abs(summary.trend.changePct)}% versus the earlier available period.`);
    }
    if (!risks.length) {
      risks.push(`No sales risk indicator exceeded the available evidence thresholds; total revenue is ${currencySymbol(context)}${formatCurrency(summary.totalRevenue)} with ${formatPercent(summary.targetAttainmentPct)} target attainment.`);
    }
    return {
      agent: "Sales Agent",
      available: true,
      canAnswer: true,
      intent: "sales_risk",
      metrics: { totalRevenue: summary.totalRevenue, targetAttainmentPct: summary.targetAttainmentPct, bottomDepartment: summary.bottomDepartment, trend: summary.trend },
      findings: risks,
      caveats: ["These are observed sales indicators, not proof of causation."],
    };
  }

  if (/\b(month|monthly|period|quarter|week|weekly)\b/i.test(msg) && /\b(target|attainment|achievement|quota|kpi)\b/i.test(msg)) {
    const monthly = calculateMonthlyTargetAchievement(sales);
    if (!monthly.available) {
      return {
        agent: "Sales Agent",
        available: true,
        canAnswer: false,
        intent: "sales_monthly_target_achievement",
        unsupportedReason: "No valid month has both sales revenue and a positive target.",
        findings: ["Monthly target achievement cannot be calculated because no valid month has both sales revenue and a positive target."],
        metrics: monthly,
      };
    }
    return {
      agent: "Sales Agent",
      available: true,
      canAnswer: true,
      intent: "sales_monthly_target_achievement",
      metrics: monthly,
      findings: [
        `${monthly.highestMonth.month} had the highest sales target achievement at ${monthly.highestMonth.achievementPct}% (${formatCurrency(monthly.highestMonth.revenue)} revenue against ${formatCurrency(monthly.highestMonth.target)} target).`,
      ],
      evidence: monthly.months,
      caveats: [
        "Repeated target values within a department and month were counted once to avoid double-counting transaction-level target copies.",
        ...(monthly.excludedRows ? [`${monthly.excludedRows} records were excluded because their date, revenue, or target was missing or invalid.`] : []),
      ],
    };
  }

  if (/\b(region|regional|geography|location|territory|zone|south|north|east|west)\b/i.test(msg)) {
    const hasRegionData = sales.some((r) => Boolean(String(r.region || "").trim()));
    if (!hasRegionData) {
      return {
        agent: "Sales Agent",
        available: true,
        canAnswer: false,
        unsupportedReason: "The active dataset does not contain populated region data in sales records.",
        findings: [
          "The active dataset does not contain regional sales breakdown data (the 'region' field is not populated).",
          `However, total sales revenue across all departments is ${currencySymbol(context)}${formatCurrency(summary.totalRevenue)} with ${formatPercent(summary.targetAttainmentPct)} target attainment.`,
        ],
        metrics: { totalRevenue: summary.totalRevenue, byDepartment: summary.byDepartment },
      };
    }

    const byRegion = Object.entries(groupBy(sales, (r) => r.region)).map(([region, rows]) => ({
      region,
      revenue: round(sum(rows.map((r) => r.revenue)), 2),
      orders: round(sum(rows.map((r) => r.orders))),
    })).sort((a, b) => b.revenue - a.revenue);

    const topRegion = byRegion[0];
    const pct = summary.totalRevenue ? round((topRegion.revenue / summary.totalRevenue) * 100, 1) : 0;
    const findings = [
      `${topRegion.region} region generated the highest sales revenue at ${currencySymbol(context)}${formatCurrency(topRegion.revenue)} (${pct}% of total sales revenue).`,
      `Regional sales breakdown:\n${byRegion.map((r) => `- ${r.region}: ${currencySymbol(context)}${formatCurrency(r.revenue)} (${r.orders} orders)`).join("\n")}`,
    ];

    return {
      agent: "Sales Agent",
      available: true,
      canAnswer: true,
      intent: "sales_region",
      metrics: { topRegion, byRegion, totalRevenue: summary.totalRevenue },
      findings,
    };
  }

  if (/\b(product|products|category|categories|item|items)\b/i.test(msg)) {
    const hasProductData = sales.some((r) => Boolean(String(r.productCategory || "").trim()));
    if (!hasProductData) {
      return {
        agent: "Sales Agent",
        available: true,
        canAnswer: false,
        unsupportedReason: "The active dataset does not contain populated product category data.",
        findings: [
          "The active dataset does not contain product category breakdown data (the 'productCategory' field is empty).",
          `Total sales revenue across departments is ${currencySymbol(context)}${formatCurrency(summary.totalRevenue)}.`,
        ],
        metrics: { totalRevenue: summary.totalRevenue },
      };
    }

    const byCategory = Object.entries(groupBy(sales, (r) => r.productCategory)).map(([category, rows]) => ({
      category,
      revenue: round(sum(rows.map((r) => r.revenue)), 2),
      unitsSold: round(sum(rows.map((r) => r.unitsSold))),
    })).sort((a, b) => b.revenue - a.revenue);

    const topCategory = byCategory[0];
    const findings = [
      `Top performing product category is ${topCategory.category} with ${currencySymbol(context)}${formatCurrency(topCategory.revenue)} in revenue (${topCategory.unitsSold} units sold).`,
      `Product category breakdown:\n${byCategory.map((c) => `- ${c.category}: ${currencySymbol(context)}${formatCurrency(c.revenue)} (${c.unitsSold} units)`).join("\n")}`,
    ];

    return {
      agent: "Sales Agent",
      available: true,
      canAnswer: true,
      intent: "sales_product",
      metrics: { topCategory, byCategory },
      findings,
    };
  }

  if (/\b(revenue|sales|target|attainment|department|top|highest|best|compare)\b/i.test(msg)) {
    const topDept = summary.topDepartment;
    const botDept = summary.bottomDepartment;
    const findings = [
      `Total sales revenue across all ${summary.recordCount} sales records is ${currencySymbol(context)}${formatCurrency(summary.totalRevenue)} against a target of ${currencySymbol(context)}${formatCurrency(summary.totalTarget)} (${formatPercent(summary.targetAttainmentPct)} target attainment).`,
    ];
    if (topDept) {
      findings.push(`${topDept.department} department generated the highest sales revenue (${currencySymbol(context)}${formatCurrency(topDept.revenue)}, ${topDept.attainmentPct}% target attainment).`);
    }
    if (botDept && botDept.department !== topDept?.department) {
      findings.push(`${botDept.department} department generated the lowest sales revenue (${currencySymbol(context)}${formatCurrency(botDept.revenue)}, ${botDept.attainmentPct}% target attainment).`);
    }
    if (summary.trend?.available) {
      findings.push(`Sales revenue trend is ${summary.trend.direction} by ${Math.abs(summary.trend.changePct)}% compared to earlier available periods.`);
    }

    return {
      agent: "Sales Agent",
      available: true,
      canAnswer: true,
      intent: "sales_revenue",
      metrics: { totalRevenue: summary.totalRevenue, totalTarget: summary.totalTarget, targetAttainmentPct: summary.targetAttainmentPct, topDepartment: topDept, bottomDepartment: botDept },
      findings,
    };
  }

  const defaultFindings = [
    `Total sales revenue is ${currencySymbol(context)}${formatCurrency(summary.totalRevenue)} across ${summary.recordCount} records, with ${formatPercent(summary.targetAttainmentPct)} target attainment.`,
  ];
  if (summary.topDepartment) defaultFindings.push(`${summary.topDepartment.department} department generated the highest sales revenue (${currencySymbol(context)}${formatCurrency(summary.topDepartment.revenue)}).`);
  if (summary.trend?.available) defaultFindings.push(`Revenue trend is ${summary.trend.direction} by ${Math.abs(summary.trend.changePct)}%.`);

  return {
    agent: "Sales Agent",
    available: true,
    canAnswer: true,
    intent: "sales_general",
    metrics: summary,
    findings: defaultFindings,
  };
}

export function analyzeFinanceQuestion(context, message = "") {
  const summary = getFinanceSummary(context);
  if (!summary.available) {
    return { agent: "Finance Agent", available: false, canAnswer: false, unsupportedReason: summary.message, findings: [summary.message], metrics: {} };
  }

  const msg = message.toLowerCase();

  if (/\b(stock price|market cap|valuation|crypto|dividend|share price)\b/i.test(msg)) {
    const match = msg.match(/\b(stock price|market cap|valuation|crypto|dividend|share price)\b/i)[0];
    return {
      agent: "Finance Agent",
      available: true,
      canAnswer: false,
      unsupportedReason: `The active dataset does not contain "${match}" data in finance records.`,
      findings: [`I can't determine "${match}" from the active dataset because it does not contain a "${match}" field for financial records.`],
      metrics: { recordCount: summary.recordCount },
    };
  }

  if (/\b(expense|expenses|cost|costs|spending|spent)\b/i.test(msg)) {
    const deptsByExpense = [...(summary.byDepartment || [])].sort((a, b) => b.expenses - a.expenses);
    const highestExpenseDept = deptsByExpense[0];

    const findings = [
      `Total financial expenses across all departments equal ${currencySymbol(context)}${formatCurrency(summary.totalExpenses)}.`,
    ];
    if (highestExpenseDept) {
      findings.push(`${highestExpenseDept.department} department incurred the highest total expenses at ${currencySymbol(context)}${formatCurrency(highestExpenseDept.expenses)} (Revenue: ${currencySymbol(context)}${formatCurrency(highestExpenseDept.revenue)}, Net Profit: ${currencySymbol(context)}${formatCurrency(highestExpenseDept.netProfit)}).`);
    }
    findings.push(`Expenses breakdown by department:\n${deptsByExpense.map((d) => `- ${d.department}: ${currencySymbol(context)}${formatCurrency(d.expenses)} in expenses`).join("\n")}`);

    return {
      agent: "Finance Agent",
      available: true,
      canAnswer: true,
      intent: "finance_expenses",
      metrics: { totalExpenses: summary.totalExpenses, highestExpenseDepartment: highestExpenseDept, byDepartment: summary.byDepartment },
      findings,
    };
  }

  if (/\b(profit|profitability|margin|net profit|bottom line)\b/i.test(msg)) {
    const lowestProfitDept = summary.lowestProfitDepartment;
    const deptsByProfit = [...(summary.byDepartment || [])].sort((a, b) => b.netProfit - a.netProfit);
    const highestProfitDept = deptsByProfit[0];

    const findings = [
      `Total net profit is ${currencySymbol(context)}${formatCurrency(summary.netProfit)} on total revenue of ${currencySymbol(context)}${formatCurrency(summary.totalRevenue)} (${summary.profitMarginPct}% profit margin).`,
    ];
    if (highestProfitDept) findings.push(`${highestProfitDept.department} department generated the highest net profit (${currencySymbol(context)}${formatCurrency(highestProfitDept.netProfit)}).`);
    if (lowestProfitDept && lowestProfitDept.department !== highestProfitDept?.department) {
      findings.push(`${lowestProfitDept.department} department generated the lowest net profit (${currencySymbol(context)}${formatCurrency(lowestProfitDept.netProfit)}).`);
    }
    if (summary.trend?.available) {
      findings.push(`Net profit trend is ${summary.trend.direction} by ${Math.abs(summary.trend.changePct)}% across available financial periods.`);
    }

    return {
      agent: "Finance Agent",
      available: true,
      canAnswer: true,
      intent: "finance_profit",
      metrics: { totalRevenue: summary.totalRevenue, totalExpenses: summary.totalExpenses, netProfit: summary.netProfit, profitMarginPct: summary.profitMarginPct, lowestProfitDepartment: lowestProfitDept },
      findings,
    };
  }

  const defaultFindings = [
    `Finance records show total revenue of ${currencySymbol(context)}${formatCurrency(summary.totalRevenue)}, total expenses of ${currencySymbol(context)}${formatCurrency(summary.totalExpenses)}, and net profit of ${currencySymbol(context)}${formatCurrency(summary.netProfit)} (${summary.profitMarginPct}% margin).`,
  ];
  if (summary.lowestProfitDepartment) defaultFindings.push(`${summary.lowestProfitDepartment.department} department has the lowest net profit (${currencySymbol(context)}${formatCurrency(summary.lowestProfitDepartment.netProfit)}).`);

  return {
    agent: "Finance Agent",
    available: true,
    canAnswer: true,
    intent: "finance_general",
    metrics: summary,
    findings: defaultFindings,
  };
}

export function analyzeMarketingQuestion(context, message = "") {
  const summary = getMarketingSummary(context);
  if (!summary.available) {
    return { agent: "Marketing Agent", available: false, canAnswer: false, unsupportedReason: summary.message, findings: [summary.message], metrics: {} };
  }

  const msg = message.toLowerCase();

  if (/\b(brand awareness|social mentions|influencer score|sentiment score)\b/i.test(msg)) {
    const match = msg.match(/\b(brand awareness|social mentions|influencer score|sentiment score)\b/i)[0];
    return {
      agent: "Marketing Agent",
      available: true,
      canAnswer: false,
      unsupportedReason: `The active dataset does not contain "${match}" data in marketing records.`,
      findings: [`I can't determine "${match}" from the active dataset because it does not contain a "${match}" field in marketing records.`],
      metrics: { recordCount: summary.recordCount },
    };
  }

  if (/\b(campaign|campaigns|promo|promotions)\b/i.test(msg)) {
    const records = context.marketingRecords || [];
    const hasCampaign = records.some((r) => Boolean(String(r.campaign || "").trim()));
    if (!hasCampaign) {
      return {
        agent: "Marketing Agent",
        available: true,
        canAnswer: false,
        unsupportedReason: "The active dataset does not contain campaign names.",
        findings: ["The active dataset does not contain specific campaign name data."],
        metrics: { spend: summary.spend, revenue: summary.revenue },
      };
    }

    const byCampaign = Object.entries(groupBy(records, (r) => r.campaign)).map(([campaign, rows]) => {
      const spend = sum(rows.map((r) => r.spend));
      const revenue = sum(rows.map((r) => r.revenue));
      const conversions = sum(rows.map((r) => r.conversions));
      const roiPct = spend ? round(((revenue - spend) / spend) * 100, 1) : null;
      return { campaign, spend: round(spend, 2), revenue: round(revenue, 2), conversions: round(conversions), roiPct };
    });

    const rankedCampaigns = byCampaign.filter((campaign) => campaign.roiPct !== null).sort((a, b) => b.roiPct - a.roiPct);
    if (!rankedCampaigns.length) return {
      agent: "Marketing Agent", available: true, canAnswer: false,
      unsupportedReason: "Campaign ROI cannot be calculated because all available campaign spend values are zero or missing.",
      findings: ["Campaign ROI is unavailable because the spend denominator is zero or missing for every campaign."],
      metrics: { byCampaign, recordCount: summary.recordCount },
    };
    const topCampaign = rankedCampaigns[0];
    const botCampaign = rankedCampaigns.at(-1);

    const findings = [
      `Top performing marketing campaign is "${topCampaign.campaign}" with an ROI of ${topCampaign.roiPct}% (Attributed Revenue: ${currencySymbol(context)}${formatCurrency(topCampaign.revenue)}, Spend: ${currencySymbol(context)}${formatCurrency(topCampaign.spend)}, Conversions: ${topCampaign.conversions}).`,
    ];
    if (botCampaign && botCampaign.campaign !== topCampaign.campaign) {
      findings.push(`Lowest performing campaign is "${botCampaign.campaign}" with an ROI of ${botCampaign.roiPct}%.`);
    }
    findings.push(`Campaign performance breakdown:\n${byCampaign.map((c) => `- ${c.campaign}: ${c.roiPct}% ROI (${currencySymbol(context)}${formatCurrency(c.revenue)} revenue from ${currencySymbol(context)}${formatCurrency(c.spend)} spend)`).join("\n")}`);

    return {
      agent: "Marketing Agent",
      available: true,
      canAnswer: true,
      intent: "marketing_campaign",
      metrics: { topCampaign, bottomCampaign: botCampaign, byCampaign },
      findings,
    };
  }

  if (/\b(lead|leads)\b/i.test(msg) && !/\b(channel|source)\b/i.test(msg)) {
    const records = context.marketingRecords || [];
    const leadIdField = records.some((record) => hasOwnValue(record, "leadId"))
      ? "leadId"
      : records.some((record) => hasOwnValue(record, "lead_id")) ? "lead_id" : null;
    const validLeadIds = leadIdField
      ? records.map((record) => String(record[leadIdField]).trim()).filter(Boolean)
      : [];
    const requestsDistinct = /\b(distinct|unique)\b/i.test(msg);
    const requestsRecordCount = /\b(record|records|row|rows)\b/i.test(msg) && !/\b(total|sum)\b/i.test(msg);
    const recordsWithLeadField = records.filter((record) => hasOwnValue(record, "leads") && Number.isFinite(Number(record.leads)));
    if (requestsDistinct && leadIdField && validLeadIds.length) {
      const leadCount = new Set(validLeadIds).size;
      return {
        agent: "Marketing Agent",
        available: true,
        canAnswer: true,
        intent: "marketing_lead_count",
        metrics: {
          leadCount,
          metric: "leads",
          aggregation: "distinct_count",
          sourceColumn: leadIdField,
          recordsIncluded: validLeadIds.length,
          recordCount: summary.recordCount,
          validationStatus: "verified",
        },
        findings: [`${leadCount} distinct leads were identified across ${validLeadIds.length} marketing records.`],
        caveats: ["Distinct lead identifiers were counted; repeated identifiers were counted once."],
      };
    }
    if (requestsRecordCount && !recordsWithLeadField.length && records.length) {
      const leadRecords = records.filter((record) => hasOwnValue(record, "leadId") || hasOwnValue(record, "lead_id"));
      if (leadRecords.length) {
        return {
          agent: "Marketing Agent",
          available: true,
          canAnswer: true,
          intent: "marketing_lead_count",
          metrics: {
            leadCount: leadRecords.length,
            metric: "lead records",
            aggregation: "count",
            sourceColumn: leadIdField || "marketingRecords",
            recordsIncluded: leadRecords.length,
            recordCount: summary.recordCount,
            validationStatus: "verified",
          },
          findings: [`${leadRecords.length} marketing records represent individual leads.`],
          caveats: ["The result counts records with a valid lead identifier."],
        };
      }
    }
    if (!recordsWithLeadField.length) {
      return {
        agent: "Marketing Agent",
        available: true,
        canAnswer: false,
        intent: "marketing_lead_count",
        unsupportedReason: "The active dataset does not contain a valid leads field in marketing records.",
        findings: ["Lead count cannot be determined because no valid leads values are present in the active marketing records."],
        metrics: {
          metric: "leads",
          aggregation: requestsDistinct ? "distinct_count" : "sum",
          sourceColumn: "leads",
          recordCount: summary.recordCount,
          validationStatus: "unsupported",
        },
      };
    }
    const leadCount = round(sum(recordsWithLeadField.map((record) => record.leads)));
    return {
      agent: "Marketing Agent",
      available: true,
      canAnswer: true,
      intent: "marketing_lead_count",
      metrics: {
        leadCount,
        metric: "leads",
        aggregation: "sum",
        sourceColumn: "leads",
        recordsIncluded: recordsWithLeadField.length,
        recordCount: summary.recordCount,
        validationStatus: "verified",
      },
      findings: [`${leadCount} leads were generated across ${recordsWithLeadField.length} marketing records with valid lead values.`],
      evidence: recordsWithLeadField.map((record) => ({ date: record.marketingDate, channel: record.channel, leads: Number(record.leads) })),
      caveats: ["The result is a sum of valid record-level leads values; missing or invalid lead values are excluded."],
    };
  }

  if (/\b(channel|channels|lead|leads|channel ROI|source)\b/i.test(msg)) {
    if (/\b(channel|channels)\b/i.test(msg) && !context.marketingRecords.some((record) => String(record.channel || "").trim())) {
      return {
        agent: "Marketing Agent",
        available: true,
        canAnswer: false,
        intent: "marketing_channel_revenue_ranking",
        unsupportedReason: "The active dataset does not contain a populated marketing channel field.",
        findings: ["Marketing channel analysis cannot be calculated because no populated channel values are available."],
        metrics: { recordCount: summary.recordCount },
      };
    }
    const topChannel = summary.topChannel;
    const botChannel = summary.bottomChannel;
    const asksRevenue = /\b(highest|lowest|top|bottom|most|least)\b/i.test(msg) && /\brevenue\b/i.test(msg);
    const byRevenue = [...summary.byChannel].sort((left, right) => right.revenue - left.revenue);
    const revenueWinner = asksRevenue ? (/\blowest|bottom|least\b/i.test(msg) ? byRevenue.at(-1) : byRevenue[0]) : null;
    const findings = [
      `Total marketing spend is ${currencySymbol(context)}${formatCurrency(summary.spend)} generating ${currencySymbol(context)}${formatCurrency(summary.revenue)} attributed revenue and ${summary.conversions} conversions.`,
    ];
    if (asksRevenue && revenueWinner) {
      findings.unshift(`${revenueWinner.channel} generated the ${/\blowest|bottom|least\b/i.test(msg) ? "lowest" : "highest"} marketing revenue at ${currencySymbol(context)}${formatCurrency(revenueWinner.revenue)}.`);
      return {
        agent: "Marketing Agent",
        available: true,
        canAnswer: true,
        intent: "marketing_channel_revenue_ranking",
        metrics: {
          byChannel: byRevenue,
          selected: revenueWinner,
          metric: "revenue",
          aggregation: "sum",
          grouping: "channel",
          sortDirection: /\blowest|bottom|least\b/i.test(msg) ? "asc" : "desc",
          selectionRule: "extreme",
        },
        findings,
      };
    }
    if (topChannel) {
      findings.push(`${topChannel.channel} is the best performing marketing channel with ${topChannel.roiPct}% ROI (${currencySymbol(context)}${formatCurrency(topChannel.revenue)} revenue on ${currencySymbol(context)}${formatCurrency(topChannel.spend)} spend).`);
    }
    if (botChannel && botChannel.channel !== topChannel?.channel) {
      findings.push(`${botChannel.channel} is the lowest performing channel with ${botChannel.roiPct}% ROI.`);
    }

    return {
      agent: "Marketing Agent",
      available: true,
      canAnswer: true,
      intent: "marketing_channel",
      metrics: { topChannel, bottomChannel: botChannel, byChannel: summary.byChannel },
      findings,
    };
  }

  if (/\b(conversion|conversions|conversion rate|spend|clicks|impressions)\b/i.test(msg)) {
    const findings = [
      `Marketing campaigns drove a total of ${summary.conversions} conversions from a total spend of ${currencySymbol(context)}${formatCurrency(summary.spend)}.`,
      `Total attributed revenue from marketing is ${currencySymbol(context)}${formatCurrency(summary.revenue)}.`,
    ];
    if (summary.topChannel) findings.push(`Top channel by ROI is ${summary.topChannel.channel} (${summary.topChannel.roiPct}% ROI).`);

    return {
      agent: "Marketing Agent",
      available: true,
      canAnswer: true,
      intent: "marketing_conversion",
      metrics: summary,
      findings,
    };
  }

  const defaultFindings = [
    `Marketing records show ${currencySymbol(context)}${formatCurrency(summary.spend)} total spend, ${currencySymbol(context)}${formatCurrency(summary.revenue)} attributed revenue, and ${summary.conversions} total conversions.`,
  ];
  if (summary.topChannel) defaultFindings.push(`${summary.topChannel.channel} has the highest measured ROI (${summary.topChannel.roiPct}%).`);

  return {
    agent: "Marketing Agent",
    available: true,
    canAnswer: true,
    intent: "marketing_general",
    metrics: summary,
    findings: defaultFindings,
  };
}

export function analyzeOperationsQuestion(context, message = "") {
  const summary = getOperationsSummary(context);
  if (!summary.available) {
    return { agent: "Operations Agent", available: false, canAnswer: false, unsupportedReason: summary.message, findings: [summary.message], metrics: {} };
  }

  const msg = message.toLowerCase();

  if (/\b(vendor rating|shipping supplier name|carbon footprint|warehouse temperature)\b/i.test(msg)) {
    const match = msg.match(/\b(vendor rating|shipping supplier name|carbon footprint|warehouse temperature)\b/i)[0];
    return {
      agent: "Operations Agent",
      available: true,
      canAnswer: false,
      unsupportedReason: `The active dataset does not contain "${match}" data in operations records.`,
      findings: [`I can't determine "${match}" from the active dataset because it does not contain a "${match}" field in operations records.`],
      metrics: { recordCount: summary.recordCount },
    };
  }

  if (/\b(bottleneck|bottlenecks|efficiency|efficient|lowest|defect|defects|defect rate|utilization|downtime|delivery|cycle time)\b/i.test(msg)) {
    const highestDefectDept = summary.highestDefectDepartment;
    const lowestUtilDept = summary.lowestUtilizationDepartment;
    const asksEfficiency = /\befficien|lowest utilization|capacity utilization\b/i.test(msg);

    const findings = [
      `Average operational metrics across the organization: ${summary.utilizationPct}% utilization, ${summary.defectRatePct}% defect rate, and ${summary.onTimeDeliveryPct}% on-time delivery.`,
    ];
    if (highestDefectDept && !asksEfficiency) {
      findings.push(`${highestDefectDept.department} has the highest average defect rate at ${highestDefectDept.defectRatePct}% (with ${highestDefectDept.downtimeMinutes} total downtime minutes).`);
    }
    if (lowestUtilDept && (asksEfficiency || lowestUtilDept.department !== highestDefectDept?.department)) {
      findings.push(`${lowestUtilDept.department} has the lowest average capacity utilization at ${lowestUtilDept.utilizationPct}%.`);
    }

    return {
      agent: "Operations Agent",
      available: true,
      canAnswer: true,
      intent: "operations_efficiency",
      metrics: {
        utilizationPct: summary.utilizationPct,
        defectRatePct: summary.defectRatePct,
        onTimeDeliveryPct: summary.onTimeDeliveryPct,
        highestDefectDepartment: highestDefectDept,
        lowestUtilizationDepartment: lowestUtilDept,
        requestedIndicator: asksEfficiency ? "utilizationPct" : "defectRatePct",
      },
      findings,
    };
  }

  const defaultFindings = [
    `Operations records average ${summary.utilizationPct}% capacity utilization, ${summary.defectRatePct}% defect rate, and ${summary.onTimeDeliveryPct}% on-time delivery.`,
  ];
  if (summary.highestDefectDepartment) defaultFindings.push(`${summary.highestDefectDepartment.department} has the highest average defect rate (${summary.highestDefectDepartment.defectRatePct}%).`);

  return {
    agent: "Operations Agent",
    available: true,
    canAnswer: true,
    intent: "operations_general",
    metrics: summary,
    findings: defaultFindings,
  };
}
