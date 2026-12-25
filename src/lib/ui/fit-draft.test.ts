import { describe, expect, it } from "vitest";
import { fitDraft } from "./fit-draft";

const form = {
  date: "2026-12-25",
  text: "",
  project: null as string | null,
  lines: [{ account: "4010" }],
};

describe("fitDraft", () => {
  it("gives back a draft of the same shape as it was kept", () => {
    const kept = { date: "2026-12-01", text: "Kaffe", project: "7", lines: [] };
    expect(fitDraft(form, kept)).toEqual(kept);
  });

  it("fills a field the draft is too old to have", () => {
    expect(fitDraft(form, { date: "2026-12-01", text: "Kaffe" })).toEqual({
      ...form,
      date: "2026-12-01",
      text: "Kaffe",
    });
  });

  it("keeps the form's own where the draft holds something else", () => {
    expect(fitDraft(form, { text: 5, lines: "4010" })).toEqual(form);
    expect(fitDraft(form, null)).toEqual(form);
  });

  it("keeps a field the draft emptied", () => {
    expect(fitDraft({ ...form, project: "7" }, { project: null }).project).toBeNull();
  });
});
