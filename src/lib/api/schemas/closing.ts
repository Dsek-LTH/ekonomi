// Bodies for the bokslut routes under /api/closing.
import { z } from "zod";
import { REVIEW_STATUSES } from "@/lib/closing/review";
import { CLOSING_STAGES } from "@/lib/closing/tasks";
import { NonEmpty, Trimmed } from "./common";

/** The version of the voucher the screen showed: a changed voucher is refused rather than reviewed unseen. */
const ContentHash = z.string().min(1);

/** POST /api/closing/[year]/vouchers/[voucher]/review. The pass is the actor's. */
export const ReviewVoucherBody = z.object({
  status: z.enum(REVIEW_STATUSES),
  contentHash: ContentHash,
});
export type ReviewVoucherBody = z.infer<typeof ReviewVoucherBody>;

/** POST /api/closing/[year]/vouchers/[voucher]/comments. */
export const VoucherCommentBody = z.object({
  body: NonEmpty,
  contentHash: ContentHash,
});
export type VoucherCommentBody = z.infer<typeof VoucherCommentBody>;

/** POST /api/closing/[year]/tasks: a new todo, last on the list. */
export const NewTaskBody = z.object({ title: NonEmpty });
export type NewTaskBody = z.infer<typeof NewTaskBody>;

/** PATCH /api/closing/[year]/tasks/[task]. Each field is left alone if absent. */
export const TaskPatch = z.object({
  /** Refused on one of the app's own areas. */
  title: NonEmpty.optional(),
  guide: Trimmed.optional(),
  note: Trimmed.optional(),
  stage: z.enum(CLOSING_STAGES).optional(),
});
export type TaskPatch = z.infer<typeof TaskPatch>;

/** POST /api/closing/[year]/tasks/[task]/move. */
export const MoveTaskBody = z.object({ direction: z.enum(["up", "down"]) });
export type MoveTaskBody = z.infer<typeof MoveTaskBody>;

/** PUT /api/closing/[year]/accounts/[account]: mark as reconciled in Fortnox. */
export const ReconcileAccountBody = z.object({
  note: Trimmed.default(""),
  /** The closing balance the screen showed, in SEK: a mark must be for a balance somebody saw. */
  balance: z.number(),
});
export type ReconcileAccountBody = z.infer<typeof ReconcileAccountBody>;

/** PUT /api/closing/accounts/[account]/note. Empty clears it. */
export const AccountNoteBody = z.object({ body: Trimmed });
export type AccountNoteBody = z.infer<typeof AccountNoteBody>;
