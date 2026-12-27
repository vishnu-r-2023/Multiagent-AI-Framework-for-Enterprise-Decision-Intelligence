const normalizeName = (value) => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
const round2 = (value) => Number.isFinite(Number(value)) ? Number(Number(value).toFixed(2)) : null;
const MONTHLY_TABLES = new Set([
  "HR_Monthly", "Sales_Monthly", "Finance_Monthly", "Marketing_Campaigns", "Operations_Monthly",
]);

export const NORMALIZED_TABLE_SCHEMAS = Object.freeze({
  Employees: { key: "EmployeeID", fields: { EmployeeID: "string", DepartmentID: "string", Department: "string", JobRole: "string", RegionID: "string", Region: "string", HireDate: "date", Age: "number", AnnualSalaryINR: "number", EmploymentType: "string", Gender: "string", EducationLevel: "string", BaselinePerformance: "number", BaselineSatisfaction: "number", BaselineWorkLifeBalance: "number", SyntheticRecord: "boolean" }, optional: ["DepartmentID", "RegionID", "Gender", "EducationLevel"] },
  HR_Monthly: { key: "HRRecordID", grain: ["Period", "EmployeeID"], fields: { HRRecordID: "string", Period: "month", EmployeeID: "string", DepartmentID: "string", Department: "string", JobRole: "string", RegionID: "string", Region: "string", TenureMonths: "number", Age: "number", AnnualSalaryINR: "number", MonthlyIncomeINR: "number", PerformanceRating: "number", JobSatisfaction: "number", WorkLifeBalance: "number", AttritionThisMonth: "yesNo", ActiveAtMonthEnd: "yesNo", SyntheticRecord: "boolean" }, optional: ["DepartmentID", "RegionID", "Age", "MonthlyIncomeINR"] },
  Sales_Monthly: { key: "SalesRecordID", grain: ["Period", "Department", "Region", "ProductCategory"], fields: { SalesRecordID: "string", Period: "month", DepartmentID: "string", Department: "string", RegionID: "string", Region: "string", ProductID: "string", ProductCategory: "string", UnitsSold: "number", SalesRevenueINR: "number", SalesTargetINR: "number", SalesTargetAttainmentPct: "number", AverageSellingPriceINR: "number", SyntheticRecord: "boolean" }, optional: ["DepartmentID", "RegionID", "ProductID"] },
  Finance_Monthly: { key: "FinanceRecordID", grain: ["Period", "Department"], fields: { FinanceRecordID: "string", Period: "month", DepartmentID: "string", Department: "string", RevenueINR: "number", OperatingExpensesINR: "number", NetProfitINR: "number", ProfitMarginPct: "number", BudgetAllocatedINR: "number", BudgetVarianceINR: "number", SyntheticRecord: "boolean" }, optional: ["DepartmentID"] },
  Marketing_Campaigns: { key: "CampaignID", grain: ["Period", "MarketingChannel"], fields: { CampaignID: "string", Period: "month", DepartmentID: "string", Department: "string", CampaignName: "string", MarketingChannel: "string", RegionID: "string", Region: "string", MarketingSpendINR: "number", LeadsGenerated: "number", Conversions: "number", AttributedRevenueINR: "number", MarketingROIPct: "number", CostPerLeadINR: "number", ConversionRatePct: "number", SyntheticRecord: "boolean" }, optional: ["DepartmentID", "RegionID"] },
  Operations_Monthly: { key: "OperationsRecordID", grain: ["Period", "Department", "Region"], fields: { OperationsRecordID: "string", Period: "month", DepartmentID: "string", Department: "string", RegionID: "string", Region: "string", ProcessCycleTimeHrs: "number", CapacityUtilizationPct: "number", DefectRatePct: "number", OnTimeDeliveryPct: "number", DowntimeHours: "number", SyntheticRecord: "boolean" }, optional: ["DepartmentID", "RegionID"] },
  Dim_Department: { key: "DepartmentID", fields: { DepartmentID: "string", Department: "string", Description: "string", CostCenter: "string", IsActive: "boolean", SyntheticRecord: "boolean" }, optional: ["CostCenter", "IsActive"] },
  Dim_Region: { key: "RegionID", fields: { RegionID: "string", Region: "string", Country: "string", Currency: "string", Description: "string", SyntheticRecord: "boolean" }, optional: ["Country", "Currency", "Description"] },
  Dim_Product: { key: "ProductID", fields: { ProductID: "string", ProductCategory: "string", Description: "string", IsActive: "boolean", SyntheticRecord: "boolean" }, optional: ["Description", "IsActive"] },
  Data_Dictionary: { key: "Field", fields: { Field: "string", Description: "string", Tables: "string", FieldName: "string", Definition: "string", RowGrain: "string", RuleOrRelationship: "string", Table: "string", DataType: "string" }, optional: ["Tables", "FieldName", "Definition", "RowGrain", "RuleOrRelationship", "Table", "DataType"] },
  Quality_Checks: { key: "Table", fields: { Table: "string", Rows: "number", Columns: "number", DuplicateRows: "number", MissingCells: "number", StartPeriod: "date", EndPeriod: "date" }, nullable: ["StartPeriod", "EndPeriod"] },
});

