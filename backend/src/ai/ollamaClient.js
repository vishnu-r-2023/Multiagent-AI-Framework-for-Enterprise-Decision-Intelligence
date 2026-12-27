const DEFAULT_BASE_URL = "http://127.0.0.1:11434";
const DEFAULT_TIMEOUT_MS = 8000;

const getConfig = () => ({
  enabled: String(process.env.AI_PROVIDER || "ollama").toLowerCase() === "ollama",
  baseUrl: String(process.env.OLLAMA_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, ""),
  model: String(process.env.OLLAMA_MODEL || "llama3.2:3b").trim(),
  timeoutMs: Math.max(1000, Number(process.env.OLLAMA_TIMEOUT_MS || DEFAULT_TIMEOUT_MS)),
});

async function requestOllama(path, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(path, { ...options, signal: controller.signal });
    if (!response.ok) throw new Error(`Ollama returned ${response.status}.`);
    return response.json();
  } finally {
    clearTimeout(timer);
  }
}

export function parseFinalAnswer(rawResponse) {
  if (typeof rawResponse !== "string") return { answer: null, status: "malformed", reason: "Ollama did not return a text response." };
  const raw = rawResponse.trim();
  if (!raw) return { answer: null, status: "malformed", reason: "Ollama returned an empty response." };
  const fenced = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced?.[1]?.trim() || raw;
  if (/^[{[]/.test(candidate)) {
    try {
      const parsed = JSON.parse(candidate);
      const answer = typeof parsed === "string" ? parsed : parsed?.answer ?? parsed?.content ?? parsed?.response;
      if (typeof answer !== "string" || !answer.trim()) return { answer: null, status: "malformed", reason: "Ollama returned structured output without a non-empty answer field." };
      return { answer: answer.trim(), status: "completed" };
    } catch (_error) {
      return { answer: null, status: "malformed", reason: "Ollama returned malformed JSON instead of a final answer." };
    }
  }
  return { answer: candidate, status: "completed" };
}

export async function getOllamaStatus() {
  const config = getConfig();
  if (!config.enabled) return { status: "disabled", provider: "ollama", model: config.model };
  try {
    await requestOllama(`${config.baseUrl}/api/version`, { method: "GET" }, Math.min(config.timeoutMs, 2500));
    return { status: "online", provider: "ollama", model: config.model };
  } catch (_error) {
    return { status: "offline", provider: "ollama", model: config.model };
  }
}

export async function createLocalInterpretation({ message, facts }) {
  const config = getConfig();
  if (!config.enabled || !facts.length) return null;

  const prompt = [
    "You are a local enterprise insight assistant.",
    "Write one concise business interpretation of the supplied verified facts.",
    "Do not introduce numbers, causes, facts, names, employee IDs, or claims not explicitly supported. Preserve every employee ID exactly as written; never invent or reformat an ID. Do not give instructions.",
    `Question: ${message}`,
    "Verified facts:",
    ...facts.map((fact) => `- ${fact}`),
  ].join("\n");

  try {
    const payload = await requestOllama(
      `${config.baseUrl}/api/generate`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: config.model, prompt, stream: false, options: { temperature: 0.1, num_predict: 90 } }) },
      config.timeoutMs
    );
    const interpretation = String(payload?.response || "").replace(/\s+/g, " ").trim();
    if (!interpretation || interpretation.length > 800) return null;

    const verifiedEmployeeIds = new Set(
      facts.flatMap((fact) => String(fact).match(/\b(?:emp|employee|e)[-_]?\d+\b/gi) || []).map((id) => id.toLowerCase())
    );
    const interpretationEmployeeIds = String(interpretation).match(/\b(?:emp|employee|e)[-_]?\d+\b/gi) || [];
    if (interpretationEmployeeIds.some((id) => !verifiedEmployeeIds.has(id.toLowerCase()))) return null;

    return interpretation;
  } catch (_error) {
    return null;
  }
}

/**
 * Generate the user-facing answer from executed, deterministic findings. The
 * model receives compact metadata and findings only; it never receives source
 * records or controls analytical execution.
 */
export async function createFinalAnswer({ message, history = [], dataset, schema = [], findings = [], verifiedAnswer }) {
  const config = getConfig();
  if (!config.enabled) return { answer: null, status: "disabled", reason: "Ollama is not the configured provider." };

  const safeHistory = history.slice(-8).map((entry) => {
    if (typeof entry === "string") return { text: entry };
    if (entry?.type === "question") return { type: "question", text: String(entry.message || entry.question || "") };
    if (entry?.type === "response" || entry?.payload?.answer) return { type: "response", text: String(entry.payload?.answer || entry.answer || "") };
    return null;
  }).filter((entry) => entry?.text);
  const sanitizeMetricData = (value, key = "") => {
    if (/raw.?rows?|source.?records?|hrhistory|personaldata|dateofbirth|address|phone|email|salaryhistory/i.test(key)) return undefined;
    if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeMetricData(item)).filter((item) => item !== undefined);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [childKey, sanitizeMetricData(childValue, childKey)]).filter(([, childValue]) => childValue !== undefined));
    return typeof value === "string" ? value.slice(0, 1000) : value;
  };
  const safeFindings = findings.map((finding) => ({
    agent: finding?.agent,
    task: finding?.task,
    available: finding?.available,
    canAnswer: finding?.canAnswer,
    data: sanitizeMetricData(finding?.data || {}),
    findings: finding?.findings || [],
    evidence: finding?.evidence || [],
    caveats: finding?.caveats || [],
    missingData: finding?.missingData || finding?.unsupportedReason || null,
  }));

  const prompt = [
    "You are PerformIQ, an enterprise analytics assistant.",
    "Answer the user's original business question directly using only the executed findings below.",
    "Do not return a plan, ask for a question, invent calculations, fields, causes, or recommendations.",
    "State limitations explicitly. Correlation is association, not causation.",
    "Preserve the verified values, group names, caveats, and unsupported-operation explanations exactly.",
    "If the findings do not answer a requested part, say what data or operation is unavailable.",
    `Dataset metadata: ${JSON.stringify(dataset || null)}`,
    `Available schema: ${JSON.stringify(schema)}`,
    `Conversation history: ${JSON.stringify(safeHistory)}`,
    `Original user question: ${String(message || "")}`,
    `Verified analytical findings: ${JSON.stringify(safeFindings)}`,
    `Deterministic verified answer for reference: ${String(verifiedAnswer || "")}`,
    "Return only the final answer in concise Markdown.",
  ].join("\n\n");

  try {
    const payload = await requestOllama(
      `${config.baseUrl}/api/generate`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: config.model, prompt, stream: false, options: { temperature: 0.1, num_predict: 500 } }) },
      config.timeoutMs
    );
    const parsed = parseFinalAnswer(payload?.response);
    if (!parsed.answer) return parsed;
    if (parsed.answer.length > 12000) return { answer: null, status: "malformed", reason: "Ollama returned an oversized response." };
    return { ...parsed, model: config.model };
  } catch (error) {
    return { answer: null, status: error?.name === "AbortError" ? "timeout" : "failed", reason: error?.message || "Ollama response generation failed." };
  }
}
