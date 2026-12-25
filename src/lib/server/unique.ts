/** Whether a Prisma failure is a unique-index collision. Duck-typed, so a test needs no Prisma error. */
export const isCollision = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";
