import { useEffect } from "react";
import { useRouterState } from "@tanstack/react-router";
import { installTildeNavTrace, snapshotHomeDom, traceTildeNav } from "./tildeNavTrace";

export function TildeNavTraceRoot() {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  useEffect(() => installTildeNavTrace(), []);
  useEffect(() => {
    traceTildeNav("route", { pathname, ...snapshotHomeDom() });
  }, [pathname]);

  return null;
}
