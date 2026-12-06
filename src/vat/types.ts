export const VAT_BOX_KEYS = [
  "box1",
  "box2",
  "box3",
  "box4",
  "box5",
  "box6",
  "box7",
  "box8",
  "box9",
] as const;

export type VatBoxKey = (typeof VAT_BOX_KEYS)[number];
export type VatBoxAmounts = Record<VatBoxKey, number>;

export interface VatReturnFigures {
  pubId: string;
  periodEnd: string;
  boxes: VatBoxAmounts;
}
