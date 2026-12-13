import type { Deposit, Holding, HoldingKind, InvestmentAccount, SipPlan } from "@orbit/contracts";
import {
  Boxes,
  BriefcaseBusiness,
  CandlestickChart,
  History,
  Layers,
  LayoutDashboard,
  type LucideIcon,
  PiggyBank,
  Sparkles,
} from "lucide-react";

import { type DepositAction, type TradeType } from "./investment-dialogs";

export type Range = "ytd" | "12" | "all";

export const RANGES: { value: Range; label: string }[] = [
  { value: "ytd", label: "This year" },
  { value: "12", label: "Last 12 months" },
  { value: "all", label: "All time" },
];

/**
 * The view's tabs: a summary, every holding (filtered by kind), deposits, and activity. The AI
 * review isn't a tab: a button in the header opens it in place of them.
 */
export type Section = "overview" | "holdings" | "deposits" | "activity" | "review";

export const SECTIONS: readonly { id: Exclude<Section, "review">; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "holdings", label: "Holdings" },
  { id: "deposits", label: "Deposits" },
  { id: "activity", label: "Activity" },
];

export const SECTION_ICONS: Record<Section, LucideIcon> = {
  overview: LayoutDashboard,
  holdings: BriefcaseBusiness,
  deposits: PiggyBank,
  activity: History,
  review: Sparkles,
};

/** Which holdings the Holdings tab lists: all of them, or one kind. */
export type HoldingFilter = HoldingKind | "all";

/** Each kind of holding as its filter names it, as one of it is called, and its icon. */
export const HOLDING_SECTIONS: readonly {
  kind: HoldingKind;
  label: string;
  one: string;
  icon: LucideIcon;
}[] = [
  { kind: "mutual_fund", label: "Mutual funds", one: "a mutual fund", icon: Layers },
  { kind: "stock", label: "Stocks", one: "a stock", icon: CandlestickChart },
  { kind: "etf", label: "ETFs", one: "an ETF", icon: Boxes },
];

export type Dialog =
  | { kind: "account"; account?: InvestmentAccount }
  | { kind: "add"; holdingKind: HoldingKind }
  | { kind: "holding"; holding: Holding }
  | { kind: "trade"; holding: Holding; type: TradeType; sip?: SipPlan }
  | { kind: "price"; holding: Holding }
  | { kind: "sip"; holding: Holding; plan?: SipPlan }
  | { kind: "deposit"; deposit?: Deposit }
  | { kind: "deposit-action"; deposit: Deposit; action: DepositAction };
