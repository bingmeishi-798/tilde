import { useState } from "react";
import { ScrollArea } from "@tilde/ui/components/scroll-area";

export function SessionJson({ value }: { value: unknown }) {
  return (
    <ScrollArea
      orientation="horizontal"
      edgeEffect="none"
      className="tilde-session-json-scroll"
      viewportProps={{ tabIndex: 0, "aria-label": "JSON", role: "region" }}
    >
      <div className="tilde-session-json" data-testid="session-json">
        <JsonNode value={value} initialOpen />
      </div>
    </ScrollArea>
  );
}

function JsonNode({
  value,
  name,
  tilde = false,
  initialOpen = false,
}: {
  value: unknown;
  name?: string | undefined;
  tilde?: boolean;
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const prefix =
    name === undefined ? null : (
      <>
        <span className="tilde-session-json-key">{JSON.stringify(name)}</span>
        {": "}
      </>
    );
  if (value === null || typeof value !== "object") {
    return (
      <div className="tilde-session-json-value" data-key={name}>
        {prefix}
        <span data-json-type={value === null ? "null" : typeof value}>
          {JSON.stringify(value)}
        </span>
        {tilde && ","}
      </div>
    );
  }
  const array = Array.isArray(value);
  const children = Object.entries(value);
  const start = array ? "[" : "{";
  const end = array ? "]" : "}";
  if (!children.length)
    return (
      <div>
        {prefix}
        {start}
        {end}
        {tilde && ","}
      </div>
    );
  return (
    <details
      className="tilde-session-json-node"
      data-key={name}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {prefix}
        {open ? start : `${start}…${end} (${children.length})`}
        {!open && tilde && ","}
      </summary>
      {open && (
        <>
          <div className="tilde-session-json-children">
            {children.map(([key, child], index) => (
              <JsonNode
                key={key}
                name={array ? undefined : key}
                value={child}
                tilde={index < children.length - 1}
              />
            ))}
          </div>
          <div>
            {end}
            {tilde && ","}
          </div>
        </>
      )}
    </details>
  );
}