const QUALITY_TABLES = Object.freeze([
  "Employees", "HR_Monthly", "Sales_Monthly", "Finance_Monthly", "Marketing_Campaigns",
  "Operations_Monthly", "Dim_Department", "Dim_Region", "Dim_Product",
]);
const NON_TEMPORAL_TABLES = new Set(["Dim_Department", "Dim_Region", "Dim_Product"]);

export const NORMALIZED_REQUIRED_TABLES = Object.freeze([
  "Employees", "HR_Monthly", "Sales_Monthly", "Finance_Monthly", "Marketing_Campaigns", "Operations_Monthly",
]);

const optionalTables = new Set(["Dim_Department", "Dim_Region", "Dim_Product", "Data_Dictionary", "Quality_Checks"]);

const parseDate = (value) => {
  if (value instanceof Date && Number.isFinite(value.getTime())) return new Date(value.getTime());
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400000));
  }
  const raw = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(raw)) return null;
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) ? date : null;
};

const coerceValue = (value, type, monthly) => {
  if (value === null || value === undefined || String(value).trim() === "") return { value: null, error: "is blank" };
  if (type === "string") {
    if (typeof value !== "string" && typeof value !== "number") return { value: null, error: "must be text" };
    const text = String(value).trim();
    return text ? { value: text } : { value: null, error: "is blank" };
  }
  if (type === "number") {
    const number = typeof value === "number" ? value : Number(String(value).trim());
    return Number.isFinite(number) ? { value: number } : { value: null, error: "must be a finite number" };
  }
  if (type === "boolean") {
    if (typeof value === "boolean") return { value };
    const text = String(value).trim().toLowerCase();
    if (["true", "1", "yes"].includes(text)) return { value: true };
    if (["false", "0", "no"].includes(text)) return { value: false };
    return { value: null, error: "must be true or false" };
  }
  if (type === "yesNo") {
    const text = typeof value === "boolean" ? (value ? "yes" : "no") : String(value).trim().toLowerCase();
    if (["yes", "y", "true", "1"].includes(text)) return { value: "Yes" };
    if (["no", "n", "false", "0"].includes(text)) return { value: "No" };
    return { value: null, error: "must be Yes or No" };
  }
  if (type === "date" || type === "month") {
    const date = parseDate(value);
    if (!date) return { value: null, error: "must be a valid ISO date (YYYY-MM-DD)" };
    if (monthly && date.getUTCDate() !== 1) return { value: null, error: "monthly Period must be the first day of the month" };
    return { value: date };
  }
  return { value, error: null };
};

