import type { TableOverview } from './pos';
export interface PaymentGroupOverview {
  id: string;
  status: string;
  invoices: { invoiceId: number; tableNumber: string; status: string }[];
}
export function invoicePaymentGroup(
  groups: PaymentGroupOverview[],
  invoiceId: number | null | undefined,
) {
  if (invoiceId == null) return undefined;
  return (
    groups.find(
      (g) => g.status === 'ACTIVE' && g.invoices.some((i) => i.invoiceId === invoiceId),
    ) ??
    groups.find((g) => g.status === 'CLOSED' && g.invoices.some((i) => i.invoiceId === invoiceId))
  );
}
export function groupTableNames(group: PaymentGroupOverview, tables: TableOverview[] = []) {
  return group.invoices
    .map((i) => {
      const table = tables.find((t) => t.invoiceId === i.invoiceId);
      return table ? `${table.tableNumber} (${table.floor})` : i.tableNumber;
    })
    .join(' + ');
}
