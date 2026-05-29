import { describe, expect, it } from "vitest";
import {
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
} from "./index";

const config = {
  apiUrl: "https://api.fda.gov",
  search: "product_description:cheese",
  limit: 50,
};

const record = {
  recall_number: "F-1234-2025",
  status: "Ongoing",
  classification: "Class II",
  product_type: "Food",
  product_description: "Soft cheese distributed in retail stores",
  product_quantity: "120 cases",
  reason_for_recall: "Potential contamination with Listeria monocytogenes.",
  recalling_firm: "Example Dairy LLC",
  distribution_pattern: "Distributed nationwide in the United States.",
  state: "WI",
  city: "Madison",
  country: "United States",
  voluntary_mandated: "Voluntary: Firm initiated",
  initial_firm_notification: "Letter",
  report_date: "20250507",
  recall_initiation_date: "20250421",
  center_classification_date: "20250501",
  code_info: "Lot ABC123",
};

describe("openFDA food enforcement helpers", () => {
  it("builds ids", () => {
    expect(recallSubjectId("F-1234-2025")).toBe("openfda.food_enforcement:F-1234-2025");
    expect(parseRecallSubjectId("openfda.food_enforcement:F-1234-2025")).toBe("F-1234-2025");
    expect(quoteSearchValue('F "quoted"')).toBe('"F \\"quoted\\""');
  });

  it("maps records to subjects", () => {
    const subject = subjectFromRecord(config, record, "2026-05-29T16:00:00Z");
    expect(subject.id).toBe("openfda.food_enforcement:F-1234-2025");
    expect(subject.kind).toBe("openfda.food_enforcement");
    expect(subject.title).toBe("Class II: Soft cheese distributed in retail stores");
    expect(subject.status).toBe("in-progress");
    expect(subject.native_status).toBe("ongoing");
    expect(subject.assignee).toBe("Example Dairy LLC");
    expect(subject.priority).toBe(1);
    expect(subject.custom?.recall_number).toBe("F-1234-2025");
  });

  it("extracts enforcement fields", () => {
    expect(recallNumberFromRecord(record)).toBe("F-1234-2025");
    expect(normalized("Class II")).toBe("class-ii");
    expect(classificationKey(record)).toBe("class-ii");
    expect(nativeStatus(record)).toBe("ongoing");
    expect(statusFromRecord(record)).toBe("in-progress");
    expect(statusFromRecord({ ...record, status: "Completed" })).toBe("done");
    expect(statusFromRecord({ ...record, status: "Ongoing", classification: "Class I" })).toBe("blocked");
    expect(priorityFromRecord({ ...record, classification: "Class III" })).toBe(2);
  });

  it("labels and filters records", () => {
    expect(labelsFromRecord(config, record)).toEqual([
      "openfda",
      "food-enforcement",
      "ongoing",
      "search:product_description:cheese",
      "classification:class-ii",
      "status:ongoing",
      "product_type:Food",
      "country:United States",
      "state:WI",
      "firm:Example Dairy LLC",
      "report_year:2025",
    ]);
    expect(matchesConfiguredFilters({ ...config, localClassification: "Class II", localStatus: "ongoing" }, record)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, localClassification: "Class I" }, record)).toBe(false);
    expect(matchesConfiguredFilters({ ...config, localQuery: "listeria" }, record)).toBe(true);
    expect(matchesFilters(config, record, { labels_all: ["openfda", "food-enforcement", "ongoing"] })).toBe(true);
  });

  it("normalizes openFDA dates", () => {
    expect(parseOpenFdaDate("20250507")).toBe("2025-05-07T00:00:00.000Z");
    expect(parseOpenFdaDate(undefined)).toBeUndefined();
  });
});
