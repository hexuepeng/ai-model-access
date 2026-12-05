import type { ReactNode } from "react";

/** The page-head pattern: blue eyebrow, H1, grey description, optional actions on the right. */
export function PageHeader(props: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {props.eyebrow && <p className="eyebrow">{props.eyebrow}</p>}
        <h1>{props.title}</h1>
        {props.description && (
          <p className="page-description">{props.description}</p>
        )}
      </div>
      {props.actions}
    </header>
  );
}

export function EmptyState(props: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <strong>{props.title}</strong>
      {props.children}
    </div>
  );
}
