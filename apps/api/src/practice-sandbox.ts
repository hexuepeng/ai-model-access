/**
 * Offline practice results for the tax and identity adapters.
 *
 * There is no global “always succeed” switch and no per-connector scenario
 * parameter. The practice tax sandbox records a marked header and refuses an
 * unmarked one. The practice identity sandbox records the first attempt and
 * refuses another. Neither result is a tax invoice or a formal identity conclusion.
 */

export const PRACTICE_MARK = "练习/测试";

export function textHasPracticeMark(value: string): boolean {
  return value.includes("练习") || value.includes("测试");
}

export interface PracticeTaxResult {
  taxStatus: "not_issued";
  providerRef: string | null;
  message: string;
}

/** Practice tax sandbox. Never confirms a tax invoice. */
export function practiceTaxSubmit(input: {
  applicationNo: string;
  headerTitle: string;
}): PracticeTaxResult {
  if (!textHasPracticeMark(input.headerTitle)) {
    return {
      taxStatus: "not_issued",
      providerRef: null,
      message:
        "练习/测试：沙箱拒绝记录。抬头未标明练习或测试，不会出具税务发票。",
    };
  }
  return {
    taxStatus: "not_issued",
    providerRef: `practice-test-${input.applicationNo}`,
    message: "练习/测试：沙箱已记录申请，未出具税务发票，也没有税控确认。",
  };
}

export interface PracticeKycResult {
  status: "pending" | "rejected";
  message: string;
}

/**
 * Practice identity sandbox. The first attempt is only a record. Another attempt
 * is refused. `verified` is not a practice outcome.
 */
export function practiceKycDecision(priorAttempts: number): PracticeKycResult {
  if (priorAttempts > 0) {
    return {
      status: "rejected",
      message: "练习/测试：再次尝试被沙箱拒绝，未采集证件，不是正式实名结论。",
    };
  }
  return {
    status: "pending",
    message: "练习/测试：已记录核验尝试，未采集证件，不是正式实名结论。",
  };
}

/** What the practice SMS adapter tells the caller. The body itself is the caller's text. */
export function practiceSmsSend(): {
  delivered: "sandbox";
  message: string;
} {
  return {
    delivered: "sandbox",
    message: "已写入练习短信发件箱，没有真实发送",
  };
}
