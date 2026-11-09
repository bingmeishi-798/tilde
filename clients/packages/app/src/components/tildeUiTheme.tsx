import { MarkdownStreamDarkContext } from "@tilde/ui/components/markdown-stream";
import { createContext, useContext, type ReactNode } from "react";

export type TildeUiThemeName = "Light mode" | "Dark mode";

const TildeUiThemeContext = createContext<TildeUiThemeName>("Light mode");

export function TildeUiThemeProvider({
  children,
  theme,
}: {
  children: ReactNode;
  theme: TildeUiThemeName;
}) {
  return (
    <TildeUiThemeContext.Provider value={theme}>
      <MarkdownStreamDarkContext.Provider value={theme === "Dark mode"}>
        {children}
      </MarkdownStreamDarkContext.Provider>
    </TildeUiThemeContext.Provider>
  );
}

export function useTildeUiThemeName(): TildeUiThemeName {
  return useContext(TildeUiThemeContext);
}