const buildRows = (workbook, sheetName, issues, sourceStats) => {
  const actualName = workbook.sheetNames.find((name) => normalizeName(name) === normalizeName(sheetName));
  if (!actualName) return null;
  const sourceRows = workbook.sheets[actualName] || [];
  const sourceHeaders = Object.keys(sourceRows[0] || {});
  const missingCells = sourceRows.reduce((count, source) => count + sourceHeaders.filter((header) =>
    source[header] === null || source[header] === undefined || String(source[header]).trim() === ""
  ).length, 0);
  sourceStats[sheetName] = {
    rowCount: sourceRows.length,
    columnCount: sourceHeaders.length,
    missingCells,
    headers: sourceHeaders,
  };
  const headerMap = new Map();
  sourceHeaders.forEach((header) => {
    const normalized = normalizeName(header);
    if (headerMap.has(normalized)) issues.push(`${actualName}: duplicate header after normalization: "${header}".`);
    else headerMap.set(normalized, header);
  });

  const schema = NORMALIZED_TABLE_SCHEMAS[sheetName];
  const optional = new Set(schema.optional || []);
  const nullable = new Set([...(schema.optional || []), ...(schema.nullable || [])]);
  const resolved = Object.fromEntries(Object.keys(schema.fields).map((field) => [field, headerMap.get(normalizeName(field)) || null]));
  const missing = Object.entries(resolved).filter(([field, header]) => !header && !optional.has(field)).map(([field]) => field);
  if (missing.length) {
    issues.push(`${actualName} is missing required column(s): ${missing.join(", ")}.`);
    return [];
  }
  const supportedHeaders = new Set(Object.values(resolved).filter(Boolean));
  const unsupportedHeaders = sourceHeaders.filter((header) => !supportedHeaders.has(header));
  if (unsupportedHeaders.length) {
    issues.push(`${actualName} has unsupported column(s): ${unsupportedHeaders.join(", ")}. Supported columns are ${Object.keys(schema.fields).join(", ")}.`);
  }

  const output = [];
  sourceRows.forEach((source, index) => {
    const rowNumber = index + 2;
    const record = {};
    let invalid = false;
    for (const [field, type] of Object.entries(schema.fields)) {
      const rawValue = resolved[field] ? source[resolved[field]] : "";
      const isBlank = rawValue === null || rawValue === undefined || String(rawValue).trim() === "";
      const result = isBlank && nullable.has(field)
        ? { value: null }
        : coerceValue(rawValue, type, MONTHLY_TABLES.has(sheetName) && field === "Period");
      if (result.error) {
        issues.push(`${actualName} row ${rowNumber}: ${field} ${result.error}.`);
        invalid = true;
      }
      record[field] = result.value;
    }
    if (!invalid) output.push(record);
  });
  return output;
};

const duplicateCount = (rows, keyFields) => {
  const seen = new Set();
  let duplicates = 0;
  for (const row of rows) {
    const key = keyFields.map((field) => String(row[field] ?? "").trim()).join("\u001f");
    if (seen.has(key)) duplicates += 1;
    else seen.add(key);
  }
  return duplicates;
};

export const getNormalizedRecordKey = (tableName, record) => {
  if (tableName !== "Data_Dictionary") {
    const keyField = NORMALIZED_TABLE_SCHEMAS[tableName]?.key;
    return String(record?.[keyField] ?? "");
  }
  const field = String(record?.FieldName || record?.Field || "").trim().toLowerCase();
  const tableScope = String(record?.Table || record?.Tables || "").trim().toLowerCase();
  return tableScope ? tableScope + "::" + field : field;
};

