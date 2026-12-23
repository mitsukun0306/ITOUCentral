"use client";

import { spinRoulette } from "./actions";
import { RouletteStage } from "./RouletteStage";

export function MemberRoulette(props: {
  initialAmounts: number[];
  bonusAmount: number;
  closedMessage: string | null;
  payoutLabel: string;
}) {
  return <RouletteStage {...props} draw={spinRoulette} />;
}
