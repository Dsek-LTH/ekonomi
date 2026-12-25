"use client";

// Logga: a table of the café products with a stepper each, and a link to what the reader owes. The sum and the button come up
// from the foot once something is picked. What is picked is kept in the browser until it is saved.
import { useMemo, useState } from "react";
import { useProgressRouter } from "@/components/shell/route-progress";
import { useTranslations } from "next-intl";

import { PinnedBar } from "@/components/action-bar";
import { PageShell } from "@/components/page-shell";
import { useMutation } from "@/components/shell/use-mutation";
import { useNotify } from "@/components/shell/notifications";
import { BarcodeScanner } from "@/components/stock/barcode-scanner";
import { ScanAction, Stepper } from "@/components/stock/product-stepper";
import { Amount } from "@/components/ui/amount";
import { Button, ButtonLink, PlainButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ClientDataTable } from "@/components/ui/client-data-table";
import { Combobox } from "@/components/ui/combobox";
import type { Column } from "@/components/ui/data-table";
import { DateInput } from "@/components/ui/field";
import type { CreateBoardWithdrawal } from "@/lib/api/schemas/board";
import type { BoardMemberDto, BoardProductDto, BoardWithdrawalDto } from "@/lib/data/board";
import { useTableControls } from "@/lib/data/use-list-query";
import { useFormat } from "@/lib/ui/use-format";
import { useLocalDraft } from "@/lib/ui/use-local-draft";

import { kr, useRemoveWithdrawal } from "./tab-view";
import { isCompleteDate } from "@/lib/domain/date";
import { oreToSEK } from "@/lib/domain/money";
import { cn } from "@/lib/ui/utils";
import { EmptyState } from "@/components/ui/empty-state";
import { IconCalendar, IconCheck, IconReceipt, IconTrash } from "@/components/ui/icons";

interface Draft {
  member: string;
  /** Units per product. A product at nothing is not in here. */
  qty: Record<string, number>;
  /** This submit's key, kept with the draft so a retry after a lost answer is the same submit. */
  batchId: string;
}