const dictionaryDuplicateIssues = (rows) => {
  const groups = new Map();
  rows.forEach((row, index) => {
    const field = String(row.FieldName || row.Field || "").trim().toLowerCase();
    if (!field) return;
    const scopes = String(row.Table || row.Tables || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
    groups.set(field, [...(groups.get(field) || []), { rowNumber: index + 2, scopes }]);
  });
  const issues = [];
  for (const [field, definitions] of groups) {
    if (definitions.length < 2) continue;
    const seenScopes = new Set();
    let ambiguous = false;
    for (const definition of definitions) {
      if (!definition.scopes.length) ambiguous = true;
      for (const scope of definition.scopes) {
        if (seenScopes.has(scope)) ambiguous = true;
        seenScopes.add(scope);
      }
    }
    if (ambiguous) {
      issues.push("Data_Dictionary rows " + definitions.map(({ rowNumber }) => rowNumber).join(", ") + " contain duplicate Field \"" + field + "\" definitions with missing or overlapping table scope; provide one canonical definition or distinct Table/Field scopes.");
    }
  }
  return issues;
};

const checkFormula = (rows, label, expected) => {
  let count = 0;
  rows.forEach((row, index) => {
    const calculated = expected(row);
    if (calculated === null) return;
    if (Math.abs(Number(row[label]) - calculated) > 0.011) count += 1;
  });
  return count;
};

const formatQualityDate = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "");

