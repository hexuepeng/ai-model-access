import type { ReactNode } from "react";

export type PageId =
  | "overview"
  | "models"
  | "keys"
  | "usage"
  | "topup"
  | "invoices"
  | "coupons"
  | "messages"
  | "settings";

export interface NavItem {
  id: PageId;
  label: string;
  eyebrow: string;
  description: string;
  icon: ReactNode;
  /** 账户设置 sits apart from the pages above it. */
  separated?: boolean;
}

const icon = (path: string) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
);

/** The nine console pages, in their fixed order. */
export const NAV_ITEMS: NavItem[] = [
  {
    id: "overview",
    label: "概览",
    eyebrow: "",
    description: "",
    icon: icon("M4 13h7V4H4zM13 20h7v-9h-7zM4 20h7v-5H4zM13 9h7V4h-7z"),
  },
  {
    id: "models",
    label: "模型市场",
    eyebrow: "Models",
    description: "浏览可调用的模型、调用标识与目录价。",
    icon: icon(
      "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5",
    ),
  },
  {
    id: "keys",
    label: "API 密钥",
    eyebrow: "API Keys",
    description: "创建并管理用于调用模型的平台密钥。",
    icon: icon("M15 7a4 4 0 11-3.9 5H8v3H5v-3H3v-3h8.1A4 4 0 0115 7z"),
  },
  {
    id: "usage",
    label: "用量与账单",
    eyebrow: "Usage",
    description: "按费用、Token 与调用次数查看已结算的消费。",
    icon: icon("M4 20V10M10 20V4M16 20v-7M22 20H2"),
  },
  {
    id: "topup",
    label: "充值",
    eyebrow: "Top-up",
    description: "为钱包充值。练习环境使用模拟充值，不收取真实资金。",
    icon: icon("M3 7h18v12H3zM3 11h18M7 15h4"),
  },
  {
    id: "invoices",
    label: "发票",
    eyebrow: "Invoices",
    description: "维护开票信息并提交开票申请。",
    icon: icon("M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"),
  },
  {
    id: "coupons",
    label: "优惠券",
    eyebrow: "Coupons",
    description: "兑换优惠券，结算时自动采用当前有效的最优折扣。",
    icon: icon("M3 9V6h18v3a3 3 0 000 6v3H3v-3a3 3 0 000-6zM14 6v12"),
  },
  {
    id: "messages",
    label: "消息",
    eyebrow: "Messages",
    description: "查看平台发给你的站内消息。",
    icon: icon("M4 5h16v11H8l-4 4z"),
  },
  {
    id: "settings",
    label: "账户设置",
    eyebrow: "Account",
    description: "查看账户资料，管理登录安全与消息偏好。",
    separated: true,
    icon: icon(
      "M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2-1-1-3-2 .5-1.5-1.5.5-2-3-1-1 2h-2l-1-2-3 1 .5 2L6 8.5 4 8l-1 3 2 1v0l-2 1 1 3 2-.5L7.5 17l-.5 2 3 1 1-2h2l1 2 3-1-.5-2 1.500-1.500 2 .5 1-3z",
    ),
  },
];