export default function WithdrawClient({
  products,
  members,
  self,
  loggedForOthers,
  tab,
  today,
}: {
  products: BoardProductDto[];
  /** The board, for the treasurer to pick whose tab. Null for a member logging their own. */
  members: BoardMemberDto[] | null;
  /** The reader, when they hold a tab of their own. */
  self: string | null;
  /** What the reader wrote down today on other people's tabs. */
  loggedForOthers: BoardWithdrawalDto[];
  /** The reader's own page and what they owe, or null when they have no tab. */
  tab: { href: string; owedOre: number } | null;
  today: string;
}) {
  const t = useTranslations("board");
  const router = useProgressRouter();
  const notify = useNotify();
  const { pending, mutate } = useMutation();
  const ts = useTranslations("stock.stepper");
  // No order of its own: the products come by name, with those there are none left of last.
  const controls = useTableControls({ pageSize: 50 });
  const [scanning, setScanning] = useState(false);
  const remove = useRemoveWithdrawal();
  const { date } = useFormat();

  const [draft, setDraft] = useLocalDraft<Draft>("board:withdraw:draft", {
    member: self ?? "",
    qty: {},
    batchId: "",
  });
  // Not in the draft: a day kept from last time would be logged on without anybody having picked it.
  const [day, setDay] = useState(today);
  const [picksDay, setPicksDay] = useState(false);
  // The draft's is read through the list, since it can name somebody gone from the board.
  const member = members
    ? members.some((m) => m.id === draft.member)
      ? draft.member
      : ""
    : (self ?? "");

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  /** Set one product's figure, held between nothing and what the shelf holds. */
  function set(id: string, units: number) {
    const product = byId.get(id);
    if (!product) return;
    const held = Math.max(0, Math.min(Math.round(units), Math.max(0, product.onHand)));
    setDraft((d) => {
      const qty = { ...d.qty };
      if (held > 0) qty[id] = held;
      else delete qty[id];
      return { ...d, qty, batchId: d.batchId || crypto.randomUUID() };
    });
  }

  const lines = Object.entries(draft.qty)
    .filter(([id, qty]) => qty > 0 && byId.has(id))
    .map(([productId, qty]) => ({ productId, qty: Math.min(qty, byId.get(productId)!.onHand) }))
    .filter((l) => l.qty > 0);
  const total = lines.reduce((sum, l) => sum + l.qty * byId.get(l.productId)!.priceOre, 0);

  const unitsOf = (p: BoardProductDto) => Math.min(draft.qty[p.id] ?? 0, Math.max(0, p.onHand));
  const stepper = (p: BoardProductDto, compact: boolean) => (
    <Stepper
      name={p.name}
      units={unitsOf(p)}
      max={p.onHand}
      onChange={(units) => set(p.id, units)}
      compact={compact}
    />
  );
  const noneLeft = <span className="text-warning">{ts("noneLeft")}</span>;

  const columns: Column<BoardProductDto>[] = [
    {
      key: "product",
      header: t("withdraw.col.product"),
      // The barcode too, so a typed or pasted one finds its product.
      value: (p) => `${p.name} ${p.ean ?? ""}`,
      sortable: true,
      searchable: true,
      mobile: "title",
      cell: (p) => <span className="font-medium">{p.name}</span>,
    },
    {
      key: "price",
      header: t("withdraw.col.price"),
      align: "right",
      value: (p) => p.priceOre,
      sortable: true,
      mobile: "meta",
      cell: (p) => <Amount value={oreToSEK(p.priceOre)} />,
      mobileCell: (p) => (p.onHand <= 0 ? noneLeft : kr(p.priceOre)),
    },
    {
      key: "onHand",
      header: t("withdraw.col.onHand"),
      align: "right",
      value: (p) => p.onHand,
      sortable: true,
      cell: (p) => (p.onHand <= 0 ? noneLeft : <span className="text-muted">{p.onHand}</span>),
    },
    {
      key: "qty",
      header: t("withdraw.col.qty"),
      align: "center",
      className: "w-48",
      mobile: "actions",
      cell: (p) => stepper(p, true),
      mobileCell: (p) => stepper(p, false),
    },
  ];

  // Matched here, not by the stock's lookup, which a board member may not read. A scanned can goes up by one.
  function scanned(ean: string) {
    setScanning(false);
    const product = products.find((p) => p.ean === ean);
    if (!product) {
      notify.error(t("withdraw.scanUnknown"));
      return;
    }
    set(product.id, (draft.qty[product.id] ?? 0) + 1);
  }

  async function save() {
    if (lines.length === 0 || !member || !isCompleteDate(day)) return;
    const body: CreateBoardWithdrawal = {
      batchId: draft.batchId || crypto.randomUUID(),
      occurredAt: day,
      lines,
      memberId: members ? member : undefined,
    };
    const done = await mutate("/api/board/withdrawals", {
      key: "save",
      body,
      error: t("saveFailed"),
      refresh: false,
      onError: (_, code) => {
        // Written the first time, though the answer was lost. The next one is a withdrawal of its own.
        if (code !== "stock.batchChanged") return;
        setDraft((d) => ({ ...d, member, qty: {}, batchId: "" }));
        router.refresh();
      },
    });
    if (done === null) return;
    // The member is kept: the treasurer logging a pile of slips is most likely on the same person.
    setDraft((d) => ({ ...d, member, qty: {}, batchId: "" }));
    setDay(today);
    setPicksDay(false);
    controls.setQuery("");
    notify.success(t("saved", { amount: kr(total) }));
    router.refresh();
  }

  const picking = lines.length > 0;

  return (
    <PageShell title={t("log.title")} width="content">
      {/* Room at the bottom for the bar that carries the button, which is docked on a phone. */}
      <div className={cn("space-y-6", picking && "pb-28 md:pb-0")}>
        <section className="space-y-3">
          {(tab || (members && products.length > 0)) && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
              {members && products.length > 0 && (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-muted">{t("withdraw.for")}</span>
                  <div className="w-56 min-w-0">
                    <Combobox
                      value={member}
                      onChange={(next) => setDraft((d) => ({ ...d, member: next }))}
                      options={members.map((m) => ({ value: m.id, label: m.name }))}
                      placeholder={t("withdraw.pickMember")}
                      aria-label={t("withdraw.member")}
                      searchable
                    />
                  </div>
                </div>
              )}
              {tab && (
                <ButtonLink href={tab.href} variant="secondary" className="ml-auto">
                  <IconReceipt className="size-4" />
                  {tab.owedOre > 0 ? (
                    <span>
                      {t.rich("withdraw.owed", {
                        amount: kr(tab.owedOre),
                        b: (text) => <span className="font-semibold tabular-nums">{text}</span>,
                      })}
                    </span>
                  ) : (
                    t("log.ownTab")
                  )}
                </ButtonLink>
              )}
            </div>
          )}

          {products.length === 0 ? (
            <EmptyState
              title={t("withdraw.noProducts")}
              action={
                members ? (
                  <ButtonLink href="/stock/cafe" variant="secondary">
                    {t("withdraw.openStock")}
                  </ButtonLink>
                ) : undefined
              }
            />
          ) : (
            <Card>
              <ClientDataTable
                columns={columns}
                rows={products}
                controls={controls}
                rowKey={(p) => p.id}
                rowClassName={(p) => (unitsOf(p) > 0 ? "bg-surface/60" : undefined)}
                searchPlaceholder={t("withdraw.search")}
                searchAction={<ScanAction onScan={() => setScanning(true)} />}
                empty={t("withdraw.noMatch")}
              />
            </Card>
          )}
        </section>

        {loggedForOthers.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-medium text-muted">{t("log.todayForOthers")}</h2>
            <Card>
              <ul className="divide-y divide-divider">
                {loggedForOthers.map((w) => (
                  <li key={w.id} className="flex items-center gap-3 px-inset py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{w.productName}</p>
                      <p className="truncate text-xs text-muted">
                        {[
                          t("tab.units", { count: w.qty }),
                          w.memberName,
                          w.date !== today && date(w.date),
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    </div>
                    <Amount value={oreToSEK(w.amountOre)} />
                    {!w.invoiced && (
                      <Button
                        iconOnly={t("remove")}
                        variant="ghost"
                        loading={remove.pending === `remove:${w.id}`}
                        onClick={() => remove.run(w)}
                      >
                        <IconTrash className="size-4" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        )}
      </div>

      {/* Nothing to say until something is picked. Docked within a thumb's reach on a phone. */}
      {picking && (
        <PinnedBar phone="dock">
          <div className="flex items-center gap-3">
            {picksDay || day !== today ? (
              // In a fixed box: the field is full width by default, and in this row it took the button's room.
              <div className="w-40 shrink-0">
                <DateInput
                  value={day}
                  max={today}
                  onChange={(e) => setDay(e.target.value)}
                  aria-label={t("withdraw.date")}
                />
              </div>
            ) : (
              <PlainButton
                onClick={() => setPicksDay(true)}
                title={t("withdraw.changeDate")}
                className="flex shrink-0 items-center gap-1.5 text-sm text-muted hover:text-foreground"
              >
                <IconCalendar className="size-4" />
                {t("withdraw.today")}
              </PlainButton>
            )}
            <Amount value={oreToSEK(total)} size="md" className="ml-auto shrink-0" />
            <Button
              className="min-w-0 shrink"
              disabled={!member || !isCompleteDate(day)}
              loading={pending === "save"}
              onClick={save}
            >
              <IconCheck className="size-4" />
              <span className="truncate">
                {member ? t("withdraw.save") : t("withdraw.pickMember")}
              </span>
            </Button>
          </div>
        </PinnedBar>
      )}

      {scanning && <BarcodeScanner onCode={scanned} onCancel={() => setScanning(false)} />}
    </PageShell>
  );
}