const validateNormalizedTables = (tables, issues, warnings, sourceStats) => {
  for (const [table, rows] of Object.entries(tables)) {
    const schema = NORMALIZED_TABLE_SCHEMAS[table];
    const duplicates = table === "Data_Dictionary"
      ? duplicateCount(rows.map((row) => ({ key: getNormalizedRecordKey(table, row) })), ["key"])
      : duplicateCount(rows, [schema.key]);
    if (duplicates) issues.push(`${table} contains ${duplicates} duplicate primary key value(s) for ${schema.key}.`);
    if (schema.grain) {
      const duplicateGrains = duplicateCount(rows, schema.grain);
      if (duplicateGrains) issues.push(`${table} contains ${duplicateGrains} duplicate monthly grain record(s) (${schema.grain.join(" + ")}).`);
    }
  }

  issues.push(...dictionaryDuplicateIssues(tables.Data_Dictionary || []));

  const employeeIds = new Set((tables.Employees || []).map((row) => row.EmployeeID));
  const missingEmployees = (tables.HR_Monthly || []).filter((row) => !employeeIds.has(row.EmployeeID));
  if (missingEmployees.length) issues.push(`HR_Monthly has ${missingEmployees.length} EmployeeID foreign key value(s) not found in Employees.`);

  const references = [
    ["Employees", "DepartmentID", "Dim_Department", "DepartmentID"], ["Employees", "Department", "Dim_Department", "Department"], ["Employees", "RegionID", "Dim_Region", "RegionID"], ["Employees", "Region", "Dim_Region", "Region"],
    ["HR_Monthly", "DepartmentID", "Dim_Department", "DepartmentID"], ["HR_Monthly", "Department", "Dim_Department", "Department"], ["HR_Monthly", "RegionID", "Dim_Region", "RegionID"], ["HR_Monthly", "Region", "Dim_Region", "Region"],
    ["Sales_Monthly", "DepartmentID", "Dim_Department", "DepartmentID"], ["Sales_Monthly", "Department", "Dim_Department", "Department"], ["Sales_Monthly", "RegionID", "Dim_Region", "RegionID"], ["Sales_Monthly", "Region", "Dim_Region", "Region"], ["Sales_Monthly", "ProductID", "Dim_Product", "ProductID"], ["Sales_Monthly", "ProductCategory", "Dim_Product", "ProductCategory"],
    ["Finance_Monthly", "DepartmentID", "Dim_Department", "DepartmentID"], ["Finance_Monthly", "Department", "Dim_Department", "Department"], ["Marketing_Campaigns", "DepartmentID", "Dim_Department", "DepartmentID"], ["Marketing_Campaigns", "Department", "Dim_Department", "Department"], ["Marketing_Campaigns", "RegionID", "Dim_Region", "RegionID"], ["Marketing_Campaigns", "Region", "Dim_Region", "Region"],
    ["Operations_Monthly", "DepartmentID", "Dim_Department", "DepartmentID"], ["Operations_Monthly", "Department", "Dim_Department", "Department"], ["Operations_Monthly", "RegionID", "Dim_Region", "RegionID"], ["Operations_Monthly", "Region", "Dim_Region", "Region"],
  ];
  for (const [sourceTable, sourceField, dimensionTable, dimensionField] of references) {
    if (!tables[dimensionTable]) continue;
    const values = (tables[sourceTable] || []).map((row) => row[sourceField]).filter((value) => value !== null && value !== undefined && value !== "");
    if (!values.length) continue;
    const valid = new Set(tables[dimensionTable].map((row) => row[dimensionField]));
    const unmatched = new Set(values.filter((value) => !valid.has(value)));
    if (unmatched.size) issues.push(`${sourceTable}.${sourceField} has ${unmatched.size} value(s) missing from ${dimensionTable}.${dimensionField}: ${[...unmatched].slice(0, 5).join(", ")}.`);
  }

  const pairedDimensions = [
    ["Employees", "DepartmentID", "Department", "Dim_Department", "DepartmentID", "Department"],
    ["Employees", "RegionID", "Region", "Dim_Region", "RegionID", "Region"],
    ["HR_Monthly", "DepartmentID", "Department", "Dim_Department", "DepartmentID", "Department"],
    ["HR_Monthly", "RegionID", "Region", "Dim_Region", "RegionID", "Region"],
    ["Sales_Monthly", "DepartmentID", "Department", "Dim_Department", "DepartmentID", "Department"],
    ["Sales_Monthly", "RegionID", "Region", "Dim_Region", "RegionID", "Region"],
    ["Sales_Monthly", "ProductID", "ProductCategory", "Dim_Product", "ProductID", "ProductCategory"],
    ["Finance_Monthly", "DepartmentID", "Department", "Dim_Department", "DepartmentID", "Department"],
    ["Marketing_Campaigns", "DepartmentID", "Department", "Dim_Department", "DepartmentID", "Department"],
    ["Marketing_Campaigns", "RegionID", "Region", "Dim_Region", "RegionID", "Region"],
    ["Operations_Monthly", "DepartmentID", "Department", "Dim_Department", "DepartmentID", "Department"],
    ["Operations_Monthly", "RegionID", "Region", "Dim_Region", "RegionID", "Region"],
  ];
  for (const [sourceTable, idField, labelField, dimensionTable, dimensionId, dimensionLabel] of pairedDimensions) {
    if (!tables[dimensionTable]) continue;
    const labelsById = new Map(tables[dimensionTable].map((row) => [row[dimensionId], row[dimensionLabel]]));
    const mismatches = (tables[sourceTable] || []).filter((row) => row[idField] && row[labelField] && labelsById.has(row[idField]) && labelsById.get(row[idField]) !== row[labelField]);
    if (mismatches.length) issues.push(`${sourceTable}.${idField}/${labelField} relationship is inconsistent with ${dimensionTable} for ${mismatches.length} row(s).`);
  }

  const finance = tables.Finance_Monthly || [];
  const sales = tables.Sales_Monthly || [];
  const marketing = tables.Marketing_Campaigns || [];
  const mismatches = [
    ["Finance_Monthly.NetProfitINR", checkFormula(finance, "NetProfitINR", (row) => round2(row.RevenueINR - row.OperatingExpensesINR))],
    ["Finance_Monthly.ProfitMarginPct", checkFormula(finance, "ProfitMarginPct", (row) => row.RevenueINR ? round2((row.RevenueINR - row.OperatingExpensesINR) / row.RevenueINR * 100) : null)],
    ["Sales_Monthly.SalesTargetAttainmentPct", checkFormula(sales, "SalesTargetAttainmentPct", (row) => row.SalesTargetINR ? round2(row.SalesRevenueINR / row.SalesTargetINR * 100) : null)],
    ["Marketing_Campaigns.MarketingROIPct", checkFormula(marketing, "MarketingROIPct", (row) => row.MarketingSpendINR ? round2((row.AttributedRevenueINR - row.MarketingSpendINR) / row.MarketingSpendINR * 100) : null)],
    ["Marketing_Campaigns.CostPerLeadINR", checkFormula(marketing, "CostPerLeadINR", (row) => row.LeadsGenerated ? round2(row.MarketingSpendINR / row.LeadsGenerated) : null)],
    ["Marketing_Campaigns.ConversionRatePct", checkFormula(marketing, "ConversionRatePct", (row) => row.LeadsGenerated ? round2(row.Conversions / row.LeadsGenerated * 100) : null)],
  ];
  mismatches.filter(([, count]) => count).forEach(([name, count]) => issues.push(`${name} does not match its documented formula for ${count} row(s).`));

  const quality = tables.Quality_Checks;
  if (quality) {
    const qualityByTable = new Map();
    quality.forEach((row, index) => {
      const rowNumber = index + 2;
      if (!QUALITY_TABLES.includes(row.Table)) {
        issues.push(`Quality_Checks row ${rowNumber}: Table must be one of ${QUALITY_TABLES.join(", ")}; found "${row.Table}".`);
        return;
      }
      if (qualityByTable.has(row.Table)) {
        issues.push(`Quality_Checks row ${rowNumber}: duplicate Table value "${row.Table}".`);
        return;
      }
      qualityByTable.set(row.Table, { row, rowNumber });
    });
    QUALITY_TABLES.filter((table) => tables[table]).forEach((table) => {
      if (!qualityByTable.has(table)) issues.push(`Quality_Checks is missing a row for ${table}.`);
    });

    for (const row of quality) {
      const rows = tables[row.Table];
      if (!rows) {
        issues.push(`Quality_Checks references ${row.Table}, but that worksheet is not present in the workbook.`);
        continue;
      }
      const source = sourceStats[row.Table];
      const qualityRowNumber = qualityByTable.get(row.Table)?.rowNumber || "?";
      const primaryKeyField = NORMALIZED_TABLE_SCHEMAS[row.Table]?.key;
      const actualDuplicates = duplicateCount(rows, [primaryKeyField]);
      if (Number(row.Rows) !== source?.rowCount) issues.push(`Quality_Checks row ${qualityRowNumber}, Rows: expected ${source?.rowCount ?? "unavailable"} source data rows for ${row.Table}; found ${row.Rows}.`);
      if (Number(row.Columns) !== source?.columnCount) issues.push(`Quality_Checks row ${qualityRowNumber}, Columns: expected ${source?.columnCount ?? "unavailable"} source worksheet columns for ${row.Table}; found ${row.Columns}.`);
      if (Number(row.MissingCells) !== source?.missingCells) issues.push(`Quality_Checks row ${qualityRowNumber}, MissingCells: expected ${source?.missingCells ?? "unavailable"} blank source cells for ${row.Table}; found ${row.MissingCells}.`);
      if (Number(row.DuplicateRows) !== actualDuplicates) issues.push(`Quality_Checks row ${qualityRowNumber}, DuplicateRows: expected ${actualDuplicates} duplicate primary-key row(s) for ${row.Table}; found ${row.DuplicateRows}.`);

      if (NON_TEMPORAL_TABLES.has(row.Table)) {
        // Dimension tables have no temporal grain. Their optional quality-sheet
        // date cells are ignored and do not need to be surfaced as warnings.
        continue;
      }
      const dateField = row.Table === "Employees" ? "HireDate" : "Period";
      const actualDates = rows.map((record) => record[dateField]).filter((date) => date instanceof Date).sort((left, right) => left - right);
      if (!actualDates.length) {
        issues.push(`Quality_Checks row ${qualityRowNumber}: cannot validate StartPeriod and EndPeriod because ${row.Table}.${dateField} has no valid dates.`);
        continue;
      }
      const actualStart = actualDates[0].toISOString().slice(0, 10);
      const actualEnd = actualDates.at(-1).toISOString().slice(0, 10);
      if (!row.StartPeriod) issues.push(`Quality_Checks row ${qualityRowNumber}, StartPeriod: expected ${actualStart}; value is blank.`);
      else if (formatQualityDate(row.StartPeriod) !== actualStart) issues.push(`Quality_Checks row ${qualityRowNumber}, StartPeriod: expected ${actualStart}; found ${formatQualityDate(row.StartPeriod)}.`);
      if (!row.EndPeriod) issues.push(`Quality_Checks row ${qualityRowNumber}, EndPeriod: expected ${actualEnd}; value is blank.`);
      else if (formatQualityDate(row.EndPeriod) !== actualEnd) issues.push(`Quality_Checks row ${qualityRowNumber}, EndPeriod: expected ${actualEnd}; found ${formatQualityDate(row.EndPeriod)}.`);
    }
  }
};

