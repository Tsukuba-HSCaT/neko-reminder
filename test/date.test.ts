import { describe, expect, it } from "vitest";
import { parseCareDate } from "../src/date";

const now = new Date("2026-05-26T03:00:00.000Z");
const timeZone = "Asia/Tokyo";

describe("parseCareDate", () => {
  it("uses the month from the poll question and the day from the answer", () => {
    expect(parseCareDate("2日", "6月お世話に行ける日 平砂追越", now, timeZone)).toEqual({
      year: 2026,
      month: 6,
      day: 2,
      date: "2026-06-02"
    });
  });

  it("accepts full-width digits", () => {
    expect(parseCareDate("３０日", "６月お世話", now, timeZone)?.date).toBe("2026-06-30");
  });

  it("accepts month/day answers", () => {
    expect(parseCareDate("7/1(水)", "6月お世話", now, timeZone)?.date).toBe("2026-07-01");
  });

  it("accepts explicit years", () => {
    expect(parseCareDate("2027年1月9日", "6月お世話", now, timeZone)?.date).toBe("2027-01-09");
  });

  it("uses the next year when the month has already passed", () => {
    expect(parseCareDate("5日", "4月お世話", now, timeZone)?.date).toBe("2027-04-05");
  });

  it("allows explicit overrides from slash command options", () => {
    expect(parseCareDate("5日", "お世話", now, timeZone, { year: 2026, month: 12 })?.date).toBe(
      "2026-12-05"
    );
  });

  it("rejects impossible dates", () => {
    expect(parseCareDate("31日", "6月お世話", now, timeZone)).toBeNull();
  });
});
