"use client";

import type { ReactNode } from "react";
import { AppDataContext, useAppDataState } from "@/hooks/use-app-data";

export function AppDataProvider({ children }: { children: ReactNode }) {
  const data = useAppDataState();
  return <AppDataContext.Provider value={data}>{children}</AppDataContext.Provider>;
}