const buildCompatibilityRecords = (tables) => {
  const employeesById = new Map(tables.Employees.map((employee) => [employee.EmployeeID, employee]));
  const employees = tables.HR_Monthly.map((row) => {
    const master = employeesById.get(row.EmployeeID);
    return {
      employeeId: row.EmployeeID,
      department: row.Department,
      jobRole: row.JobRole,
      age: row.Age ?? master.Age,
      monthlyIncome: row.MonthlyIncomeINR ?? round2(row.AnnualSalaryINR / 12),
      performanceRating: row.PerformanceRating,
      jobSatisfaction: row.JobSatisfaction,
      attrition: row.AttritionThisMonth === "Yes",
      workLifeBalance: row.WorkLifeBalance,
      yearsExperience: round2(row.TenureMonths / 12),
      snapshotDate: row.Period,
      tasksAssigned: null,
      tasksCompleted: null,
      loggedHours: null,
      billableHours: null,
      absentDays: null,
      lateDays: null,
      goalAchievementPct: null,
      qualityScore: null,
      revenueGenerated: null,
      departmentBudget: null,
      departmentExpense: null,
    };
  });
  const salesRecords = tables.Sales_Monthly.map((row) => ({
    salesDate: row.Period, department: row.Department, revenue: row.SalesRevenueINR, target: row.SalesTargetINR,
    orders: null, unitsSold: row.UnitsSold, customers: null, region: row.Region, salesChannel: null, productCategory: row.ProductCategory, salesRep: null,
  }));
  const financeRecords = tables.Finance_Monthly.map((row) => ({
    financeDate: row.Period, department: row.Department, revenue: row.RevenueINR, expenses: row.OperatingExpensesINR,
    netProfit: round2(row.RevenueINR - row.OperatingExpensesINR), personnelBudget: null, trainingBudget: null, operationsBudget: null,
  }));
  const marketingRecords = tables.Marketing_Campaigns.map((row) => ({
    marketingDate: row.Period, channel: row.MarketingChannel, campaign: row.CampaignName, impressions: null, clicks: null, visitors: null,
    leads: row.LeadsGenerated, conversions: row.Conversions, spend: row.MarketingSpendINR, revenue: row.AttributedRevenueINR,
  }));
  const operationsRecords = tables.Operations_Monthly.map((row) => ({
    operationsDate: row.Period, department: row.Department, region: row.Region, processName: null, shift: null,
    unitsPlanned: null, unitsProcessed: null, throughput: null, capacityUnits: null, utilizationPct: row.CapacityUtilizationPct,
    cycleTimeMinutes: round2(row.ProcessCycleTimeHrs * 60), downtimeMinutes: round2(row.DowntimeHours * 60),
    defectRatePct: row.DefectRatePct, reworkCount: null, onTimeDeliveryPct: row.OnTimeDeliveryPct, slaCompliancePct: null,
    inventoryLevel: null, backlogVolume: null, operatingCost: null,
  }));
  return { employees, salesRecords, financeRecords, marketingRecords, operationsRecords };
};

