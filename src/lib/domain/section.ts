// The section's own details. Levfaktura reads the organisation number to tell the section's
// own number on an invoice from the supplier's (lib/server/invoice-prefill.ts).
//
// Local on purpose, not read from Fortnox: the figures must not depend on an integration being
// connected, and a change should come as a reviewable diff.

export const SECTION = { orgNo: "845003-2878" };
