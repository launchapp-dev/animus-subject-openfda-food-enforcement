import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-openfda-food-enforcement";
const VERSION = "0.1.0";
const SUBJECT_KIND = "openfda.food_enforcement";
const DEFAULT_API_URL = "https://api.fda.gov";
const DEFAULT_SEARCH = "product_description:cheese";

interface Config {
  apiUrl: string;
  search: string;
  localQuery?: string;
  localClassification?: string;
  localStatus?: string;
  limit: number;
}

interface OpenFdaFoodEnforcement {
  recall_number?: string;
  status?: string;
  classification?: string;
  product_type?: string;
  product_description?: string;
  product_quantity?: string;
  reason_for_recall?: string;
  recalling_firm?: string;
  distribution_pattern?: string;
  state?: string;
  city?: string;
  country?: string;
  voluntary_mandated?: string;
  initial_firm_notification?: string;
  report_date?: string;
  recall_initiation_date?: string;
  center_classification_date?: string;
  termination_date?: string;
  code_info?: string;
}

interface OpenFdaResponse {
  meta?: { last_updated?: string; results?: { total?: number; limit?: number; skip?: number } };
  results?: OpenFdaFoodEnforcement[];
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readConfig(): Config {
  return {
    apiUrl: normalizeBaseUrl(optionalEnv("OPENFDA_FOOD_ENFORCEMENT_API_URL"), DEFAULT_API_URL),
    search: optionalEnv("OPENFDA_FOOD_ENFORCEMENT_SEARCH") ?? DEFAULT_SEARCH,
    localQuery: optionalEnv("OPENFDA_FOOD_ENFORCEMENT_LOCAL_QUERY"),
    localClassification: optionalEnv("OPENFDA_FOOD_ENFORCEMENT_CLASSIFICATION"),
    localStatus: optionalEnv("OPENFDA_FOOD_ENFORCEMENT_STATUS"),
    limit: readPositiveInt(optionalEnv("OPENFDA_FOOD_ENFORCEMENT_LIMIT"), 50, 1000),
  };
}

function encodePart(value: string): string {
  return encodeURIComponent(value);
}

function decodePart(value: string): string {
  return decodeURIComponent(value);
}

function quoteSearchValue(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function recallSubjectId(recallNumber: string): string {
  return `${SUBJECT_KIND}:${encodePart(recallNumber)}`;
}

function parseRecallSubjectId(id: string): string {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const recallNumber = decodePart(raw).trim();
  if (!recallNumber) throw new Error(`expected id '${SUBJECT_KIND}:<recall-number>', got '${id}'`);
  return recallNumber;
}

function recallNumberFromRecord(record: OpenFdaFoodEnforcement): string {
  return record.recall_number ?? "";
}

function normalized(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function parseOpenFdaDate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^\d{8}$/.test(value)) {
    const year = value.slice(0, 4);
    const month = value.slice(4, 6);
    const day = value.slice(6, 8);
    return new Date(`${year}-${month}-${day}T00:00:00.000Z`).toISOString();
  }
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function trimSummary(value: string | undefined, max = 240): string | undefined {
  if (!value) return undefined;
  const normalizedText = value.replace(/\s+/g, " ").trim();
  if (normalizedText.length <= max) return normalizedText;
  return `${normalizedText.slice(0, max - 1).trim()}...`;
}

function classificationKey(record: OpenFdaFoodEnforcement): string | undefined {
  return normalized(record.classification);
}

function statusKey(record: OpenFdaFoodEnforcement): string | undefined {
  return normalized(record.status);
}

function nativeStatus(record: OpenFdaFoodEnforcement): string {
  return statusKey(record) ?? classificationKey(record) ?? "unknown";
}

function statusFromRecord(record: OpenFdaFoodEnforcement): SubjectStatus {
  const status = statusKey(record);
  if (status === "completed" || status === "terminated") return "done";
  if (classificationKey(record) === "class-i") return "blocked";
  if (status === "ongoing") return "in-progress";
  return "ready";
}

function priorityFromRecord(record: OpenFdaFoodEnforcement): number {
  const classification = classificationKey(record);
  if (classification === "class-i") return 0;
  if (classification === "class-ii") return 1;
  if (classification === "class-iii") return 2;
  return 3;
}

function labelsFromRecord(config: Config, record: OpenFdaFoodEnforcement): string[] {
  const labels = new Set<string>(["openfda", "food-enforcement", nativeStatus(record), `search:${config.search}`]);
  const classification = classificationKey(record);
  const status = statusKey(record);
  if (classification) labels.add(`classification:${classification}`);
  if (status) labels.add(`status:${status}`);
  if (record.product_type) labels.add(`product_type:${record.product_type}`);
  if (record.country) labels.add(`country:${record.country}`);
  if (record.state) labels.add(`state:${record.state}`);
  if (record.recalling_firm) labels.add(`firm:${record.recalling_firm}`);
  if (record.report_date?.length === 8) labels.add(`report_year:${record.report_date.slice(0, 4)}`);
  return [...labels];
}

function subjectFromRecord(config: Config, record: OpenFdaFoodEnforcement, fetchedAt = new Date().toISOString()): Subject {
  const recallNumber = recallNumberFromRecord(record);
  const reportAt = parseOpenFdaDate(record.report_date) ?? parseOpenFdaDate(record.recall_initiation_date) ?? fetchedAt;
  const titleProduct = trimSummary(record.product_description, 96) ?? recallNumber;
  return {
    id: recallSubjectId(recallNumber),
    kind: SUBJECT_KIND,
    title: `${record.classification ?? "Recall"}: ${titleProduct}`,
    description: trimSummary(record.reason_for_recall) ?? `openFDA food enforcement report ${recallNumber}`,
    status: statusFromRecord(record),
    created_at: parseOpenFdaDate(record.recall_initiation_date) ?? reportAt,
    updated_at: parseOpenFdaDate(record.termination_date) ?? parseOpenFdaDate(record.center_classification_date) ?? reportAt,
    labels: labelsFromRecord(config, record),
    assignee: record.recalling_firm,
    url: recallNumber ? `https://api.fda.gov/food/enforcement.json?search=recall_number:${encodePart(quoteSearchValue(recallNumber))}` : undefined,
    native_status: nativeStatus(record),
    priority: priorityFromRecord(record),
    custom: {
      recall_number: recallNumber,
      status: record.status,
      classification: record.classification,
      product_type: record.product_type,
      product_description: record.product_description,
      product_quantity: record.product_quantity,
      reason_for_recall: record.reason_for_recall,
      recalling_firm: record.recalling_firm,
      distribution_pattern: record.distribution_pattern,
      state: record.state,
      city: record.city,
      country: record.country,
      voluntary_mandated: record.voluntary_mandated,
      initial_firm_notification: record.initial_firm_notification,
      report_date: record.report_date,
      recall_initiation_date: record.recall_initiation_date,
      center_classification_date: record.center_classification_date,
      termination_date: record.termination_date,
      code_info: record.code_info,
      raw: record,
    },
  };
}

function matchesConfiguredFilters(config: Config, record: OpenFdaFoodEnforcement): boolean {
  if (config.localClassification && classificationKey(record) !== normalized(config.localClassification)) return false;
  if (config.localStatus && statusKey(record) !== normalized(config.localStatus)) return false;
  if (!config.localQuery) return true;
  const needle = config.localQuery.toLowerCase();
  const haystack = [
    recallNumberFromRecord(record),
    record.status,
    record.classification,
    record.product_type,
    record.product_description,
    record.reason_for_recall,
    record.recalling_firm,
    record.distribution_pattern,
    record.state,
    record.city,
    record.country,
    record.code_info,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

function matchesFilters(config: Config, record: OpenFdaFoodEnforcement, params: SubjectListParams): boolean {
  if (!recallNumberFromRecord(record) || !matchesConfiguredFilters(config, record)) return false;
  const subject = subjectFromRecord(config, record);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((labelName) => labels.has(labelName))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((labelName) => labels.has(labelName))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

class OpenFdaFoodEnforcementClient {
  constructor(private readonly config: Config) {}

  async requestJson<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = new URL(`${this.config.apiUrl}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME}; mailto:opensource@launchapp.dev)`,
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`openFDA API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as T;
  }

  async list(): Promise<OpenFdaFoodEnforcement[]> {
    const response = await this.requestJson<OpenFdaResponse>("/food/enforcement.json", {
      search: this.config.search,
      limit: this.config.limit,
    });
    return response.results ?? [];
  }

  async get(recallNumber: string): Promise<OpenFdaFoodEnforcement> {
    const response = await this.requestJson<OpenFdaResponse>("/food/enforcement.json", {
      search: `recall_number:${quoteSearchValue(recallNumber)}`,
      limit: 1,
    });
    const record = response.results?.[0];
    if (!record) throw new Error(`openFDA food enforcement record not found: ${recallNumber}`);
    return record;
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: OpenFdaFoodEnforcementClient; config: Config } | null = null;
  const runtime = (): { client: OpenFdaFoodEnforcementClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new OpenFdaFoodEnforcementClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const records = await client.list();
      return {
        subjects: records.filter((record) => matchesFilters(config, record, params)).map((record) => subjectFromRecord(config, record)),
        next_cursor: null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromRecord(config, await client.get(parseRecallSubjectId(params.id)));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["ongoing", "completed", "terminated", "class-i", "class-ii", "class-iii", "unknown"],
        status_dispatch_hints: [
          { native_status: "ongoing", status: "in-progress" },
          { native_status: "completed", status: "done" },
          { native_status: "terminated", status: "done" },
        ],
        custom_fields: [
          "recall_number",
          "status",
          "classification",
          "product_type",
          "product_description",
          "product_quantity",
          "reason_for_recall",
          "recalling_firm",
          "distribution_pattern",
          "state",
          "city",
          "country",
          "voluntary_mandated",
          "initial_firm_notification",
          "report_date",
          "recall_initiation_date",
          "center_classification_date",
          "termination_date",
          "code_info",
          "raw",
        ],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export {
  OpenFdaFoodEnforcementClient,
  classificationKey,
  labelsFromRecord,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  normalized,
  parseOpenFdaDate,
  parseRecallSubjectId,
  priorityFromRecord,
  quoteSearchValue,
  recallNumberFromRecord,
  recallSubjectId,
  statusFromRecord,
  subjectFromRecord,
};

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "openFDA food enforcement report subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "OPENFDA_FOOD_ENFORCEMENT_SEARCH", description: `Optional openFDA food enforcement search expression. Defaults to ${DEFAULT_SEARCH}.`, required: false },
    { name: "OPENFDA_FOOD_ENFORCEMENT_CLASSIFICATION", description: "Optional local recall classification filter applied after fetch.", required: false },
    { name: "OPENFDA_FOOD_ENFORCEMENT_STATUS", description: "Optional local recall status filter applied after fetch.", required: false },
    { name: "OPENFDA_FOOD_ENFORCEMENT_API_URL", description: `Optional openFDA API base URL. Defaults to ${DEFAULT_API_URL}.`, required: false },
    { name: "OPENFDA_FOOD_ENFORCEMENT_LOCAL_QUERY", description: "Optional local text query applied to food enforcement records after fetch.", required: false },
    { name: "OPENFDA_FOOD_ENFORCEMENT_LIMIT", description: "Optional maximum record count from 1 to 1000. Defaults to 50.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