export const looksLikeNormalizedWorkbook = (workbook) =>
  workbook.sheetNames.some((name) => Object.keys(NORMALIZED_TABLE_SCHEMAS).some((table) => normalizeName(name) === normalizeName(table)));

export const normalizeNormalizedWorkbook = (workbook) => {
  const issues = [];
  const warnings = [];
  const sheetNamesByNormalized = new Map(workbook.sheetNames.map((name) => [normalizeName(name), name]));
  const presentTables = Object.keys(NORMALIZED_TABLE_SCHEMAS).filter((table) => sheetNamesByNormalized.has(normalizeName(table)));
  const missingTables = NORMALIZED_REQUIRED_TABLES.filter((table) => !presentTables.includes(table));
  if (missingTables.length) issues.push(`Normalized workbook is missing required sheet(s): ${missingTables.join(", ")}.`);

  const unknownSheets = workbook.sheetNames.filter((name) => !Object.keys(NORMALIZED_TABLE_SCHEMAS).some((table) => normalizeName(table) === normalizeName(name)));
  if (unknownSheets.length) warnings.push(`Unsupported worksheet(s) were not imported: ${unknownSheets.join(", ")}.`);

  const tables = {};
  const sourceStats = {};
  for (const table of presentTables) {
    const records = buildRows(workbook, table, issues, sourceStats);
    if (records) tables[table] = records;
  }
  if (missingTables.length) {
    return { blocking: true, issues, warnings, validationMessages: [...issues, ...warnings], tables, ...emptyCompatibility(), sheetCounts: emptyCounts() };
  }

  validateNormalizedTables(tables, issues, warnings, sourceStats);
  const blocking = issues.some((issue) => !issue.startsWith("Unsupported worksheet(s) were not imported:"));
  const dictionaryText = (tables.Data_Dictionary || []).map((row) => `${row.Field}: ${row.Description}`).join("\n");
  if (/fully synthetic/i.test(dictionaryText)) warnings.push("Source Data_Dictionary identifies this dataset as fully synthetic; it is suitable for development and testing, not actual company reporting.");
  if (/month-to-date/i.test(dictionaryText)) warnings.push("Source Data_Dictionary marks October 2026 as month-to-date; treat that period as incomplete.");
  const compatibility = blocking ? emptyCompatibility() : buildCompatibilityRecords(tables);
  const sheetCounts = blocking ? emptyCounts() : {
    hrEmployees: compatibility.employees.length,
    sales: compatibility.salesRecords.length,
    finance: compatibility.financeRecords.length,
    marketing: compatibility.marketingRecords.length,
    operations: compatibility.operationsRecords.length,
    total: compatibility.employees.length + compatibility.salesRecords.length + compatibility.financeRecords.length + compatibility.marketingRecords.length + compatibility.operationsRecords.length,
  };
  return {
    blocking,
    issues,
    warnings,
    validationMessages: [...issues, ...warnings],
    tables,
    sourceStats,
    ...compatibility,
    previewRows: compatibility.employees.slice(0, 10).map((row) => ({ Employee_ID: row.employeeId, Department: row.department, JobRole: row.jobRole, Age: row.age, MonthlyIncome: row.monthlyIncome, PerformanceRating: row.performanceRating, JobSatisfaction: row.jobSatisfaction, Attrition: row.attrition ? "Yes" : "No" })),
    sheetCounts,
    schemaType: "normalized-enterprise-v1",
    dateRange: getPeriodRange(tables),
  };
};

const getPeriodRange = (tables) => {
  const dates = [...MONTHLY_TABLES].flatMap((table) => (tables[table] || []).map((row) => row.Period).filter(Boolean));
  if (!dates.length) return { start: null, end: null };
  const sorted = dates.sort((left, right) => left - right);
  return { start: sorted[0], end: sorted.at(-1) };
};

const emptyCounts = () => ({ hrEmployees: 0, sales: 0, finance: 0, marketing: 0, operations: 0, total: 0 });
const emptyCompatibility = () => ({ employees: [], salesRecords: [], financeRecords: [], marketingRecords: [], operationsRecords: [], previewRows: [] });
